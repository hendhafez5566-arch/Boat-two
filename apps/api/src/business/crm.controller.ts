import { OrderWorkflowsService } from '../commerce/order-workflows.service';
import {
  BadRequestException,
  Body,
  Controller,
  ConflictException,
  Delete,
  Get,
  ForbiddenException,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { z } from 'zod';
import { Roles } from '../auth/decorators';
import { AuthedRequest } from '../common/types';
import { parse, sparsePatch } from '../common/zod';
import { crmDate, overviewSchema } from './crm-overview';
import { CrmService } from './crm.service';
import { contactSchema, filtersSchema, pagination } from './schemas';
@Controller('crm')
export class CrmController {
  constructor(private crm: CrmService, private orderWorkflows: OrderWorkflowsService) {}
  @Get('contacts') list(@Req() r: AuthedRequest, @Query() query: unknown) {
    const q = parse(
      pagination
        .merge(filtersSchema)
        .extend({ sort: z.enum(['latest', 'oldest', 'name']).default('latest') }),
      query,
    );
    return this.crm.list(r.user.tenantId, q, q.page, q.limit, q.sort);
  }
  @Get('contacts-summary') summary(@Req() r: AuthedRequest, @Query() query: unknown) {
    return this.crm.summary(r.user.tenantId, parse(filtersSchema, query));
  }
  @Get('contacts/:id/profile') profile(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.crm.profile(r.user.tenantId, id);
  }
  @Patch('contacts/:id/profile') @Roles('owner', 'admin') patchProfile(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const { requestId, ...patch } = parse(
      sparsePatch(contactSchema
        .omit({ allowDuplicate: true })
        .partial()
        .extend({ expectedUpdatedAt: z.string().datetime(), requestId: z.string().uuid().optional() })),
      body,
    );
    const write = () => this.crm.patchProfile(r.user.tenantId, id, patch);
    return requestId
      ? this.crm.writeOnce(r.user.tenantId, r.user.userId, r.user.role, 'contacts', requestId, patch, write, id)
      : write();
  }
  @Get('contacts/export') export(@Req() r: AuthedRequest, @Query() query: unknown) {
    return this.crm.list(r.user.tenantId, parse(filtersSchema, query), 1, 10000);
  }
  @Get('contacts/duplicates') duplicates(@Req() r: AuthedRequest) {
    return this.crm.db.withTenant(
      r.user.tenantId,
      async (c) =>
        (
          await c.query(
            `SELECT kind,value,array_agg(id ORDER BY created_at,id) AS ids,count(*)::int AS count,
 (array_agg(jsonb_build_object('id',id,'name',name,'email',email) ORDER BY created_at,id))[1:100] AS members FROM (
 SELECT id,created_at,name,email,'email' AS kind,lower(trim(email)) AS value FROM contacts WHERE email IS NOT NULL AND merged_into_id IS NULL
 UNION ALL SELECT id,created_at,name,email,'phone',normalize_contact_phone(phone) FROM contacts WHERE phone IS NOT NULL AND merged_into_id IS NULL
 ) candidates WHERE value IS NOT NULL AND value<>'' GROUP BY kind,value HAVING count(*)>1 ORDER BY count(*) DESC LIMIT 100`,
          )
        ).rows,
    );
  }
  @Post('contacts/import')
  @Roles('owner', 'admin')
  import(@Req() r: AuthedRequest, @Body() body: unknown) {
    const input = parse(z.object({ contacts: z.array(contactSchema).min(1).max(500) }), body);
    return this.crm.db.withTenant(r.user.tenantId, async () => {
      const ids = [];
      for (const row of input.contacts) ids.push((await this.crm.save(r.user.tenantId, row)).id);
      return { imported: ids.length, ids };
    });
  }
  @Post('contacts') create(@Req() r: AuthedRequest, @Body() body: unknown) {
    const { requestId, ...input } = parse(contactSchema.extend({ requestId: z.string().uuid().optional() }), body);
    if (r.user.role === 'agent') {
      if (input.ownerId && input.ownerId !== r.user.userId)
        throw new ForbiddenException('Only managers may assign another employee');
      input.ownerId = r.user.userId;
    }
    const create = () => this.crm.save(r.user.tenantId, input);
    return requestId
      ? this.crm.writeOnce(r.user.tenantId, r.user.userId, r.user.role, 'contacts', requestId, input, create)
      : create();
  }
  @Post('contacts/bulk') @Roles('owner', 'admin') bulkContacts(
    @Req() r: AuthedRequest,
    @Body() body: unknown,
  ) {
    const b = parse(
      z
        .object({
          ids: z
            .array(z.string().uuid())
            .min(1)
            .max(100)
            .refine((ids) => new Set(ids).size === ids.length),
          expectedVersions: z.record(z.string().uuid(), z.string().datetime()).optional(),
          lifecycle: z.enum(['lead', 'qualified', 'customer', 'inactive']).optional(),
          addTags: z.array(z.string().trim().min(1).max(50)).max(20).default([]),
          ownerId: z.string().uuid().nullable().optional(),
          attributes: contactSchema.shape.attributes.optional(),
        })
        .refine(
          (input) =>
            input.lifecycle !== undefined ||
            input.ownerId !== undefined ||
            input.addTags.length > 0 ||
            (input.attributes !== undefined && Object.keys(input.attributes).length > 0),
          'Select a change',
        ),
      body,
    );
    return this.crm.db.withTenant(r.user.tenantId, async (c) => {
      await c.query('SELECT id FROM tenants FOR NO KEY UPDATE');
      const contacts = await c.query(
        'SELECT id,attributes,updated_at FROM contacts WHERE merged_into_id IS NULL AND id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',
        [b.ids],
      );
      if (contacts.rowCount !== b.ids.length)
        throw new NotFoundException('One or more contacts not found');
      if (b.expectedVersions && contacts.rows.some((contact) =>
        new Date(contact.updated_at).getTime() !== Date.parse(b.expectedVersions![contact.id] ?? ''),
      )) throw new ConflictException('Selected customers changed. Refresh and select them again.');
      if (
        b.ownerId &&
        !(await c.query('SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.user_id=$1 AND u.disabled_at IS NULL FOR SHARE OF m,u', [b.ownerId])).rowCount
      )
        throw new BadRequestException('Owner must be an active workspace member');
      if (
        (
          await c.query(
            `SELECT 1 FROM contacts WHERE id=ANY($1::uuid[])
        AND (SELECT count(DISTINCT tag) FROM unnest(tags || $2::text[]) AS tag)>30 LIMIT 1`,
            [b.ids, b.addTags],
          )
        ).rowCount
      )
        throw new BadRequestException('A contact may have at most 30 tags');
      if (b.attributes)
        for (const contact of contacts.rows)
          await this.crm.validateAttributes(r.user.tenantId, {
            ...contact.attributes,
            ...b.attributes,
          });
      await c.query(
        `UPDATE contacts SET lifecycle=COALESCE($2,lifecycle),
        tags=ARRAY(SELECT DISTINCT tag FROM unnest(tags || $3::text[]) AS tag ORDER BY tag),
        owner_id=CASE WHEN $4 THEN $5::uuid ELSE owner_id END,attributes=attributes || $6::jsonb,updated_at=now()
        WHERE id=ANY($1::uuid[])`,
        [
          b.ids,
          b.lifecycle ?? null,
          b.addTags,
          b.ownerId !== undefined,
          b.ownerId ?? null,
          JSON.stringify(b.attributes ?? {}),
        ],
      );
      return { updated: contacts.rowCount };
    });
  }
  @Get('contacts/:id') get(@Req() r: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.crm.get(r.user.tenantId, id);
  }
  @Patch('contacts/:id') update(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const input = parse(contactSchema, body);
    return this.crm.db.withTenant(r.user.tenantId, async (c) => {
      await c.query('SELECT id FROM tenants FOR NO KEY UPDATE');
      const current = (await c.query('SELECT owner_id FROM contacts WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!current) throw new NotFoundException('Contact not found');
      if (r.user.role === 'agent' && input.ownerId !== undefined && input.ownerId !== current.owner_id)
        throw new ForbiddenException('Only managers may reassign a contact');
      if (input.ownerId === undefined) input.ownerId = current.owner_id;
      return this.crm.save(r.user.tenantId, input, id);
    });
  }
  @Patch('contacts/:id/archive') @Roles('owner', 'admin') archive(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const b = parse(z.object({ archived: z.boolean() }), body);
    return this.crm.db.withTenant(r.user.tenantId, async (c) => {
      const row = (
        await c.query(
          'UPDATE contacts SET archived_at=CASE WHEN $2 THEN now() ELSE NULL END,updated_at=now() WHERE id=$1 AND merged_into_id IS NULL RETURNING *',
          [id, b.archived],
        )
      ).rows[0];
      if (!row) throw new NotFoundException('Contact not found or merged');
      return row;
    });
  }
  @Delete('contacts/:id') @Roles('owner')
  async deleteContact(@Req() r: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    try {
      return await this.crm.db.withTenant(r.user.tenantId, async (c) => {
        await c.query('SELECT id FROM tenants FOR NO KEY UPDATE');
        const contact = (await c.query(
          'SELECT archived_at,merged_into_id FROM contacts WHERE id=$1 FOR UPDATE',
          [id],
        )).rows[0];
        if (!contact) throw new NotFoundException('Contact not found');
        if (!contact.archived_at)
          throw new ConflictException('Archive this customer before deleting.');
        const linked = (await c.query(
          `SELECT EXISTS (SELECT 1 FROM conversations WHERE contact_id=$1)
             OR EXISTS (SELECT 1 FROM crm_deals WHERE contact_id=$1)
             OR EXISTS (SELECT 1 FROM crm_tasks WHERE contact_id=$1)
             OR EXISTS (SELECT 1 FROM crm_notes WHERE contact_id=$1)
             OR EXISTS (SELECT 1 FROM flow_sessions WHERE contact_id=$1)
             OR EXISTS (SELECT 1 FROM appointments WHERE contact_id=$1)
             OR EXISTS (SELECT 1 FROM commerce_orders WHERE contact_id=$1)
             OR EXISTS (SELECT 1 FROM campaign_recipients WHERE contact_id=$1 OR canonical_contact_id=$1)
             OR EXISTS (SELECT 1 FROM sequence_enrollments WHERE contact_id=$1)
             OR EXISTS (SELECT 1 FROM contact_consents WHERE contact_id=$1)
             OR EXISTS (SELECT 1 FROM consent_history WHERE contact_id=$1)
             OR EXISTS (SELECT 1 FROM contacts WHERE merged_into_id=$1) AS present`,
          [id],
        )).rows[0].present;
        if (contact.merged_into_id || linked)
          throw new ConflictException('This customer has linked history. Keep the customer archived.');
        await c.query(
          "DELETE FROM crm_notifications WHERE contact_id=$1 AND resource_type='contact' AND resource_id=$1",
          [id],
        );
        await c.query('DELETE FROM contacts WHERE id=$1', [id]);
        return { id, deleted: true };
      });
    } catch (error) {
      if ((error as { code?: string }).code === '23503')
        throw new ConflictException('This customer has linked history. Keep the customer archived.');
      throw error;
    }
  }
  @Get('contacts/:id/merge-preview') @Roles('owner', 'admin') previewMerge(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: unknown,
  ) {
    const b = parse(z.object({ sourceId: z.string().uuid() }), query);
    if (id === b.sourceId) throw new BadRequestException('Choose two different profiles');
    return this.crm.db.withTenant(r.user.tenantId, async (c) => {
      const target = await this.crm.get(r.user.tenantId, id),
        source = await this.crm.get(r.user.tenantId, b.sourceId);
      const identities = (
        await c.query(
          'SELECT a.channel_id,ch.name AS channel_name,a.external_id AS target_identity,b.external_id AS source_identity FROM contact_channels a JOIN contact_channels b ON a.channel_id=b.channel_id JOIN channels ch ON ch.id=a.channel_id WHERE a.contact_id=$1 AND b.contact_id=$2 AND a.external_id<>b.external_id',
          [id, b.sourceId],
        )
      ).rows;
      const overlaps = (
        await c.query(
          "SELECT a.channel_id,a.id AS target_conversation,b.id AS source_conversation FROM conversations a JOIN conversations b ON a.channel_id=b.channel_id WHERE a.contact_id=$1 AND b.contact_id=$2 AND a.status<>'closed' AND b.status<>'closed'",
          [id, b.sourceId],
        )
      ).rows;
      const counts: Record<string, number> = {};
      for (const table of [
        'conversations',
        'crm_deals',
        'crm_tasks',
        'crm_notes',
        'flow_sessions',
        'campaign_recipients',
      ])
        counts[table] = (
          await c.query(`SELECT count(*)::int AS n FROM ${table} WHERE contact_id=$1`, [b.sourceId])
        ).rows[0].n;
      const consents = (
        await c.query(
          "SELECT s.channel_id,ch.name,s.status AS source_status,t.status AS target_status,CASE WHEN s.status='opted_out' OR t.status='opted_out' THEN 'opted_out' ELSE s.status END AS result FROM contact_consents s JOIN channels ch ON ch.id=s.channel_id LEFT JOIN contact_consents t ON t.channel_id=s.channel_id AND t.contact_id=$1 WHERE s.contact_id=$2",
          [id, b.sourceId],
        )
      ).rows;
      const profile = (row: typeof target) => ({
        id: row.id,
        name: row.name,
        email: row.email,
        phone: row.phone,
        lifecycle: row.lifecycle,
        tags: row.tags,
        attributes: row.attributes,
        owner_id: row.owner_id,
      });
      return {
        target: profile(target),
        source: profile(source),
        counts,
        consents,
        identities,
        overlaps,
        canMerge:
          !target.archived_at &&
          !target.merged_into_id &&
          !source.merged_into_id &&
          !identities.length &&
          !overlaps.length &&
          new Set([...target.tags, ...source.tags]).size <= 30,
      };
    });
  }
  @Post('contacts/:id/merge') @Roles('owner', 'admin') merge(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const b = parse(
      z.object({ sourceId: z.string().uuid(), evidence: z.string().trim().min(10).max(1000) }),
      body,
    );
    if (id === b.sourceId) throw new BadRequestException('Cannot merge a contact into itself');
    return this.crm.db.withTenant(r.user.tenantId, async (c) => {
      // Inbound takes channel locks first; campaign workers lock recipients before budget rows.
      await c.query('SELECT id FROM channels WHERE deleted_at IS NULL ORDER BY id FOR UPDATE');
      await c.query(
        'SELECT id FROM campaign_recipients WHERE canonical_contact_id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',
        [[id, b.sourceId]],
      );
      await c.query('SELECT id FROM tenants FOR NO KEY UPDATE');
      const rows = (
        await c.query('SELECT * FROM contacts WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE', [
          [id, b.sourceId],
        ])
      ).rows;
      const target = rows.find((row) => row.id === id),
        source = rows.find((row) => row.id === b.sourceId);
      if (!target || !source) throw new NotFoundException('Contact not found');
      if (target.merged_into_id || source.merged_into_id || target.archived_at)
        throw new BadRequestException('Choose an active canonical target and an unmerged source');
      if (
        (
          await c.query(
            'SELECT 1 FROM contact_channels a JOIN contact_channels b ON a.channel_id=b.channel_id WHERE a.contact_id=$1 AND b.contact_id=$2 AND a.external_id<>b.external_id LIMIT 1',
            [id, b.sourceId],
          )
        ).rowCount
      )
        throw new BadRequestException(
          'Distinct identities on the same channel require identity review before merging',
        );
      if (
        (
          await c.query(
            "SELECT 1 FROM conversations a JOIN conversations b ON a.channel_id=b.channel_id WHERE a.contact_id=$1 AND b.contact_id=$2 AND a.status<>'closed' AND b.status<>'closed' LIMIT 1",
            [id, b.sourceId],
          )
        ).rowCount
      )
        throw new BadRequestException(
          'Close one overlapping channel conversation in Inbox before merging',
        );
      const tags = [...new Set([...target.tags, ...source.tags])];
      if (tags.length > 30)
        throw new BadRequestException('Resolve tags to at most 30 before merging');
      await c.query(
        'UPDATE contacts SET name=COALESCE(name,$2),email=COALESCE(email,$3),phone=COALESCE(phone,$4),attributes=$5::jsonb || attributes,tags=$6,updated_at=now() WHERE id=$1',
        [id, source.name, source.email, source.phone, JSON.stringify(source.attributes), tags],
      );
      for (const table of [
        'conversations',
        'contact_channels',
        'crm_deals',
        'crm_tasks',
        'crm_notes',
        'flow_sessions',
      ])
        await c.query(`UPDATE ${table} SET contact_id=$1 WHERE contact_id=$2`, [id, b.sourceId]);
      // Opt-out always wins a conflict; retain both original evidence records/history.
      await c.query(
        `INSERT INTO contact_consents(tenant_id,contact_id,channel_id,status,evidence)
        SELECT tenant_id,$1,channel_id,status,'Merge: '||evidence FROM contact_consents WHERE contact_id=$2
        ON CONFLICT(tenant_id,contact_id,channel_id) DO UPDATE SET
        status=CASE WHEN contact_consents.status='opted_out' OR EXCLUDED.status='opted_out' THEN 'opted_out' ELSE 'opted_in' END,
        evidence='Contact merge; original evidence retained in consent history',updated_at=now()`,
        [id, b.sourceId],
      );
      await c.query(
        'UPDATE campaign_recipients SET canonical_contact_id=$1 WHERE canonical_contact_id=$2',
        [id, b.sourceId],
      );
      await c.query(
        'UPDATE contacts SET merged_into_id=$1,archived_at=COALESCE(archived_at,now()),updated_at=now() WHERE id=$2 OR merged_into_id=$2',
        [id, b.sourceId],
      );
      await c.query(
        "INSERT INTO audit_logs(tenant_id,actor_id,action,resource_type,resource_id,details) VALUES($1,$2,'merge','contacts',$3,$4)",
        [
          r.user.tenantId,
          r.user.userId,
          id,
          JSON.stringify({ sourceId: b.sourceId, evidence: b.evidence }),
        ],
      );
      return { merged: true, targetId: id, sourceId: b.sourceId };
    });
  }
  @Get('contacts/:id/timeline') timeline(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.crm.timeline(r.user.tenantId, id);
  }
  @Post('contacts/:id/notes') note(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const b = parse(z.object({ text: z.string().trim().min(1).max(4000) }), body);
    return this.crm.db.withTenant(r.user.tenantId, async (c) => {
      const { rows: [note] } = await c.query(
        `INSERT INTO crm_notes(tenant_id,contact_id,body,created_by)
         SELECT tenant_id,id,$2,$3 FROM contacts WHERE id=$1
         RETURNING *`,
        [id, b.text, r.user.userId],
      );
      if (!note) throw new NotFoundException('Contact not found');
      return note;
    });
  }
  @Put('contacts/:id/consent') @Roles('owner', 'admin') consent(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const b = parse(
      z.object({
        channelId: z.string().uuid(),
        status: z.enum(['opted_in', 'opted_out']),
        evidence: z.string().trim().min(5).max(1000),
      }),
      body,
    );
    return this.crm.db.withTenant(r.user.tenantId, async (c) => {
      await this.crm.get(r.user.tenantId, id);
      if (!(await c.query('SELECT 1 FROM channels WHERE id=$1 AND deleted_at IS NULL', [b.channelId])).rowCount)
        throw new NotFoundException('Channel not found');
      return (
        await c.query(
          'INSERT INTO contact_consents(tenant_id,contact_id,channel_id,status,evidence) VALUES($1,$2,$3,$4,$5) ON CONFLICT(tenant_id,contact_id,channel_id) DO UPDATE SET status=$4,evidence=$5,updated_at=now() RETURNING *',
          [r.user.tenantId, id, b.channelId, b.status, b.evidence],
        )
      ).rows[0];
    });
  }
  @Patch('contacts/:id/overview') @Roles('owner', 'admin') overview(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    return this.crm.updateOverview(r.user.tenantId, id, parse(overviewSchema, body));
  }
  @Get('fields') fields(@Req() r: AuthedRequest) {
    return this.crm.db.withTenant(
      r.user.tenantId,
      async (c) => (await c.query('SELECT * FROM crm_fields ORDER BY label')).rows,
    );
  }
  @Post('fields') @Roles('owner', 'admin') field(@Req() r: AuthedRequest, @Body() body: unknown) {
    const b = parse(
      z.object({
        key: z.string().regex(/^[a-z][a-z0-9_]{0,40}$/),
        label: z.string().min(1).max(100),
        type: z.enum(['text', 'number', 'date', 'boolean']),
      }),
      body,
    );
    return this.crm.db.withTenant(
      r.user.tenantId,
      async (c) =>
        (
          await c.query(
            'INSERT INTO crm_fields(tenant_id,key,label,type) VALUES($1,$2,$3,$4) RETURNING *',
            [r.user.tenantId, b.key, b.label, b.type],
          )
        ).rows[0],
    );
  }
  @Get('segments') segments(@Req() r: AuthedRequest) {
    return this.crm.db.withTenant(
      r.user.tenantId,
      async (c) =>
        (await c.query('SELECT * FROM crm_segments ORDER BY created_at DESC LIMIT 100')).rows,
    );
  }
  @Post('segments') @Roles('owner', 'admin') segment(
    @Req() r: AuthedRequest,
    @Body() body: unknown,
  ) {
    const b = parse(z.object({ name: z.string().min(1).max(100), filters: filtersSchema }), body);
    return this.crm.db.withTenant(
      r.user.tenantId,
      async (c) =>
        (
          await c.query(
            'INSERT INTO crm_segments(tenant_id,name,filters) VALUES($1,$2,$3) RETURNING *',
            [r.user.tenantId, b.name, JSON.stringify(b.filters)],
          )
        ).rows[0],
    );
  }
  @Delete('segments/:id') @Roles('owner', 'admin') deleteSegment(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.crm.db.withTenant(r.user.tenantId, async (c) => {
      if (!(await c.query('DELETE FROM crm_segments WHERE id=$1', [id])).rowCount)
        throw new NotFoundException();
      return { removed: true };
    });
  }
  @Get('pipelines') pipelines(@Req() r: AuthedRequest) {
    return this.crm.db.withTenant(
      r.user.tenantId,
      async (c) => (await c.query('SELECT * FROM crm_pipelines ORDER BY name')).rows,
    );
  }
  @Post('pipelines') @Roles('owner', 'admin') pipeline(
    @Req() r: AuthedRequest,
    @Body() body: unknown,
  ) {
    const b = parse(
      z.object({
        name: z.string().min(1).max(100),
        stages: z
          .array(z.string().trim().min(1).max(60))
          .min(2)
          .max(20)
          .refine((x) => new Set(x).size === x.length),
      }),
      body,
    );
    return this.crm.db.withTenant(
      r.user.tenantId,
      async (c) =>
        (
          await c.query(
            'INSERT INTO crm_pipelines(tenant_id,name,stages) VALUES($1,$2,$3) RETURNING *',
            [r.user.tenantId, b.name, JSON.stringify(b.stages)],
          )
        ).rows[0],
    );
  }
  @Patch('pipelines/:id') @Roles('owner', 'admin') updatePipeline(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const b = parse(
      z.object({
        name: z.string().trim().min(1).max(100),
        stages: z
          .array(z.string().trim().min(1).max(60))
          .min(2)
          .max(20)
          .refine((stages) => new Set(stages).size === stages.length),
        replacements: z.record(z.string().max(60), z.string().max(60)).default({}),
      }),
      body,
    );
    return this.crm.db.withTenant(r.user.tenantId, async (c) => {
      const pipeline = (await c.query('SELECT * FROM crm_pipelines WHERE id=$1 FOR UPDATE', [id]))
        .rows[0];
      if (!pipeline) throw new NotFoundException('Pipeline not found');
      const removed = (pipeline.stages as string[]).filter((stage) => !b.stages.includes(stage));
      for (const stage of removed) {
        const target = b.replacements[stage];
        const used = (
          await c.query('SELECT 1 FROM crm_deals WHERE pipeline_id=$1 AND stage=$2 LIMIT 1', [
            id,
            stage,
          ])
        ).rowCount;
        if (used && (!target || !b.stages.includes(target)))
          throw new BadRequestException(
            'Choose a replacement for every removed stage containing deals',
          );
        if (target && !b.stages.includes(target))
          throw new BadRequestException('Invalid replacement stage');
        if (target)
          await c.query(
            'UPDATE crm_deals SET stage=$3,updated_at=now() WHERE pipeline_id=$1 AND stage=$2',
            [id, stage, target],
          );
      }
      return (
        await c.query('UPDATE crm_pipelines SET name=$2,stages=$3 WHERE id=$1 RETURNING *', [
          id,
          b.name,
          JSON.stringify(b.stages),
        ])
      ).rows[0];
    });
  }
  @Patch('pipelines/:id/owner') @Roles('owner', 'admin') reassignPipeline(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const b = parse(
      z
        .object({
          ownerId: z.string().uuid().nullable(),
          revision: z.number().int().positive(),
          transferOpenDeals: z.boolean().default(false),
        })
        .strict(),
      body,
    );
    return this.crm.db.withTenant(r.user.tenantId, async (c) => {
      const pipeline = (await c.query('SELECT * FROM crm_pipelines WHERE id=$1 FOR UPDATE', [id]))
        .rows[0];
      if (!pipeline) throw new NotFoundException('Pipeline not found');
      if (pipeline.ownership_revision !== b.revision)
        throw new BadRequestException('Pipeline ownership changed; reload before reassigning');
      if (
        b.ownerId &&
        !(await c.query('SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.user_id=$1 AND u.disabled_at IS NULL FOR SHARE OF m,u', [b.ownerId]))
          .rowCount
      )
        throw new BadRequestException('Owner must be an active workspace member');
      let transferred = 0;
      if (b.transferOpenDeals && b.ownerId !== pipeline.owner_id)
        transferred =
          (
            await c.query(
              "UPDATE crm_deals SET owner_id=$2,updated_at=now() WHERE pipeline_id=$1 AND status='open' AND owner_id IS NOT DISTINCT FROM $3::uuid",
              [id, b.ownerId, pipeline.owner_id],
            )
          ).rowCount ?? 0;
      const row = (
        await c.query(
          'UPDATE crm_pipelines SET owner_id=$2,ownership_revision=ownership_revision+1 WHERE id=$1 RETURNING *',
          [id, b.ownerId],
        )
      ).rows[0];
      return { ...row, transferred };
    });
  }
  @Delete('pipelines/:id') @Roles('owner', 'admin') deletePipeline(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.crm.db.withTenant(r.user.tenantId, async (c) => {
      if (!(await c.query('SELECT 1 FROM crm_pipelines WHERE id=$1 FOR UPDATE', [id])).rowCount)
        throw new NotFoundException('Pipeline not found');
      if ((await c.query('SELECT 1 FROM crm_deals WHERE pipeline_id=$1 LIMIT 1', [id])).rowCount)
        throw new BadRequestException(
          'Move or retain existing deals before removing this pipeline',
        );
      await c.query('DELETE FROM crm_pipelines WHERE id=$1', [id]);
      return { removed: true };
    });
  }
  private async workList(
    r: AuthedRequest,
    query: unknown,
    kind: 'deals' | 'tasks',
    exporting = false,
  ) {
    const q = parse(
      pagination.extend({
        q: z.string().max(100).optional(),
        status: z.string().max(20).optional(),
        ownerId: z.string().uuid().optional(),
        pipelineId: z.string().uuid().optional(),
        currency: z.string().regex(/^[A-Z]{3}$/).optional(),
        stageSummary: z.enum(['true']).optional(),
        contactId: z.string().uuid().optional(),
        id: z.string().uuid().optional(),
        dueFrom: z.string().datetime().optional(),
        dueTo: z.string().datetime().optional(),
        period: z.enum(['today', 'overdue', 'upcoming']).optional(),
        updatedFrom: z.string().datetime().optional(),
        updatedTo: z.string().datetime().optional(),
      }),
      query,
    );
    const statuses = kind === 'deals' ? ['open', 'won', 'lost'] : ['open', 'done'];
    if (q.status && !statuses.includes(q.status)) throw new BadRequestException('Invalid status');
    return this.crm.db.withTenant(r.user.tenantId, async (c) => {
      const params: unknown[] = [
        q.q ? '%' + q.q.replace(/[\\%_]/g, '\\$&') + '%' : null,
        q.status || null,
        r.user.role === 'agent' ? r.user.userId : (q.ownerId ?? null),
      ];
      let where = `($1::text IS NULL OR w.title ILIKE $1 OR ct.name ILIKE $1 OR ct.email ILIKE $1) AND ($2::text IS NULL OR w.status=$2) AND ($3::uuid IS NULL OR w.${kind === 'deals' ? 'owner_id' : 'assigned_to'}=$3)`;
      if (kind === 'deals') {
        params.push(q.pipelineId ?? null);
        where += ' AND ($4::uuid IS NULL OR w.pipeline_id=$4)';
        if (q.currency) {
          params.push(q.currency);
          where += ` AND w.currency=$${params.length}`;
        }
      } else {
        params.push(q.dueFrom ?? null, q.dueTo ?? null);
        where +=
          ' AND ($4::timestamptz IS NULL OR w.due_at >= $4) AND ($5::timestamptz IS NULL OR w.due_at < $5)';
      }
      params.push(q.contactId ?? null);
      where += ` AND ($${params.length}::uuid IS NULL OR w.contact_id=$${params.length})`;
      if (q.id) {
        params.push(q.id);
        where += ` AND w.id=$${params.length}::uuid`;
      }
      if (kind === 'tasks' && q.period) {
        const settings = (await c.query('SELECT settings FROM tenants')).rows[0]?.settings || {};
        let zone = typeof settings.timezone === 'string' ? settings.timezone : 'UTC';
        try {
          new Intl.DateTimeFormat('en', { timeZone: zone });
        } catch {
          zone = 'UTC';
        }
        params.push(zone);
        const bind = '$' + params.length;
        if (q.period === 'overdue') where += ' AND w.due_at<now()';
        if (q.period === 'today')
          where += ` AND w.due_at>=((now() AT TIME ZONE ${bind})::date::timestamp AT TIME ZONE ${bind}) AND w.due_at<(((now() AT TIME ZONE ${bind})::date+1)::timestamp AT TIME ZONE ${bind})`;
        if (q.period === 'upcoming')
          where += ` AND w.due_at>=(((now() AT TIME ZONE ${bind})::date+1)::timestamp AT TIME ZONE ${bind})`;
        // Keep the bound zone typed for the overdue branch as well.
        where += ` AND ${bind}::text IS NOT NULL`;
      }
      if (q.updatedFrom) {
        params.push(q.updatedFrom);
        where += ` AND w.updated_at >= $${params.length}::timestamptz`;
      }
      if (q.updatedTo) {
        params.push(q.updatedTo);
        where += ` AND w.updated_at < $${params.length}::timestamptz`;
      }
      const from = `FROM crm_${kind} w JOIN contacts ct ON ct.id=w.contact_id ${kind === 'deals' ? 'JOIN crm_pipelines p ON p.id=w.pipeline_id' : ''} WHERE ${where}`;
      const total = (await c.query(`SELECT count(*)::int AS n ${from}`, params)).rows[0].n;
      if (exporting && total > 10000)
        throw new BadRequestException('Narrow this export to at most 10,000 records');
      const limit = exporting ? 10000 : q.limit,
        offset = exporting ? 0 : (q.page - 1) * q.limit;
      const items = (
        await c.query(
          `SELECT w.*,ct.name AS contact_name ${kind === 'deals' ? ',p.name AS pipeline_name,p.stages AS pipeline_stages' : ''} ${from} ORDER BY ${kind === 'deals' ? 'w.updated_at DESC' : 'w.due_at'},w.id LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          [...params, limit, offset],
        )
      ).rows;
      const stageSummary = kind === 'deals' && !exporting && q.stageSummary
        ? (await c.query(
            `SELECT w.stage,w.currency,count(*)::int AS count,sum(w.value_cents)::text AS value_cents ${from}
             GROUP BY w.stage,w.currency ORDER BY w.stage,w.currency`,
            params,
          )).rows
        : undefined;
      return { items, total, page: exporting ? 1 : q.page, limit, stageSummary };
    });
  }
  @Get('deals') deals(@Req() r: AuthedRequest, @Query() query: unknown) {
    return this.workList(r, query, 'deals');
  }
  @Get('deals/export') exportDeals(@Req() r: AuthedRequest, @Query() query: unknown) {
    return this.workList(r, query, 'deals', true);
  }
  @Get('tasks/export') exportTasks(@Req() r: AuthedRequest, @Query() query: unknown) {
    return this.workList(r, query, 'tasks', true);
  }
  @Post('deals') deal(@Req() r: AuthedRequest, @Body() body: unknown) {
    const { requestId, ...b } = parse(
      z.object({
        requestId: z.string().uuid().optional(),
        contactId: z.string().uuid(),
        pipelineId: z.string().uuid(),
        ownerId: z.string().uuid().nullable().optional(),
        expectedClose: crmDate.nullable().optional(),
        title: z.string().min(1).max(200),
        stage: z.string().min(1).max(60),
        valueCents: z.number().int().min(0).max(100000000000),
        currency: z
          .string()
          .regex(/^[A-Z]{3}$/)
          .default('USD'),
      }),
      body,
    );
    if (r.user.role === 'agent') {
      if (b.ownerId && b.ownerId !== r.user.userId)
        throw new ForbiddenException('Agents may assign only their own work');
      b.ownerId = r.user.userId;
    }
    const create = () => this.crm.db.withTenant(r.user.tenantId, async (c) => {
      await this.crm.get(r.user.tenantId, b.contactId);
      const pipeline = (
        await c.query('SELECT stages FROM crm_pipelines WHERE id=$1 FOR SHARE', [b.pipelineId])
      ).rows[0];
      if (!pipeline?.stages.includes(b.stage))
        throw new BadRequestException('Invalid pipeline or stage');
      if (
        b.ownerId &&
        !(await c.query('SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.user_id=$1 AND u.disabled_at IS NULL FOR SHARE OF m,u', [b.ownerId])).rowCount
      )
        throw new BadRequestException('Owner must be an active workspace member');
      return (
        await c.query(
          'INSERT INTO crm_deals(tenant_id,contact_id,pipeline_id,title,stage,value_cents,currency,owner_id,expected_close) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *',
          [
            r.user.tenantId,
            b.contactId,
            b.pipelineId,
            b.title,
            b.stage,
            b.valueCents,
            b.currency,
            b.ownerId ?? null,
            b.expectedClose ?? null,
          ],
        )
      ).rows[0];
    });
    return requestId
      ? this.crm.writeOnce(r.user.tenantId, r.user.userId, r.user.role, 'deals', requestId, b, create)
      : create();
  }
  @Patch('deals/:id') updateDeal(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const { requestId, ...b } = parse(
      z
        .object({
          stage: z.string().min(1).max(60).optional(),
          status: z.enum(['open', 'won', 'lost']).optional(),
          title: z.string().trim().min(1).max(200).optional(),
          valueCents: z.number().int().min(0).max(100000000000).optional(),
          currency: z
            .string()
            .regex(/^[A-Z]{3}$/)
            .optional(),
          ownerId: z.string().uuid().nullable().optional(),
          expectedClose: crmDate.nullable().optional(),
          lossReason: z.string().trim().max(500).nullable().optional(),
          requestId: z.string().uuid().optional(),
          expectedUpdatedAt: z.string().datetime().optional(),
        })
        .refine((b) => Object.keys(b).some((key) => key !== 'expectedUpdatedAt' && key !== 'requestId')),
      body,
    );
    const write = () => this.crm.db.withTenant(r.user.tenantId, async (c) => {
      if (r.user.role === 'agent') {
        const current = (
          await c.query('SELECT owner_id FROM crm_deals WHERE id=$1 FOR UPDATE', [id])
        ).rows[0];
        if (!current) throw new NotFoundException();
        if (
          current.owner_id !== r.user.userId ||
          (b.ownerId !== undefined && b.ownerId !== r.user.userId)
        )
          throw new ForbiddenException(
            'Only managers may reassign work or edit another employee work',
          );
      }

      const pipeline = (
        await c.query(
          'SELECT p.stages FROM crm_deals d JOIN crm_pipelines p ON p.id=d.pipeline_id WHERE d.id=$1 FOR SHARE OF p',
          [id],
        )
      ).rows[0];
      if (!pipeline) throw new NotFoundException();
      if (b.stage && !pipeline.stages.includes(b.stage))
        throw new BadRequestException('Invalid stage');
      if (
        b.ownerId &&
        !(await c.query('SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.user_id=$1 AND u.disabled_at IS NULL FOR SHARE OF m,u', [b.ownerId])).rowCount
      )
        throw new BadRequestException('Owner must be an active workspace member');
      const row = (
        await c.query(
          `UPDATE crm_deals SET stage=COALESCE($2,stage),status=COALESCE($3,status),title=COALESCE($4,title),value_cents=COALESCE($5,value_cents),currency=COALESCE($6,currency),owner_id=CASE WHEN $7 THEN $8::uuid ELSE owner_id END,expected_close=CASE WHEN $10 THEN $11::date ELSE expected_close END,loss_reason=CASE WHEN $12 THEN $13::text ELSE loss_reason END,updated_at=now() WHERE id=$1 AND ($9::timestamptz IS NULL OR date_trunc('milliseconds',updated_at)=$9) RETURNING *`,
          [
            id,
            b.stage ?? null,
            b.status ?? null,
            b.title ?? null,
            b.valueCents ?? null,
            b.currency ?? null,
            b.ownerId !== undefined,
            b.ownerId ?? null,
            b.expectedUpdatedAt ?? null,
            b.expectedClose !== undefined,
            b.expectedClose ?? null,
            b.lossReason !== undefined,
            b.lossReason ?? null,
          ],
        )
      ).rows[0];
      if (!row) throw new BadRequestException('Deal changed; refresh before saving');
      return row;
    });
    return requestId
      ? this.crm.writeOnce(r.user.tenantId, r.user.userId, r.user.role, 'deals', requestId, b, write, id)
      : write();
  }
  @Get('tasks') tasks(@Req() r: AuthedRequest, @Query() query: unknown) {
    return this.workList(r, query, 'tasks');
  }
  @Post('tasks') task(@Req() r: AuthedRequest, @Body() body: unknown) {
    const { requestId, ...b } = parse(
      z.object({
        requestId: z.string().uuid().optional(),
        contactId: z.string().uuid(),
        dealId: z.string().uuid().nullable().optional(),
        title: z.string().min(1).max(200),
        dueAt: z.string().datetime(),
        priority: z.enum(['low', 'normal', 'high']).default('normal'),
        assignedTo: z.string().uuid().nullable().optional(),
      }),
      body,
    );
    if (r.user.role === 'agent') {
      if (b.assignedTo && b.assignedTo !== r.user.userId)
        throw new ForbiddenException('Agents may assign only their own work');
      b.assignedTo = r.user.userId;
    }
    const create = () => this.crm.db.withTenant(r.user.tenantId, async (c) => {
      await this.crm.get(r.user.tenantId, b.contactId);
      if (
        b.assignedTo &&
        !(await c.query('SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.user_id=$1 AND u.disabled_at IS NULL FOR SHARE OF m,u', [b.assignedTo])).rowCount
      )
        throw new BadRequestException('Assignee must be an active workspace member');
      if (
        b.dealId &&
        !(
          await c.query('SELECT 1 FROM crm_deals WHERE id=$1 AND contact_id=$2', [
            b.dealId,
            b.contactId,
          ])
        ).rowCount
      )
        throw new BadRequestException('Deal must belong to this customer');
      return (
        await c.query(
          'INSERT INTO crm_tasks(tenant_id,contact_id,title,due_at,assigned_to,priority,deal_id) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',
          [
            r.user.tenantId,
            b.contactId,
            b.title,
            b.dueAt,
            b.assignedTo ?? null,
            b.priority,
            b.dealId ?? null,
          ],
        )
      ).rows[0];
    });
    return requestId
      ? this.crm.writeOnce(r.user.tenantId, r.user.userId, r.user.role, 'tasks', requestId, b, create)
      : create();
  }
  @Patch('tasks/:id') updateTask(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const { requestId, ...b } = parse(
      z
        .object({
          status: z.enum(['open', 'done']).optional(),
          title: z.string().trim().min(1).max(200).optional(),
          dueAt: z.string().datetime().optional(),
          priority: z.enum(['low', 'normal', 'high']).optional(),
          assignedTo: z.string().uuid().nullable().optional(),
          dealId: z.string().uuid().nullable().optional(),
          requestId: z.string().uuid().optional(),
          expectedUpdatedAt: z.string().datetime().optional(),
        })
        .refine((b) => Object.keys(b).some((key) => key !== 'expectedUpdatedAt' && key !== 'requestId')),
      body,
    );
    const write = () => this.crm.db.withTenant(r.user.tenantId, async (c) => {
      const { rows: [linked] } = await c.query(
        `SELECT workflow_order_id,workflow_conversation_id,workflow_contact_id,order_workflow,
                ($2::timestamptz IS NULL OR date_trunc('milliseconds',updated_at)=$2) AS current
         FROM crm_tasks WHERE id=$1 AND order_workflow IS NOT NULL`,
        [id, b.expectedUpdatedAt ?? null],
      );
      if (linked && b.assignedTo !== undefined)
        throw new BadRequestException('Reassign workflow work from the order workflow');
      const run = linked?.order_workflow;
      if (b.status === 'done' && run && !run.finished && run.stages[run.stage].autoAdvance) {
        if (!linked.current || !b.expectedUpdatedAt) throw new BadRequestException('Task changed; refresh before saving');
        await this.orderWorkflows.run(
          r.user.tenantId, r.user.userId, linked.workflow_order_id ?? linked.workflow_conversation_id ?? linked.workflow_contact_id ?? id,
          { action: 'advance', revision: run.revision }, r.user.role === 'agent', run.source ?? 'order',
        );
        return (await c.query('SELECT * FROM crm_tasks WHERE id=$1', [id])).rows[0];
      }
      if (r.user.role === 'agent') {
        const current = (
          await c.query('SELECT assigned_to FROM crm_tasks WHERE id=$1 FOR UPDATE', [id])
        ).rows[0];
        if (!current) throw new NotFoundException();
        if (
          current.assigned_to !== r.user.userId ||
          (b.assignedTo !== undefined && b.assignedTo !== r.user.userId)
        )
          throw new ForbiddenException(
            'Only managers may reassign work or edit another employee work',
          );
      }

      if (
        b.assignedTo &&
        !(await c.query('SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.user_id=$1 AND u.disabled_at IS NULL FOR SHARE OF m,u', [b.assignedTo])).rowCount
      )
        throw new BadRequestException('Assignee must be an active workspace member');
      if (b.dealId) {
        const deal = await c.query(
          'SELECT d.id FROM crm_deals d JOIN crm_tasks t ON t.contact_id=d.contact_id WHERE t.id=$1 AND d.id=$2 FOR SHARE OF d',
          [id, b.dealId],
        );
        if (!deal.rowCount) throw new BadRequestException('Deal must belong to this customer');
      }
      const row = (
        await c.query(
          `UPDATE crm_tasks SET status=COALESCE($2,status),title=COALESCE($3,title),due_at=COALESCE($4,due_at),assigned_to=CASE WHEN $5 THEN $6::uuid ELSE assigned_to END,priority=COALESCE($8,priority),deal_id=CASE WHEN $9 THEN $10::uuid ELSE deal_id END,updated_at=now() WHERE id=$1 AND ($7::timestamptz IS NULL OR date_trunc('milliseconds',updated_at)=$7) RETURNING *`,
          [
            id,
            b.status ?? null,
            b.title ?? null,
            b.dueAt ?? null,
            b.assignedTo !== undefined,
            b.assignedTo ?? null,
            b.expectedUpdatedAt ?? null,
            b.priority ?? null,
            b.dealId !== undefined,
            b.dealId ?? null,
          ],
        )
      ).rows[0];
      if (!row) {
        if (!(await c.query('SELECT 1 FROM crm_tasks WHERE id=$1', [id])).rowCount)
          throw new NotFoundException();
        throw new BadRequestException('Task changed; refresh before saving');
      }
      return row;
    });
    return requestId
      ? this.crm.writeOnce(r.user.tenantId, r.user.userId, r.user.role, 'tasks', requestId, b, write, id)
      : write();
  }
}
