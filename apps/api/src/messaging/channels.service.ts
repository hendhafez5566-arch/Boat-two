import { LIMIT } from '../plans/limits';
import { GRAPH } from './adapters/graph-version';
import { recordAudit } from '../workspace/audit.service';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { env } from '../config/env';
import { DatabaseService } from '../database/database.service';
import { PlansService } from '../plans/plans.service';
import { CryptoService } from './crypto.service';

export type ChannelType = 'web' | 'whatsapp' | 'facebook' | 'instagram';

export interface ChannelRow {
  id: string;
  tenant_id: string;
  type: ChannelType;
  name: string;
  status: 'active' | 'disabled';
  credentials_enc: string | null;
  settings: Record<string, unknown>;
}

export const widgetSettingsSchema = z.object({
  title: z.string().max(60).default('Chat with us'),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#2563eb'),
  welcomeMessage: z.string().max(500).default('Hi! How can we help?'),
  direction: z.enum(['ltr', 'rtl']).default('rtl'),
  position: z.enum(['left', 'right']).default('right'),
  allowedOrigins: z.array(z.string().url()).max(20).default([]),
});

export const createChannelSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('web'), name: z.string().min(1).max(80), settings: widgetSettingsSchema.partial().optional() }),
  z.object({
    type: z.literal('whatsapp'),
    name: z.string().min(1).max(80),
    credentials: z.object({ accessToken: z.string().min(10), phoneNumberId: z.string().min(3), wabaId: z.string().regex(/^\d{3,32}$/).optional() }),
  }),
  z.object({
    type: z.literal('facebook'),
    name: z.string().min(1).max(80),
    credentials: z.object({ pageAccessToken: z.string().min(10), pageId: z.string().min(3) }),
  }),
  z.object({
    type: z.literal('instagram'),
    name: z.string().min(1).max(80),
    credentials: z.object({ pageAccessToken: z.string().min(10), igAccountId: z.string().min(3) }),
  }),
]);
export type CreateChannelInput = z.infer<typeof createChannelSchema>;

export const updateChannelSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  status: z.enum(['active', 'disabled']).optional(),
  settings: widgetSettingsSchema.partial().optional(),
  wabaId: z.string().regex(/^\d{3,32}$/).optional(),
});

const PUBLIC_COLS = 'id, type, name, external_id, settings, status, created_at';

