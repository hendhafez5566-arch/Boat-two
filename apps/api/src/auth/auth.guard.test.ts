import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { signWidgetToken, WIDGET_TOKEN_LIFETIME_SECONDS } from '../security/widget-token';
import { AuthGuard } from './auth.guard';

test('a genuine widget token cannot authenticate an app handler', async () => {
  const jwt = new JwtService({ secret: 'synthetic-app-signing-key-'.repeat(2) });
  const token = signWidgetToken('synthetic-widget-signing-key-'.repeat(2), 'channel', 'visitor', Math.floor(Date.now() / 1000) + WIDGET_TOKEN_LIFETIME_SECONDS);
  const guard = new AuthGuard(jwt, new Reflector(), {
    query: () => assert.fail('A widget token must be rejected before an account query'),
  } as never);
  const context = {
    getHandler: () => function protectedHandler() {},
    getClass: () => class ProtectedController {},
    switchToHttp: () => ({ getRequest: () => ({ headers: { authorization: 'Bearer ' + token } }) }),
  } as unknown as ExecutionContext;
  await assert.rejects(() => guard.canActivate(context), (error: unknown) =>
    error instanceof UnauthorizedException && error.getStatus() === 401);
});
