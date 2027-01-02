import {
  BadRequestException,
  ConflictException,
  Body,
  Controller,
  Get,
  Delete,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { Roles } from '../auth/decorators';
import { AuthedRequest } from '../common/types';
import { parse } from '../common/zod';
import { DatabaseService } from '../database/database.service';
import { PlansService } from '../plans/plans.service';
import { CryptoService } from '../messaging/crypto.service';
const agentSchema = z.object({
  allowedTools: z
    .array(z.enum(['handoff_to_human', 'create_followup', 'tag_contact']))
    .max(3)
    .refine(v=>new Set(v).size===v.length,'Duplicate tools are not permitted')
    .default(['handoff_to_human']),
  name: z.string().trim().min(1).max(100),
  instructions: z.string().max(4000).default(''),
  providerId: z.string().uuid().nullable().optional(),
  sourceIds: z.array(z.string().uuid()).max(100).default([]),
  enabled: z.boolean().default(false),
  isDefault: z.boolean().default(false),
});
@Controller('agents')
@Roles('owner', 'admin')
export class AgentsController {
  constructor(
    private db: DatabaseService,
    private plans: PlansService,
    private crypto: CryptoService,
  ) {}
  @Get() list(@Req() r: AuthedRequest) {
    return this.db.withTenant(r.user.tenantId, async (c) => ({
      agents: (await c.query('SELECT * FROM ai_agents ORDER BY name')).rows,
      providers: (
        await c.query(
          'SELECT id,name,kind,model,enabled,key_version,key_rotated_at,revision,retired_at,supports_tools,context_token_limit,max_output_tokens,input_microusd_per_million,output_microusd_per_million FROM ai_providers ORDER BY name',
        )
      ).rows,
      runs: (
        await c.query(
          'SELECT id,agent_id,input_tokens,output_tokens,cost_microusd,model,status,error,created_at,provider_id,input_rate_microusd,output_rate_microusd FROM ai_runs ORDER BY created_at DESC LIMIT 100',
        )
      ).rows,
    }));
  }
  @Get('runs/index') runsIndex(@Req() r:AuthedRequest,@Query() query:unknown){
    const q=parse(z.object({q:z.string().trim().max(200).default(''),status:z.string().max(40).default(''),page:z.coerce.number().int().min(1).max(100000).default(1),limit:z.coerce.number().int().min(1).max(100).default(25)}),query);
    return this.db.withTenant(r.user.tenantId,async c=>{
      const where=" WHERE ($1='' OR status=$1) AND ($2='' OR strpos(lower(COALESCE(model,'')),lower($2))>0 OR strpos(id::text,lower($2))>0 OR strpos(COALESCE(agent_id::text,''),lower($2))>0)";
      const total=Number((await c.query('SELECT count(*)::int AS n FROM ai_runs'+where,[q.status,q.q])).rows[0].n);
      const items=(await c.query('SELECT id,agent_id,input_tokens,output_tokens,cost_microusd,model,status,error,created_at,provider_id,input_rate_microusd,output_rate_microusd FROM ai_runs'+where+' ORDER BY created_at DESC,id DESC LIMIT $3 OFFSET $4',[q.status,q.q,q.limit,(q.page-1)*q.limit])).rows;
      return {items,total};
    });
  }
  @Get('models/index') modelsIndex(@Req() r:AuthedRequest,@Query() query:unknown){
    const q=parse(z.object({q:z.string().trim().max(200).default(''),page:z.coerce.number().int().min(1).max(100000).default(1),limit:z.coerce.number().int().min(1).max(100).default(25)}),query);
    return this.db.withTenant(r.user.tenantId,async c=>{
      const from=" FROM ai_model_versions v JOIN ai_providers p ON p.id=v.provider_id WHERE ($1='' OR strpos(lower(p.name||' '||v.model||' '||v.kind),lower($1))>0)";
      const total=Number((await c.query('SELECT count(*)::int AS n'+from,[q.q])).rows[0].n);
      const items=(await c.query('SELECT v.*,p.name AS provider_name,p.retired_at,p.enabled'+from+' ORDER BY v.created_at DESC,v.id DESC LIMIT $2 OFFSET $3',[q.q,q.limit,(q.page-1)*q.limit])).rows;
      return {items,total};
    });
  }
  @Get('models') models(@Req() r: AuthedRequest) {
    return this.db.withTenant(
      r.user.tenantId,
      async (c) =>
        (
          await c.query(
            'SELECT v.*,p.name AS provider_name,p.retired_at,p.enabled FROM ai_model_versions v JOIN ai_providers p ON p.id=v.provider_id ORDER BY v.created_at DESC,v.id DESC LIMIT 500',
          )
        ).rows,
    );
  }
  @Get('tool-audits') audits(@Req() r: AuthedRequest, @Query() query: unknown) {
    const q = parse(
      z.object({
        outcome: z
          .enum(['all', 'applied', 'noop', 'denied', 'invalid', 'limit', 'failed'])
          .default('all'),
        cursor: z.string().uuid().optional(),
        runId: z.string().uuid().optional(),
      }),
      query,
    );
    return this.db.withTenant(
      r.user.tenantId,
      async (c) =>
        (
          await c.query(
            "SELECT id,run_id,agent_id,tool_index,tool_name,input_hash,outcome,resource_id,created_at FROM ai_tool_audits WHERE ($1='all' OR outcome=$1) AND ($2::uuid IS NULL OR run_id=$2) AND ($3::uuid IS NULL OR (created_at,id)<(SELECT created_at,id FROM ai_tool_audits WHERE id=$3)) ORDER BY created_at DESC,id DESC LIMIT 100",
            [q.outcome, q.runId ?? null, q.cursor ?? null],
          )
        ).rows,
    );
  }
  @Post('providers') provider(@Req() r: AuthedRequest, @Body() body: unknown) {
    const b = parse(
      z.object({
        name: z.string().trim().min(1).max(100),
        kind: z.enum(['anthropic', 'openai']),
        model: z.string().regex(/^[a-zA-Z0-9._-]{1,100}$/),
        apiKey: z.string().min(10).max(4000),
        enabled: z.boolean().default(false),
        inputUsdPerMillion: z.number().finite().min(0).max(10000).nullable().optional(),
        outputUsdPerMillion: z.number().finite().min(0).max(10000).nullable().optional(),
      }),
      body,
    );
    return this.db.withTenant(
      r.user.tenantId,
      async (c) =>
        (
          await c.query(
            'INSERT INTO ai_providers(tenant_id,name,kind,model,credentials_enc,enabled,input_microusd_per_million,output_microusd_per_million) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,name,kind,model,enabled',
            [
              r.user.tenantId,
              b.name,
              b.kind,
              b.model,
              this.crypto.encrypt({ apiKey: b.apiKey }),
              b.enabled,
              b.inputUsdPerMillion == null ? null : Math.round(b.inputUsdPerMillion * 1000000),
              b.outputUsdPerMillion == null ? null : Math.round(b.outputUsdPerMillion * 1000000),
            ],
          )
        ).rows[0],
    );
  }
  @Patch('providers/:id') providerStatus(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const b = parse(
      z
        .object({
          revision: z.number().int().positive().optional(),
          enabled: z.boolean().optional(),
          name: z.string().trim().min(1).max(100).optional(),
          model: z
            .string()
            .regex(/^[a-zA-Z0-9._-]{1,100}$/)
            .optional(),
          supportsTools: z.boolean().optional(),
          contextTokenLimit: z.number().int().min(1024).max(2000000).optional(),
          maxOutputTokens: z.number().int().min(1).max(64000).optional(),
          inputUsdPerMillion: z.number().finite().min(0).max(10000).nullable().optional(),
          outputUsdPerMillion: z.number().finite().min(0).max(10000).nullable().optional(),
        })
        .strict(),
      body,
    );
    return this.db.withTenant(r.user.tenantId, async (c) => {
      // Same lock as generation and agent assignment: changes cannot race an active call.
      await c.query('SELECT id FROM tenants FOR NO KEY UPDATE');
      const old = (await c.query('SELECT * FROM ai_providers WHERE id=$1 FOR UPDATE', [id]))
        .rows[0];
      if (!old) throw new NotFoundException();
      if (old.retired_at) throw new BadRequestException('Retired providers cannot be changed');
      if (b.revision !== undefined && old.revision !== b.revision)
        throw new ConflictException('Provider changed; reload before saving');
      if (
        (b.model !== undefined ||
          b.supportsTools !== undefined ||
          b.contextTokenLimit !== undefined ||
          b.maxOutputTokens !== undefined ||
          b.name !== undefined ||
          b.inputUsdPerMillion !== undefined ||
          b.outputUsdPerMillion !== undefined) &&
        b.revision === undefined
      )
        throw new BadRequestException('Revision is required for provider edits');
      if (
        b.supportsTools === false &&
        (
          await c.query(
            'SELECT 1 FROM ai_agents WHERE provider_id=$1 AND enabled AND cardinality(allowed_tools)>0 LIMIT 1',
            [id],
          )
        ).rowCount
      )
        throw new BadRequestException('Disable or reassign agents requiring tools first');
      if (
        (b.maxOutputTokens ?? old.max_output_tokens) >=
        (b.contextTokenLimit ?? old.context_token_limit)
      )
        throw new BadRequestException('Output limit must be below the context limit');
      return (
        await c.query(
          `UPDATE ai_providers SET name=$2,model=$3,enabled=$4,supports_tools=$5,
         input_microusd_per_million=$6,output_microusd_per_million=$7,context_token_limit=$8,max_output_tokens=$9,revision=revision+1
         WHERE id=$1 RETURNING id,name,kind,model,enabled,supports_tools,revision,retired_at`,
          [
            id,
            b.name ?? old.name,
            b.model ?? old.model,
            b.enabled ?? old.enabled,
            b.supportsTools ?? old.supports_tools,
            b.inputUsdPerMillion === undefined
              ? old.input_microusd_per_million
              : b.inputUsdPerMillion === null
                ? null
                : Math.round(b.inputUsdPerMillion * 1000000),
            b.outputUsdPerMillion === undefined
              ? old.output_microusd_per_million
              : b.outputUsdPerMillion === null
                ? null
                : Math.round(b.outputUsdPerMillion * 1000000),
            b.contextTokenLimit ?? old.context_token_limit,
            b.maxOutputTokens ?? old.max_output_tokens,
          ],
        )
      ).rows[0];
    });
  }
  @Post('providers/:id/retire') retire(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const b = parse(z.object({ revision: z.number().int().positive() }).strict(), body);
    return this.db.withTenant(r.user.tenantId, async (c) => {
      await c.query('SELECT id FROM tenants FOR NO KEY UPDATE');
      const old = (await c.query('SELECT * FROM ai_providers WHERE id=$1 FOR UPDATE', [id]))
        .rows[0];
      if (!old) throw new NotFoundException();
      if (old.revision !== b.revision)
        throw new ConflictException('Provider changed; reload before retiring');
      if (old.retired_at) return { id, retired: true };
      // Preserve references and run history; erase the credential without cascading deletion.
      await c.query(
        'UPDATE ai_providers SET enabled=false,retired_at=now(),credentials_enc=$2,revision=revision+1 WHERE id=$1',
        [id, this.crypto.encrypt({})],
      );
      return { id, retired: true };
    });
  }
  @Post('providers/:id/rotate') rotate(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const input = parse(z.object({ apiKey: z.string().min(10).max(4000) }), body);
    return this.db.withTenant(r.user.tenantId, async (c) => {
      await c.query('SELECT id FROM tenants FOR NO KEY UPDATE');
      const row = (
        await c.query(
          'UPDATE ai_providers SET credentials_enc=$2,key_version=key_version+1,key_rotated_at=now(),revision=revision+1 WHERE id=$1 AND retired_at IS NULL RETURNING id,key_version,key_rotated_at',
          [id, this.crypto.encrypt({ apiKey: input.apiKey })],
        )
      ).rows[0];
      if (!row) throw new NotFoundException();
      return row;
    });
  }
  @Get('routes') routes(@Req() r: AuthedRequest) {
    return this.db.withTenant(
      r.user.tenantId,
      async (c) =>
        (
          await c.query(
            'SELECT r.*,a.name AS agent_name,ch.name AS channel_name,f.name AS flow_name FROM ai_routes r JOIN ai_agents a ON a.id=r.agent_id LEFT JOIN channels ch ON ch.id=r.channel_id LEFT JOIN flows f ON f.id=r.flow_id ORDER BY a.name',
          )
        ).rows,
    );
  }
  @Post('routes') route(@Req() r: AuthedRequest, @Body() body: unknown) {
    const b = parse(
      z.object({
        agentId: z.string().uuid(),
        scope: z.enum(['channel', 'flow']),
        scopeId: z.string().uuid(),
      }),
      body,
    );
    return this.db.withTenant(r.user.tenantId, async (c) => {
      await c.query('SELECT id FROM tenants FOR NO KEY UPDATE');
      if (!(await c.query('SELECT 1 FROM ai_agents WHERE id=$1', [b.agentId])).rowCount)
        throw new NotFoundException('Agent not found');
      const table = b.scope === 'channel' ? 'channels' : 'flows',
        column = b.scope === 'channel' ? 'channel_id' : 'flow_id';
      if (!(await c.query(`SELECT 1 FROM ${table} WHERE id=$1${b.scope === 'channel' ? ' AND deleted_at IS NULL' : ''}`, [b.scopeId])).rowCount)
        throw new NotFoundException('Scope not found');
      await c.query(`DELETE FROM ai_routes WHERE ${column}=$1`, [b.scopeId]);
      return (
        await c.query(
          `INSERT INTO ai_routes(tenant_id,agent_id,${column}) VALUES($1,$2,$3) RETURNING *`,
          [r.user.tenantId, b.agentId, b.scopeId],
        )
      ).rows[0];
    });
  }
  @Delete('routes/:id') removeRoute(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.db.withTenant(r.user.tenantId, async (c) => {
      if (!(await c.query('DELETE FROM ai_routes WHERE id=$1', [id])).rowCount)
        throw new NotFoundException();
      return { removed: true };
    });
  }
  @Post() create(@Req() r: AuthedRequest, @Body() body: unknown) {
    return this.save(r, parse(agentSchema, body));
  }
  @Patch(':id') update(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const {revision,...agent}=parse(agentSchema.extend({revision:z.number().int().positive()}),body);
    return this.save(r,agent,id,revision);
  }
  private save(r: AuthedRequest, b: z.infer<typeof agentSchema>, id?: string,expectedRevision?:number) {
    return this.db.withTenant(r.user.tenantId, async (c) => {
      await c.query('SELECT id FROM tenants FOR NO KEY UPDATE');
      if(id){const existing=(await c.query('SELECT revision FROM ai_agents WHERE id=$1 FOR UPDATE',[id])).rows[0];if(!existing)throw new NotFoundException('Agent not found');if(existing.revision!==expectedRevision)throw new ConflictException('Agent changed; reload before saving');}
      if (!id)
        await this.plans.assertWithinLimit(
          c,
          'ai_agents',
          (await c.query('SELECT count(*)::int AS n FROM ai_agents')).rows[0].n,
        );
      if (b.providerId) {
        const provider = (await c.query('SELECT * FROM ai_providers WHERE id=$1', [b.providerId]))
          .rows[0];
        if (!provider) throw new NotFoundException('Provider not found');
        if (provider.retired_at)
          throw new BadRequestException('Provider is retired; choose another provider');
        if (b.enabled && b.allowedTools.length && !provider.supports_tools)
          throw new BadRequestException(
            'This model configuration does not support the requested tools',
          );
      }
      if (
        b.sourceIds.length !==
        (await c.query("SELECT id FROM knowledge_sources WHERE id=ANY($1::uuid[]) AND archived_at IS NULL AND status='ready'", [b.sourceIds]))
          .rowCount
      )
        throw new BadRequestException('Knowledge source is missing, duplicated, archived or not ready');
      if (b.isDefault) await c.query('UPDATE ai_agents SET is_default=false,revision=revision+1 WHERE is_default AND id IS DISTINCT FROM $1::uuid',[id??null]);
      const row = (
        await c.query(
          id
            ? 'UPDATE ai_agents SET name=$2,instructions=$3,provider_id=$4,source_ids=$5,enabled=$6,is_default=$7,allowed_tools=$8,revision=revision+1 WHERE id=$1 RETURNING *'
            : 'INSERT INTO ai_agents(tenant_id,name,instructions,provider_id,source_ids,enabled,is_default,allowed_tools) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',
          [
            id ?? r.user.tenantId,
            b.name,
            b.instructions,
            b.providerId ?? null,
            b.sourceIds,
            b.enabled,
            b.isDefault,
            b.allowedTools,
          ],
        )
      ).rows[0];
      if (!row) throw new NotFoundException('Agent not found');
      return row;
    });
  }
}