@Injectable()
export class ChannelsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly plans: PlansService,
    private readonly crypto: CryptoService,
  ) {}

  private view<T extends { type: string; external_id: string }>(row: T) {
    return row.type === 'web'
      ? { ...row, widgetSnippet: `<script src="${env.PUBLIC_API_URL}/widget.js" data-key="${row.external_id}" async></script>` }
      : row;
  }

  /** من الـ webhook أو الويدجت: بدون سياق شركة */
  async lookup(type: ChannelType, externalId: string): Promise<ChannelRow | null> {
    const r = await this.db.query<ChannelRow>('SELECT * FROM channel_lookup($1, $2)', [type, externalId]);
    return r.rows[0] ?? null;
  }

  credentials(channel: Pick<ChannelRow, 'credentials_enc'>): Record<string, string> {
    return channel.credentials_enc ? this.crypto.decrypt<Record<string, string>>(channel.credentials_enc) : {};
  }

  list(tenantId: string) {
    return this.db.withTenant(tenantId, async (c) => {
      const r = await c.query(`SELECT ${PUBLIC_COLS} FROM channels WHERE deleted_at IS NULL ORDER BY created_at`);
      return r.rows.map((x) => this.view(x));
    });
  }

  async create(tenantId: string, input: CreateChannelInput, actor: string | null = null) {
    let externalId: string;
    let credentialsEnc: string | null = null;
    let settings: Record<string, unknown> = {};

    switch (input.type) {
      case 'web':
        externalId = randomBytes(12).toString('hex');
        settings = widgetSettingsSchema.parse(input.settings ?? {});
        break;
      case 'whatsapp':
        externalId = input.credentials.phoneNumberId;
        if (input.credentials.wabaId) {
          const { wabaId, accessToken } = input.credentials;
          await this.verifyWaba(wabaId, accessToken, externalId);
          settings = { wabaId };
        }
        credentialsEnc = this.crypto.encrypt(input.credentials);
        break;
      case 'facebook':
        externalId = input.credentials.pageId;
        credentialsEnc = this.crypto.encrypt(input.credentials);
        break;
      case 'instagram':
        externalId = input.credentials.igAccountId;
        credentialsEnc = this.crypto.encrypt(input.credentials);
        break;
    }

    try {
      return await this.db.withTenant(tenantId, async (c) => {
        const count = (await c.query('SELECT count(*)::int AS n FROM channels WHERE deleted_at IS NULL')).rows[0].n;
        await this.plans.assertWithinLimit(c, LIMIT.channels, count);
        const r = await c.query(
          `INSERT INTO channels (tenant_id, type, name, external_id, credentials_enc, settings, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $7) RETURNING ${PUBLIC_COLS}`,
          [tenantId, input.type, input.name, externalId, credentialsEnc, JSON.stringify(settings), actor],
        );
        await recordAudit(c, actor, 'channel.created', 'channel', r.rows[0].id);
        return this.view(r.rows[0]);
      });
    } catch (e) {
      if ((e as { code?: string }).code === '23505') {
        throw new ConflictException('Could not connect this channel. Check the account details or contact support.');
      }
      throw e;
    }
  }

  private async verifyWaba(wabaId: string, accessToken: string, phoneNumberId: string) {
    const phones = z.object({
      data: z.array(z.object({ id: z.string() })),
      paging: z.object({
        next: z.string().optional(), cursors: z.object({ after: z.string().optional() }).optional(),
      }).optional(),
    });
    const url = new URL(GRAPH + '/' + wabaId + '/phone_numbers');
    url.searchParams.set('fields', 'id');
    const cursors = new Set<string>();
    const signal = AbortSignal.timeout(10000);
    try {
      for (;;) {
        const response = await fetch(url, {
          headers: { Authorization: 'Bearer ' + accessToken }, signal, redirect: 'error',
        });
        if (!response.ok) break;
        const page = phones.parse(await response.json());
        if (page.data.some((phone) => phone.id === phoneNumberId)) return;
        const cursor = page.paging?.cursors?.after;
        if (!page.paging?.next || !cursor || cursors.has(cursor)) break;
        cursors.add(cursor);
        url.searchParams.set('after', cursor);
      }
    } catch {
      throw new BadRequestException('Unable to verify the WhatsApp Business Account with Meta');
    }
    throw new BadRequestException('Meta did not verify this phone number under the WhatsApp Business Account');
  }

  update(tenantId: string, id: string, input: z.infer<typeof updateChannelSchema>, actor: string | null = null) {
    return this.db.withTenant(tenantId, async (c) => {
      const cur = (await c.query<Pick<ChannelRow, 'settings' | 'type' | 'credentials_enc'> & { external_id: string }>('SELECT settings, type, credentials_enc, external_id FROM channels WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id])).rows[0];
      if (!cur) throw new NotFoundException('Channel not found');
      const settings: Record<string, unknown> = { ...cur.settings, ...input.settings };
      if (input.wabaId) {
        if (cur.type !== 'whatsapp') throw new BadRequestException('WABA IDs are only supported on WhatsApp channels');
        if (cur.settings.wabaId && cur.settings.wabaId !== input.wabaId) {
          throw new ConflictException('This channel already has a verified WhatsApp Business Account ID');
        }
        await this.verifyWaba(input.wabaId, this.credentials(cur).accessToken, cur.external_id);
        settings.wabaId = input.wabaId;
      }
      const r = await c.query(
        `UPDATE channels SET name = COALESCE($2, name), status = COALESCE($3, status), settings = $4, updated_by = $5
         WHERE id = $1 RETURNING ${PUBLIC_COLS}`,
        [id, input.name ?? null, input.status ?? null, JSON.stringify(settings), actor],
      );
      await recordAudit(c, actor, 'channel.updated', 'channel', id);
      return this.view(r.rows[0]);
    });
  }

  remove(tenantId: string, id: string, actor: string | null = null) {
    return this.db.withTenant(tenantId, async (c) => {
      const r = await c.query("UPDATE channels SET deleted_at = now(), status = 'disabled', updated_by = $2 WHERE id = $1 AND deleted_at IS NULL", [id, actor]);
      if (!r.rowCount) throw new NotFoundException('Channel not found');
      await recordAudit(c, actor, 'channel.deleted', 'channel', id);
      return { removed: true };
    });
  }

  purge(tenantId: string, id: string, actor: string | null = null) {
    return this.db.withTenant(tenantId, async (c) => {
      const channel = await c.query<{ deleted_at: Date | null }>(
        'SELECT deleted_at FROM channels WHERE id = $1 FOR UPDATE',
        [id],
      );
      if (!channel.rows[0]) throw new NotFoundException('Channel not found');
      if (!channel.rows[0].deleted_at) throw new ConflictException('Delete the channel before purging it');
      await c.query('DELETE FROM channels WHERE id = $1 AND deleted_at IS NOT NULL', [id]);
      await recordAudit(c, actor, 'channel.purged', 'channel', id);
      return { removed: true };
    });
  }
}
