import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { z } from 'zod';
import { Roles } from '../auth/decorators';
import { AuthedRequest } from '../common/types';
import { parse } from '../common/zod';
import { DatabaseService } from '../database/database.service';
import { assertOwnedUpload } from '../inbox/files/owned-upload';
import { PlansService } from '../plans/plans.service';
import type { PoolClient } from 'pg';

const draftSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    body: z.string().trim().min(1).max(2000),
    creativeUrl: z
      .url({ protocol: /^https$/ })
      .max(2048)
      .refine((value) => {
        const url = new URL(value);
        return !url.username && !url.password;
      })
      .optional(),
    facebookChannelId: z.uuid().optional(),
    whatsappChannelId: z.uuid().optional(),
    flowId: z.uuid().optional(),
    country: z.string().regex(/^[A-Z]{2}$/),
    audience: z.string().trim().max(1000),
    currency: z.enum(['EGP', 'USD', 'EUR', 'AED', 'SAR']),
    totalBudgetMinor: z.number().int().min(1).max(1000000000),
    startDate: z.iso.date(),
    endDate: z.iso.date(),
  })
  .refine((input) => input.startDate <= input.endDate);

@Controller('commerce/social/ad-drafts')
@Roles('owner', 'admin')
export class MarketingAdsController {
  constructor(
    private readonly db: DatabaseService,
    private readonly plans: PlansService,
  ) {}

  @Get()
  list(@Req() req: AuthedRequest) {
    return this.db.withTenant(req.user.tenantId, async (c) => {
      await this.assertAdDrafts(c);
      return (
        await c.query(
          `SELECT id,name,body,creative_url,facebook_channel_id,whatsapp_channel_id,flow_id,
         country,audience,currency,total_budget_minor,start_date::text,end_date::text
         FROM marketing_ad_drafts ORDER BY updated_at DESC,id LIMIT 100`,
        )
      ).rows;
    });
  }

  @Post()
  create(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.save(req, parse(draftSchema, body));
  }

  @Patch(':id')
  update(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.save(req, parse(draftSchema, body), id);
  }

  private async assertAdDrafts(c: PoolClient) {
    if ((await this.plans.getTenantPlan(c)).features.social_ads === false)
      throw new ForbiddenException('Paid ad drafts are disabled in this plan');
  }

  private save(req: AuthedRequest, input: z.infer<typeof draftSchema>, id?: string) {
    const { tenantId, userId } = req.user;
    return this.db.withTenant(tenantId, async (c) => {
      await this.assertAdDrafts(c);
      for (const [channel, type] of [
        [input.facebookChannelId, 'facebook'],
        [input.whatsappChannelId, 'whatsapp'],
      ]) {
        if (
          channel &&
          !(await c.query('SELECT id FROM channels WHERE id=$1 AND deleted_at IS NULL AND type=$2', [channel, type]))
            .rowCount
        )
          throw new BadRequestException('The selected channel is unavailable in this workspace');
      }
      if (
        input.flowId &&
        !(await c.query('SELECT id FROM flows WHERE id=$1 AND NOT is_component', [input.flowId]))
          .rowCount
      )
        throw new BadRequestException('The selected flow is unavailable in this workspace');
      await assertOwnedUpload(c, input.creativeUrl);
      const fields = [
        input.name,
        input.body,
        input.creativeUrl ?? null,
        input.facebookChannelId ?? null,
        input.whatsappChannelId ?? null,
        input.flowId ?? null,
        input.country,
        input.audience,
        input.currency,
        input.totalBudgetMinor,
        input.startDate,
        input.endDate,
      ];
      const result = id
        ? await c.query(
            `UPDATE marketing_ad_drafts SET name=$1,body=$2,creative_url=$3,facebook_channel_id=$4,whatsapp_channel_id=$5,
          flow_id=$6,country=$7,audience=$8,currency=$9,total_budget_minor=$10,start_date=$11,end_date=$12,updated_at=now()
          WHERE id=$13 RETURNING id`,
            [...fields, id],
          )
        : await c.query(
            `INSERT INTO marketing_ad_drafts(name,body,creative_url,facebook_channel_id,whatsapp_channel_id,flow_id,
          country,audience,currency,total_budget_minor,start_date,end_date,tenant_id)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
            [...fields, tenantId],
          );
      if (!result.rowCount) throw new BadRequestException('Ad draft not found');
      await c.query(
        "INSERT INTO audit_logs(tenant_id,actor_id,action,resource_type,resource_id) VALUES($1,$2,$3,'marketing_ad_drafts',$4)",
        [tenantId, userId, id ? 'update' : 'insert', result.rows[0].id],
      );
      return { id: result.rows[0].id };
    });
  }
}
