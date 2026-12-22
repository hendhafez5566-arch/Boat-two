import 'reflect-metadata';
import helmet from 'helmet';
import type { Request, RequestHandler } from 'express';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { env } from './config/env';
import { FlowRuntimeService } from './flows/flow-runtime.service';
import { RealtimeService } from './inbox/realtime/realtime.service';
import { MessagingWorker } from './messaging/messaging.worker';
import { rateLimit } from './security/rate-limit';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true, rawBody: true });
  app.useLogger(app.get(Logger));
  let stopping = false;
  const activeRequests = new Set<Promise<void>>();
  app.use(((_req, res, next) => {
    if (stopping) {
      res.setHeader('Connection', 'close');
      res.status(503).json({ status: 'unavailable', reason: 'shutting_down' });
      return;
    }
    const active = new Promise<void>((resolve) => res.once('close', resolve));
    activeRequests.add(active);
    void active.then(() => activeRequests.delete(active));
    next();
  }) satisfies RequestHandler);

  // Nest's default handlers re-signal the process after cleanup. Systemd and
  // Docker use SIGTERM, which we handle explicitly for a normal exit.
  app.enableShutdownHooks(['SIGQUIT']);
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    const logger = app.get(Logger);
    const started = Date.now();
    const pending = new Set(['worker', 'flow runtime', 'active requests']);
    const track = async (step: string, action: () => Promise<unknown>) => {
      await action();
      pending.delete(step);
    };
    const deadline = setTimeout(() => {
      logger.error({ pending: [...pending], elapsedMs: Date.now() - started }, 'Graceful shutdown deadline exceeded');
      process.exit(1);
    }, 28_000);
    try {
      app.get(RealtimeService).stopStreams();
      await Promise.all([
        track('worker', () => app.get(MessagingWorker).stop()),
        track('flow runtime', () => app.get(FlowRuntimeService).stop()),
        track('active requests', () => Promise.all(activeRequests)),
      ]);
      pending.add('app.close');
      await track('app.close', () => app.close());
      clearTimeout(deadline);
      logger.log({ elapsedMs: Date.now() - started }, 'Graceful shutdown complete');
      process.exit(0);
    } catch (error) {
      clearTimeout(deadline);
      logger.error({ error, pending: [...pending] }, 'Graceful shutdown failed');
      process.exit(1);
    }
  };
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
  const proxies = env.TRUST_PROXY_ALLOWLIST.split(',').map((item) => item.trim()).filter(Boolean);
  app.set('trust proxy', proxies.length ? proxies : false);
  const trustPeer: (address: string, hop: number) => boolean = app.getHttpAdapter().getInstance().get('trust proxy fn');
  const rejectUntrustedForwarding: RequestHandler = (req, res, next) => {
    if (req.headers['x-forwarded-for'] !== undefined && !trustPeer(req.socket.remoteAddress ?? '', 0)) {
      res.status(400).json({ statusCode: 400, message: 'Untrusted forwarding header' });
      return;
    }
    next();
  };
  app.use(rejectUntrustedForwarding);
  const allowed = new Set(env.CORS_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean));
  app.enableCors((request: Request, callback) => {
    const origin = request.headers.origin;
    const publicWidget = /^\/widget(?:\/|\.js$)/i.test(request.path);
    callback(null, { origin: !origin || publicWidget || allowed.has(origin) });
  });
  app.use(helmet({
    crossOriginResourcePolicy: false,
    xFrameOptions: { action: 'deny' },
    contentSecurityPolicy: { directives: { frameAncestors: ["'none'"] } },
  }));
  app.use(rateLimit(Date.now, env.AUTH_BRIDGE_SECRET));
  if (!env.WIDGET_TOKEN_SECRET) {
    app.get(Logger).warn('WIDGET_TOKEN_SECRET is unset. Configure a separate widget signing key.');
  }
  await app.listen(env.API_PORT);
  app.get(Logger).log({ commit: env.BUILD_COMMIT, imageTag: env.BUILD_IMAGE_TAG }, 'API build');
}
bootstrap();
