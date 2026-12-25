import {
  Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Req, UploadedFile, UseInterceptors,
  BadRequestException, ForbiddenException, Query,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import { env } from '../config/env';
import { Roles } from '../auth/decorators';
import { AuthedRequest } from '../common/types';
import { parse } from '../common/zod';
import { AiService, MAX_TOKEN_CORRECTION } from './ai.service';
import { KnowledgeService } from './knowledge/knowledge.service';

const settingsSchema = z.object({
  enabled: z.boolean().optional(),
  auto_reply: z.boolean().optional(),
  business_name: z.string().max(120).nullable().optional(),
  instructions: z.string().max(4000).nullable().optional(),
  tone: z.enum(['friendly', 'professional', 'concise']).optional(),
  language: z.enum(['auto', 'ar', 'en']).optional(),
  handoff_enabled: z.boolean().optional(),
  fallback_message: z.string().min(1).max(500).optional(),
  handoff_message: z.string().min(1).max(500).optional(),
  max_history: z.number().int().min(2).max(30).optional(),
  temperature: z.number().min(0).max(1).optional(),
});
const askSchema = z.object({ question: z.string().min(1).max(1000) });

const sourceSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), title: z.string().min(1).max(200), content: z.string().min(1).max(300_000) }),
  z.object({
    type: z.literal('faq'),
    title: z.string().min(1).max(200),
    items: z.array(z.object({ question: z.string().min(1).max(500), answer: z.string().min(1).max(2500) })).min(1).max(300),
  }),
  z.object({ type: z.literal('url'), url: z.string().url().max(2000), title: z.string().max(200).optional() }),
]);

@Controller('ai')
export class AiController {
  constructor(
    private readonly ai: AiService,
    private readonly knowledge: KnowledgeService,
  ) {}

  private requirePlatformAdmin(req: AuthedRequest) {
    if (!env.PLATFORM_AI_ADMIN_IDS.includes(req.user.userId)) throw new ForbiddenException();
  }

  private usagePeriod(month: string) {
    return parse(z.string().regex(/^[2-9][0-9]{3}-(0[1-9]|1[0-2])$/), month) + '-01';
  }

  @Roles('owner', 'admin', 'agent') @Get('platform/usage')
  platformUsage(@Req() req: AuthedRequest, @Query('month') month: string, @Query('after') after?: string) {
    this.requirePlatformAdmin(req);
    return this.ai.platformUsage(this.usagePeriod(month), parse(z.string().uuid().optional(), after));
  }

  @Roles('owner', 'admin', 'agent') @Get('platform/usage/:tenantId/audit')
  platformAudit(@Req() req: AuthedRequest, @Param('tenantId', ParseUUIDPipe) tenantId: string, @Query('month') month: string) {
    this.requirePlatformAdmin(req);
    return this.ai.platformUsageAudit(tenantId, this.usagePeriod(month));
  }

  @Roles('owner', 'admin') @Put('platform/usage/:tenantId')
  platformCorrection(@Req() req: AuthedRequest, @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Query('month') month: string, @Body() body: unknown) {
    if (!env.PLATFORM_AI_CORRECTOR_IDS.includes(req.user.userId)) throw new ForbiddenException();
    const tokenCount = z.number().int().min(0).max(MAX_TOKEN_CORRECTION);
    const previousCount = z.number().int().nonnegative().safe();
    return this.ai.correctPlatformUsage(tenantId, req.user.userId, this.usagePeriod(month), parse(z.object({
      inputTokens: tokenCount, outputTokens: tokenCount, previousInputTokens: previousCount,
      previousOutputTokens: previousCount, confirmLargeChange: z.boolean().optional(), reason: z.string().trim().min(1).max(500),
    }), body));
  }

