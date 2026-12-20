import { Roles } from '../auth/decorators';
import type { Response } from 'express';
import { Body, Controller, Get, Header, HttpCode, Param, Post, Req, Res, HttpException, UnauthorizedException } from '@nestjs/common';
import { z } from 'zod';
import { AuthedRequest } from '../common/types';
import { parse } from '../common/zod';
import { Public } from './decorators';
import { AuthService } from './auth.service';

const password = z.string().min(8).max(128);

const registerSchema = z.object({
  email: z.string().email(),
  password,
  fullName: z.string().min(1).max(120),
  workspaceName: z.string().min(1).max(120),
});
const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  tenantId: z.string().uuid().optional(),
});
const refreshSchema = z.object({ refreshToken: z.string().min(10) });
const switchSchema = z.object({ tenantId: z.string().uuid() });
const acceptSchema = z.object({
  token: z.string().min(10),
  password,
  fullName: z.string().min(1).max(120),
});

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public() @Post('register')
  register(@Body() body: unknown) {
    return this.auth.register(parse(registerSchema, body));
  }

  @Public() @Post('login') @HttpCode(200)
  async login(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    try {
      return await this.auth.login(parse(loginSchema, body));
    } catch (error) {
      const retry: unknown = res.locals.loginFailureRetryAfter;
      if (typeof retry === 'number' && (error instanceof UnauthorizedException ||
        (error instanceof HttpException && error.getStatus() === 429))) {
        res.setHeader('Retry-After', String(retry));
        throw new HttpException('Too many requests', 429);
      }
      throw error;
    }
  }

  @Public() @Post('refresh') @HttpCode(200)
  refresh(@Body() body: unknown) {
    return this.auth.refresh(parse(refreshSchema, body).refreshToken);
  }

  @Public() @Post('logout') @HttpCode(204)
  async logout(@Body() body: unknown) {
    await this.auth.logout(parse(refreshSchema, body).refreshToken);
  }

  @Public() @Get('invitation/:token') @Header('Cache-Control', 'no-store')
  invitation(@Param('token') token: string) {
    return this.auth.invitation(token);
  }

  @Public() @Post('accept-invitation')
  accept(@Body() body: unknown) {
    return this.auth.acceptInvitation(parse(acceptSchema, body));
  }

  @Roles('owner', 'admin', 'agent') @Post('switch-tenant') @HttpCode(200)
  switchTenant(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.auth.switchTenant(req.user.userId, parse(switchSchema, body).tenantId);
  }

  @Roles('owner', 'admin', 'agent') @Get('me')
  me(@Req() req: AuthedRequest) {
    return this.auth.me(req.user.userId);
  }
}
