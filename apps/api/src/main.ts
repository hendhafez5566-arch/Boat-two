import 'reflect-metadata';
import helmet from 'helmet';
import type { Request } from 'express';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { env } from './config/env';
import { rateLimit } from './security/rate-limit';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true, rawBody: true });
  app.useLogger(app.get(Logger));
  if (env.TRUST_PROXY === '1') app.set('trust proxy', 1);
  const allowed = new Set(env.CORS_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean));
  app.enableCors((request: Request, callback) => {
    const origin = request.headers.origin;
    const publicWidget = /^\/widget(?:\/|\.js$)/i.test(request.path);
    callback(null, { origin: !origin || publicWidget || allowed.has(origin) });
  });
  app.use(helmet({ crossOriginResourcePolicy: false, xFrameOptions: false }));
  app.use(rateLimit(Date.now, env.AUTH_BRIDGE_SECRET));
  if (!env.WIDGET_TOKEN_SECRET) {
    app.get(Logger).warn('WIDGET_TOKEN_SECRET is unset. Configure a separate widget signing key.');
  }
  await app.listen(env.API_PORT);
}
bootstrap();
