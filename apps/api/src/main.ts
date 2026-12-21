import 'reflect-metadata';
import helmet from 'helmet';
import type { Request, RequestHandler } from 'express';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { env } from './config/env';
import { rateLimit } from './security/rate-limit';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true, rawBody: true });
  app.useLogger(app.get(Logger));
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
