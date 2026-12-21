import { LIMIT_CATALOGUE } from '../plans/limits';
import { LIMIT } from '../plans/limits';
import {
  BadRequestException,
  Body,
  Controller,
  ConflictException,
  Query,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { Roles } from '../auth/decorators';
import { AuthedRequest } from '../common/types';
import { parse } from '../common/zod';
import { env } from '../config/env';
import { DatabaseService } from '../database/database.service';
import { PlansService } from '../plans/plans.service';

import { recordAudit } from './audit.service';

const inviteSchema = z.object({ email: z.string().email(), role: z.enum(['admin', 'agent']) });
const roleSchema = z.object({ role: z.enum(['admin', 'agent']) });

@Controller()
export class WorkspaceController {
  constructor(
    private readonly db: DatabaseService,
    private readonly plans: PlansService,
  ) {}

  @Roles('owner', 'admin', 'agent') @Get('workspace')
  workspace(@Req() req: AuthedRequest) {
    return this.db.withTenant(req.user.tenantId, async (c) => {
      const tenant = (await c.query('SELECT id, name, slug, created_at FROM tenants')).rows[0];
      const plan = await this.plans.getTenantPlan(c);
      return { tenant, role: req.user.role, plan, catalogue: LIMIT_CATALOGUE, usage: await this.plans.usage(c) };
    });
  }

  @Roles('owner', 'admin', 'agent') @Get('team')
  team(@Req() req: AuthedRequest) {
    return this.db.withTenant(req.user.tenantId, async (c) => {
      const members = await c.query(
        `SELECT m.user_id, m.role, m.available, m.created_at, u.email, u.full_name
         FROM memberships m JOIN users u ON u.id = m.user_id ORDER BY m.created_at`,
      );
      const invites = req.user.role === 'agent' ? { rows: [] } : await c.query(
        `SELECT id, email, role, expires_at FROM invitations
         WHERE accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at DESC`,
      );
      const plan = await this.plans.getTenantPlan(c);
      return { members: members.rows, pendingInvitations: invites.rows, caller: req.user.userId,
        role: req.user.role, seatLimit: plan.limits.agents };
    });
  }

  @Roles('owner', 'admin') @Post('team/invitations')
  invite(@Req() req: AuthedRequest, @Body() body: unknown) {
    const input = parse(inviteSchema, body);
    return this.db.withTenant(req.user.tenantId, async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(hashtext('workspace-seats'), hashtext($1))", [req.user.tenantId]);
      const email = input.email.toLowerCase();
      if ((await c.query('SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE lower(u.email) = $1', [email])).rowCount) {
        throw new ConflictException('Email already belongs to a workspace member');
      }
      await c.query('UPDATE invitations SET revoked_at = now() WHERE lower(email) = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at <= now()', [email]);
      const existing = await c.query<{ id: string }>('SELECT id FROM invitations WHERE lower(email) = $1 AND accepted_at IS NULL AND revoked_at IS NULL', [email]);
      if (existing.rows[0]) throw new ConflictException({ message: 'Pending invitation exists', invitationId: existing.rows[0].id });
      const members = (await c.query('SELECT count(*)::int AS n FROM memberships')).rows[0].n;
      const pending = (
        await c.query(
          'SELECT count(*)::int AS n FROM invitations WHERE accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()',
        )
      ).rows[0].n;
      await this.plans.assertWithinLimit(c, LIMIT.agents, members + pending);

      const token = randomBytes(32).toString('hex');
      const invitation = await c.query<{ id: string }>(
        `INSERT INTO invitations (tenant_id, email, role, token_hash, invited_by, expires_at)
         VALUES ($1, $2, $3, $4, $5, now() + interval '7 days') RETURNING id`,
        [
          req.user.tenantId,
          input.email.toLowerCase(),
          input.role,
          createHash('sha256').update(token).digest('hex'),
          req.user.userId,
        ],
      );
      await recordAudit(c, req.user.userId, 'member.invited', 'invitation', invitation.rows[0].id, { email, role: input.role });
      // إرسال الإيميل يُضاف في مرحلة لاحقة؛ حالياً نرجع الرابط ليرسله المستخدم يدوياً
      return { id: invitation.rows[0].id, inviteUrl: `${env.APP_URL}/accept-invitation?token=${token}` };
    });
  }

  @Roles('owner') @Patch('team/members/:userId')
  changeRole(
    @Req() req: AuthedRequest,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() body: unknown,
  ) {
    const { role } = parse(roleSchema, body);
    if (userId === req.user.userId) throw new BadRequestException('Cannot change your own role');
    return this.db.withTenant(req.user.tenantId, async (c) => {
      const r = await c.query(
        "UPDATE memberships SET role = $1 WHERE user_id = $2 AND role <> 'owner' RETURNING user_id, role",
        [role, userId],
      );
      if (!r.rows[0]) throw new NotFoundException('Member not found or is the owner');
      await recordAudit(c, req.user.userId, 'member.role_changed', 'member', userId, { role });
      return r.rows[0];
    });
  }

  @Roles('owner', 'admin') @Delete('team/members/:userId')
  removeMember(@Req() req: AuthedRequest, @Param('userId', ParseUUIDPipe) userId: string) {
    if (userId === req.user.userId) throw new ForbiddenException('Cannot remove yourself');
    return this.db.withTenant(req.user.tenantId, async (c) => {
      const target = (await c.query('SELECT m.role, COALESCE(u.full_name, u.email) AS label FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.user_id = $1 FOR UPDATE OF m', [userId]))
        .rows[0];
      if (!target) throw new NotFoundException('Member not found');
      if (target.role === 'owner') throw new ForbiddenException('Cannot remove the owner');
      if (target.role === 'admin' && req.user.role !== 'owner') {
        throw new ForbiddenException('Only the owner can remove an admin');
      }
      await c.query('DELETE FROM memberships WHERE user_id = $1', [userId]);
      await c.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND tenant_id = $2', [
        userId,
        req.user.tenantId,
      ]);
      await c.query(`
        WITH unassigned AS (
          UPDATE conversations SET assigned_to = NULL WHERE assigned_to = $1 RETURNING tenant_id, id, channel_id
        )
        INSERT INTO messages (tenant_id, conversation_id, channel_id, direction, sender_type, type, content, status, is_internal)
        SELECT tenant_id, id, channel_id, 'out', 'system', 'event', jsonb_build_object('event', 'unassigned', 'by', $2::uuid), 'sent', true
        FROM unassigned
      `, [userId, req.user.userId]);
      await recordAudit(c, req.user.userId, 'member.removed', 'member', userId, { role: target.role, label: target.label });
      return { removed: true };
    });
  }
  @Roles('owner', 'admin') @Delete('team/invitations/:id')
  revoke(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.withTenant(req.user.tenantId, async (c) => {
      const result = await c.query('UPDATE invitations SET revoked_at = now() WHERE id = $1 AND accepted_at IS NULL AND revoked_at IS NULL', [id]);
      if (!result.rowCount) throw new NotFoundException('Invitation not found');
      await recordAudit(c, req.user.userId, 'invitation.revoked', 'invitation', id);
      return { revoked: true };
    });
  }

  @Roles('owner', 'admin') @Get('workspace/audit')
  audit(@Req() req: AuthedRequest, @Query('before') value?: string) {
    const before = parse(z.string().uuid().optional(), value);
    return this.db.withTenant(req.user.tenantId, async (c) => {
      const result = await c.query<{ id: string }>(`
        SELECT id, actor_user_id, actor_label, action, target_type, target_id, metadata, created_at
        FROM audit_events WHERE $1::uuid IS NULL OR (created_at, id) <
          (SELECT created_at, id FROM audit_events WHERE id = $1)
        ORDER BY created_at DESC, id DESC LIMIT 51
      `, [before ?? null]);
      const items = result.rows.slice(0, 50);
      return { items, next: result.rows.length > 50 ? items[49].id : null };
    });
  }

}
