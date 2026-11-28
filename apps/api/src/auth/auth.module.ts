import { AccountEmail, AccountEmailController } from './account-email';
import { CryptoService } from '../messaging/crypto.service';
import { AuthRateLimit } from './auth-rate-limit';
import { SessionsController } from './sessions.controller';
import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { env } from '../config/env';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';

@Global()
@Module({
  imports: [
    JwtModule.register({
      global: true,
      secret: env.JWT_SECRET,
      signOptions: { expiresIn: env.JWT_ACCESS_TTL_SECONDS },
    }),
  ],
  controllers: [AuthController, SessionsController, AccountEmailController],
  providers: [AccountEmail, CryptoService, AuthRateLimit, AuthService, { provide: APP_GUARD, useClass: AuthGuard }],
  exports: [AuthService],
})
export class AuthModule {}
