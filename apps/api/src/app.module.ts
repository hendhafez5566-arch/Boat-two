import { Module } from '@nestjs/common';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { LoggerModule } from 'nestjs-pino';
import { AiModule } from './ai/ai.module';
import { AuthModule } from './auth/auth.module';
import { BillingModule } from './billing/billing.module';
import { DatabaseModule } from './database/database.module';
import { ExportModule } from './export/export.module';
import { FlowsModule } from './flows/flows.module';
import { InboxModule } from './inbox/inbox.module';
import { OpsController, OpsCounts } from './ops/ops.controller';
import { HealthController } from './health/health.controller';
import { MessagingModule } from './messaging/messaging.module';
import { PlansModule } from './plans/plans.module';
import { RedisModule } from './redis/redis.module';
import { WorkspaceModule } from './workspace/workspace.module';

@Module({
  imports: [
    LoggerModule.forRoot({
      pinoHttp: {
        level: process.env.NODE_ENV === 'production' ? 'info' : 'debug',
        serializers: {
          req: (req: { url?: string }) => ({ ...req, url: req.url?.replace(/\/auth\/invitation\/[^?]+/i, '/auth/invitation/[redacted]') }),
        },
        redact: [
          'req.headers.authorization',
          'req.headers["x-ops-token"]',
          'req.headers["x-visitor-token"]',
          'req.headers["x-boat-client-proof"]',
        ],
      },
    }),
    EventEmitterModule.forRoot(),
    DatabaseModule,
    RedisModule,
    PlansModule,
    AuthModule,
    WorkspaceModule,
    BillingModule,
    MessagingModule,
    InboxModule,
    ExportModule,
    FlowsModule,
    AiModule,
  ],
  controllers: [HealthController, OpsController],
  providers: [OpsCounts],
})
export class AppModule {}