  @Roles('owner', 'admin') @Post('platform/usage/:tenantId/unblock')
  platformUnblock(@Req() req: AuthedRequest, @Param('tenantId', ParseUUIDPipe) tenantId: string, @Body() body: unknown) {
    if (!env.PLATFORM_AI_CORRECTOR_IDS.includes(req.user.userId)) throw new ForbiddenException();
    const { reason } = parse(z.object({ reason: z.string().trim().min(1).max(500) }), body);
    return this.ai.unblockPlatformUsage(tenantId, req.user.userId, reason);
  }

  @Roles('owner', 'admin', 'agent') @Get('status')
  status(@Req() req: AuthedRequest) {
    return { maxOutputTokens: env.AI_MAX_OUTPUT_TOKENS, llmConfigured: this.ai.configured, embeddingsConfigured: this.knowledge.configured, platformUsageAdmin: env.PLATFORM_AI_ADMIN_IDS.includes(req.user.userId),
      platformUsageCorrector: env.PLATFORM_AI_CORRECTOR_IDS.includes(req.user.userId) };
  }

  @Roles('owner', 'admin', 'agent') @Get('settings')
  settings(@Req() req: AuthedRequest) {
    return this.ai.getSettings(req.user.tenantId);
  }

  @Roles('owner', 'admin') @Put('settings')
  save(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.ai.saveSettings(req.user.tenantId, parse(settingsSchema, body), req.user.userId);
  }

  @Roles('owner', 'admin', 'agent') @Get('usage')
  async usage(@Req() req: AuthedRequest) {
    return { ...await this.ai.usage(req.user.tenantId), canEditQuota: req.user.role === 'owner' };
  }

  @Roles('owner') @Put('quota')
  async saveQuota(@Req() req: AuthedRequest, @Body() body: unknown) {
    const { daily, conversation } = parse(z.object({
      daily: z.number().int().min(1).max(2147483647),
      conversation: z.number().int().min(1).max(2147483647),
    }), body);
    await this.ai.saveQuota(req.user.tenantId, daily, conversation, req.user.userId);
    return this.usage(req);
  }

  @Roles('owner', 'admin') @Post('reservations/release')
  releasePending(@Req() req: AuthedRequest, @Body() body: unknown) {
    const { reason } = parse(z.object({ reason: z.string().trim().min(1).max(500) }), body);
    return this.ai.releasePending(req.user.tenantId, req.user.userId, reason);
  }

  @Roles('owner', 'admin') @Get('reservations/audit')
  releaseAudit(@Req() req: AuthedRequest) {
    return this.ai.releaseAudit(req.user.tenantId);
  }

  @Roles('owner', 'admin') @Post('test')
  test(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.ai.playground(req.user.tenantId, parse(askSchema, body).question);
  }

  // ---------------------------------------------------------------- knowledge

  @Roles('owner', 'admin', 'agent') @Get('knowledge')
  list(@Req() req: AuthedRequest) {
    return this.knowledge.list(req.user.tenantId);
  }

  @Roles('owner', 'admin') @Post('knowledge')
  create(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.knowledge.create(req.user.tenantId, req.user.userId, parse(sourceSchema, body));
  }

  @Roles('owner', 'admin') @Post('knowledge/upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  upload(@Req() req: AuthedRequest, @UploadedFile() file: { originalname: string; mimetype: string; buffer: Buffer } | undefined, @Body('title') title?: string) {
    if (!file) throw new BadRequestException('file is required');
    return this.knowledge.createFromFile(req.user.tenantId, req.user.userId, { name: file.originalname, mime: file.mimetype, buf: file.buffer, title });
  }

  @Roles('owner', 'admin') @Post('knowledge/search')
  search(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.knowledge.search(req.user.tenantId, parse(askSchema, body).question, 6);
  }

  @Roles('owner', 'admin', 'agent') @Get('knowledge/:id')
  get(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.knowledge.get(req.user.tenantId, id);
  }

  @Roles('owner', 'admin') @Post('knowledge/:id/reindex')
  reindex(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.knowledge.reindex(req.user.tenantId, id);
  }

  @Roles('owner', 'admin') @Delete('knowledge/:id')
  remove(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.knowledge.remove(req.user.tenantId, id);
  }
}
