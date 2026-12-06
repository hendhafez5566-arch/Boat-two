import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { Roles } from '../auth/decorators';
import type { AuthedRequest } from '../common/types';
import { parse } from '../common/zod';
import { DatabaseService } from '../database/database.service';
import { PlansService } from '../plans/plans.service';

const field = z.string().trim().min(1).max(80);
const points = z.number().int().min(1).max(500);
const ruleSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('tag'), key: field, points }),
  z.object({ kind: z.literal('present'), key: field, points }),
  z.object({ kind: z.literal('minimum'), key: field, value: z.number().finite(), points }),
  z.object({
    kind: z.literal('lifecycle'),
    key: z.enum(['lead', 'qualified', 'customer', 'inactive']),
    points,
  }),
]);
const policySchema = z
  .object({
    revision: z.number().int().min(0),
    threshold: z.number().int().min(1).max(10000),
    rules: z.array(ruleSchema).max(20),
  })
  .refine(
    ({ rules }) =>
      new Set(
        rules.map((rule) =>
          JSON.stringify([rule.kind, rule.key, 'value' in rule ? rule.value : null]),
        ),
      ).size === rules.length,
    'Each condition must be unique',
  );
type Rule = z.infer<typeof ruleSchema>;

export function scoreLead(
  contact: { tags: string[]; lifecycle: string; attributes: Record<string, unknown> },
  rules: Rule[],
) {
  const matched = rules.filter((rule) => {
    if (rule.kind === 'tag') return contact.tags.includes(rule.key);
    if (rule.kind === 'lifecycle') return contact.lifecycle === rule.key;
    if (!Object.hasOwn(contact.attributes, rule.key)) return false;
    const value = contact.attributes[rule.key];
    if (rule.kind === 'present')
      return typeof value === 'string' ? !!value.trim() : value !== null && value !== undefined;
    if (
      typeof value !== 'number' &&
      (typeof value !== 'string' || !/^[+-]?\d+(?:\.\d+)?$/.test(value.trim()))
    )
      return false;
    return Number.isFinite(Number(value)) && Number(value) >= rule.value;
  });
  return { score: matched.reduce((sum, rule) => sum + rule.points, 0), matched };
}

@Controller('commerce/social/lead-scoring')
@Roles('owner', 'admin')
export class MarketingLeadScoringController {
  constructor(
    private readonly db: DatabaseService,
    private readonly plans: PlansService,
  ) {}

  private async check(c: PoolClient) {
    if ((await this.plans.getTenantPlan(c)).features.social_lead_scoring === false)
      throw new ForbiddenException('Lead scoring is disabled for this plan');
  }

  private async read(c: PoolClient) {
    return (
      (
        await c.query<z.infer<typeof policySchema>>(
          'SELECT revision,rules,threshold FROM marketing_lead_scoring',
        )
      ).rows[0] ?? { revision: 0, rules: [], threshold: 50 }
    );
  }

  @Get()
  get(@Req() req: AuthedRequest) {
    return this.db.withTenant(req.user.tenantId, async (c) => {
      await this.check(c);
      return this.read(c);
    });
  }

  @Put()
  save(@Req() req: AuthedRequest, @Body() body: unknown) {
    const input = parse(policySchema, body);
    return this.db.withTenant(req.user.tenantId, async (c) => {
      await this.check(c);
      const result = await c.query(
        `INSERT INTO marketing_lead_scoring (tenant_id,rules,threshold)
         SELECT $1,$2::jsonb,$3 WHERE $4=0 OR EXISTS
           (SELECT 1 FROM marketing_lead_scoring WHERE revision=$4)
         ON CONFLICT (tenant_id) DO UPDATE SET rules=excluded.rules,threshold=excluded.threshold,
           revision=marketing_lead_scoring.revision+1
         WHERE marketing_lead_scoring.revision=$4 RETURNING revision,rules,threshold`,
        [req.user.tenantId, JSON.stringify(input.rules), input.threshold, input.revision],
      );
      if (!result.rowCount)
        throw new ConflictException('Scoring settings changed. Reload and try again');
      await c.query(
        "INSERT INTO audit_logs(tenant_id,actor_id,action,resource_type,resource_id) VALUES($1,$2,'update','marketing_lead_scoring',$1::uuid::text)",
        [req.user.tenantId, req.user.userId],
      );
      return result.rows[0];
    });
  }

  @Get('contacts')
  evaluate(@Req() req: AuthedRequest, @Query('q') input: unknown) {
    const q = parse(z.string().trim().min(2).max(100), input);
    return this.db.withTenant(req.user.tenantId, async (c) => {
      await this.check(c);
      const policy = await this.read(c);
      const contacts = (
        await c.query<{
          id: string;
          name: string | null;
          tags: string[];
          lifecycle: string;
          attributes: Record<string, unknown>;
        }>(
          `SELECT id,name,tags,lifecycle,attributes FROM contacts WHERE merged_into_id IS NULL
         AND strpos(lower(coalesce(name,'')),lower($1))>0 ORDER BY name,id LIMIT 25`,
          [q],
        )
      ).rows;
      return contacts.map(({ id, name, ...contact }) => {
        const { score, matched } = scoreLead(contact, policy.rules);
        return {
          id,
          name,
          score,
          qualified: policy.rules.length > 0 && score >= policy.threshold,
          matched,
        };
      });
    });
  }
}
