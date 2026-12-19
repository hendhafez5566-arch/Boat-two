import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Post,
  Query,
  RawBodyRequest,
  Req,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Request } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { Public } from '../auth/decorators';
import { env } from '../config/env';
import { MessagingWorker } from './messaging.worker';
import { parseMeta, parseWhatsApp } from './webhook-parsers';

@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly worker: MessagingWorker) {}

  private verifyChallenge(mode: string, token: string, challenge: string) {
    if (!env.META_VERIFY_TOKEN) throw new ServiceUnavailableException('META_VERIFY_TOKEN not configured');
    if (mode !== 'subscribe' || token !== env.META_VERIFY_TOKEN) throw new ForbiddenException();
    return challenge;
  }

  private verifySignature(req: RawBodyRequest<Request>, signature?: string) {
    if (!env.META_APP_SECRET) throw new ServiceUnavailableException('META_APP_SECRET not configured');
    if (!req.rawBody || !signature?.startsWith('sha256=')) throw new BadRequestException('Missing signature');
    const expected = createHmac('sha256', env.META_APP_SECRET).update(req.rawBody).digest('hex');
    const given = signature.slice(7);
    const a = Buffer.from(expected);
    const b = Buffer.from(given);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new ForbiddenException('Bad signature');
  }

  @Public() @Get('whatsapp')
  whatsappVerify(
    @Query('hub.mode') mode: string,
    @Query('hub.verify_token') token: string,
    @Query('hub.challenge') challenge: string,
  ) {
    return this.verifyChallenge(mode, token, challenge);
  }

  @Public() @Get('meta')
  metaVerify(
    @Query('hub.mode') mode: string,
    @Query('hub.verify_token') token: string,
    @Query('hub.challenge') challenge: string,
  ) {
    return this.verifyChallenge(mode, token, challenge);
  }

  @Public() @Post('whatsapp') @HttpCode(200)
  async whatsapp(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-hub-signature-256') sig: string | undefined,
    @Body() body: Record<string, unknown>,
  ) {
    this.verifySignature(req, sig);
    await this.worker.accept('whatsapp', parseWhatsApp(body));
    return { received: true };
  }

  @Public() @Post('meta') @HttpCode(200)
  async meta(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-hub-signature-256') sig: string | undefined,
    @Body() body: Record<string, unknown>,
  ) {
    this.verifySignature(req, sig);
    await this.worker.accept('meta', parseMeta(body));
    return { received: true };
  }

}
