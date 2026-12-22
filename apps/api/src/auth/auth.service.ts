import { recordAudit } from '../workspace/audit.service';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  HttpException,
  OnModuleDestroy,
  OnModuleInit,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { env } from '../config/env';
import { Role } from '../common/types';
import { DatabaseService } from '../database/database.service';
import { hashPassword, verifyPassword } from './password';

interface Workspace {
  tenant_id: string;
  role: Role;
  name: string;
  slug: string;
}

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const TRIAL_PLAN = 'pro';

function slugify(name: string) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `${base || 'workspace'}-${randomBytes(2).toString('hex')}`;
}

@Injectable()
export class AuthService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(AuthService.name);
  private cleanupTimer?: NodeJS.Timeout;
  constructor(
    private readonly db: DatabaseService,
    private readonly jwt: JwtService,
  ) {}

  onModuleInit() {
    if (env.RESTORE_REHEARSAL === '1') return;
    this.cleanupTimer = setInterval(() => {
      void this.db.query("DELETE FROM login_attempts WHERE window_start < now() - interval '24 hours'")
        .catch(() => this.log.warn('Could not prune old login attempts'));
    }, 60 * 60 * 1000);
    this.cleanupTimer.unref();
  }

  onModuleDestroy() {
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
  }

  private async workspaces(userId: string, client: Pick<DatabaseService, 'query'> = this.db): Promise<Workspace[]> {
    const r = await client.query<Workspace>('SELECT * FROM auth_user_memberships($1)', [userId]);
    return r.rows;
  }

  private async issueTokens(userId: string, tenantId: string, role: Role, client: Pick<DatabaseService, 'query'> = this.db) {
    const accessToken = await this.jwt.signAsync({ sub: userId, tid: tenantId, role });
    const refreshToken = randomBytes(32).toString('hex');
    await client.query(
      `INSERT INTO refresh_tokens (user_id, tenant_id, token_hash, expires_at)
       VALUES ($1, $2, $3, now() + ($4 || ' days')::interval)`,
      [userId, tenantId, sha256(refreshToken), String(env.REFRESH_TTL_DAYS)],
    );
    return { accessToken, refreshToken, refreshExpiresIn: env.REFRESH_TTL_DAYS * 86400, expiresIn: env.JWT_ACCESS_TTL_SECONDS };
  }

  async register(input: { email: string; password: string; fullName: string; workspaceName: string }) {
    const email = input.email.trim().toLowerCase();
    const tenantId = randomUUID();
    const userId = randomUUID();
    const passwordHash = await hashPassword(input.password);

    try {
      await this.db.withTenant(tenantId, async (c) => {
        const key = sha256(email);
        await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 31))', [key]);
        await c.query('INSERT INTO tenants (id, name, slug) VALUES ($1, $2, $3)', [
          tenantId,
          input.workspaceName,
          slugify(input.workspaceName),
        ]);
        await c.query(
          'INSERT INTO users (id, email, password_hash, full_name) VALUES ($1, $2, $3, $4)',
          [userId, email, passwordHash, input.fullName],
        );
        await c.query(
          "INSERT INTO memberships (tenant_id, user_id, role) VALUES ($1, $2, 'owner')",
          [tenantId, userId],
        );
        await c.query(
          `INSERT INTO subscriptions (tenant_id, plan_id, status, trial_ends_at)
           SELECT $1, id, 'trialing', now() + ($3 || ' days')::interval FROM plans WHERE code = $2`,
          [tenantId, TRIAL_PLAN, String(env.TRIAL_DAYS)],
        );
        await c.query('DELETE FROM login_attempts WHERE email_hash=$1', [key]);
      });
    } catch (e) {
      if ((e as { code?: string }).code === '23505') {
        throw new ConflictException('Email already registered');
      }
      throw e;
    }

    const tokens = await this.issueTokens(userId, tenantId, 'owner');
    return { ...tokens, tenantId, role: 'owner' as Role };
  }

  async login(input: { email: string; password: string; tenantId?: string }) {
    const email = input.email.trim().toLowerCase();
    const key = sha256(email);
    const { rows: [user] } = await this.db.query<{ id: string; password_hash: string | null }>(
      'SELECT id, password_hash FROM users WHERE email=$1', [email],
    );
    const placeholder = 'scrypt$00000000000000000000000000000000$' + '00'.repeat(64);
    const verified = await verifyPassword(input.password, user?.password_hash ?? placeholder);
    const valid = Boolean(user?.password_hash && verified);

    await this.db.transaction(async (client: PoolClient) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 31))', [key]);
      if (valid) {
        await client.query('DELETE FROM login_attempts WHERE email_hash=$1', [key]);
        return;
      }
      const attempts = await client.query<{ failures: number }>(
        "SELECT failures FROM login_attempts WHERE email_hash=$1 AND window_start > now() - interval '15 minutes'",
        [key],
      );
      if ((attempts.rows[0]?.failures ?? 0) >= 10) {
        throw new HttpException('Too many attempts, try again later', 429);
      }
      await client.query(`
        INSERT INTO login_attempts (email_hash, failures) VALUES ($1, 1)
        ON CONFLICT (email_hash) DO UPDATE SET
          failures = CASE WHEN login_attempts.window_start <= now() - interval '15 minutes'
            THEN 1 ELSE login_attempts.failures + 1 END,
          window_start = CASE WHEN login_attempts.window_start <= now() - interval '15 minutes'
            THEN now() ELSE login_attempts.window_start END
      `, [key]);
    });
    if (!valid || !user) throw new UnauthorizedException('Invalid email or password');

    const spaces = await this.workspaces(user.id);
    const chosen = input.tenantId ? spaces.find((s) => s.tenant_id === input.tenantId) : spaces[0];
    if (!chosen) throw new ForbiddenException('No workspace for this user');

    const tokens = await this.issueTokens(user.id, chosen.tenant_id, chosen.role);
    return { ...tokens, tenantId: chosen.tenant_id, role: chosen.role, workspaces: spaces };
  }

  async refresh(refreshToken: string) {
    return this.db.transaction(async (client) => {
      const { rows: [row] } = await client.query<{ user_id: string; tenant_id: string }>(
        `UPDATE refresh_tokens SET revoked_at = now()
         WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at > now()
         RETURNING user_id, tenant_id`,
        [sha256(refreshToken)],
      );
      if (!row) throw new UnauthorizedException('Invalid refresh token');
      const space = (await this.workspaces(row.user_id, client)).find((s) => s.tenant_id === row.tenant_id);
      if (!space) throw new ForbiddenException('Membership removed');
      return this.issueTokens(row.user_id, row.tenant_id, space.role, client);
    });
  }

  async logout(refreshToken: string) {
    await this.db.query('UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1', [
      sha256(refreshToken),
    ]);
  }

  async switchTenant(userId: string, tenantId: string) {
    const space = (await this.workspaces(userId)).find((s) => s.tenant_id === tenantId);
    if (!space) throw new ForbiddenException('Not a member of this workspace');
    const tokens = await this.issueTokens(userId, tenantId, space.role);
    return { ...tokens, tenantId, role: space.role };
  }

  async me(userId: string) {
    const r = await this.db.query(
      'SELECT id, email, full_name, created_at FROM users WHERE id = $1',
      [userId],
    );
    return { user: r.rows[0], workspaces: await this.workspaces(userId) };
  }

  private async findInvitation(token: string) {
    if (!/^[a-f0-9]{64}$/.test(token)) throw new BadRequestException('Invitation is invalid or expired');
    const result = await this.db.query<{ id: string; tenant_id: string; email: string; role: Role; expires_at: Date }>(
      'SELECT * FROM auth_find_invitation($1)', [sha256(token)],
    );
    const invitation = result.rows[0];
    if (!invitation) throw new BadRequestException('Invitation is invalid or expired');
    return invitation;
  }

  async invitation(token: string) {
    const inv = await this.findInvitation(token);
    return this.db.withTenant(inv.tenant_id, async (client) => {
      const { rows: [row] } = await client.query<{ name: string }>(`
        SELECT t.name FROM tenants t JOIN invitations i ON i.tenant_id = t.id WHERE i.id = $1
          AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
      `, [inv.id]);
      if (!row) throw new BadRequestException('Invitation is invalid or expired');
      return { email: inv.email, workspaceName: row.name, role: inv.role, expiresAt: inv.expires_at };
    });
  }

  async acceptInvitation(input: { token: string; password: string; fullName: string }) {
    const inv = await this.findInvitation(input.token);
    const { rows: [existing] } = await this.db.query<{ id: string; password_hash: string | null }>(
      'SELECT id, password_hash FROM users WHERE email = $1', [inv.email.toLowerCase()],
    );
    if (existing && !(await verifyPassword(input.password, existing.password_hash))) {
      throw new UnauthorizedException('Account exists: enter your current password');
    }
    const userId = existing?.id ?? randomUUID();
    const passwordHash = existing ? null : await hashPassword(input.password);
    await this.db.withTenant(inv.tenant_id, async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('workspace-seats'), hashtext($1))", [inv.tenant_id]);
      const claimed = await client.query(`
        UPDATE invitations SET accepted_at = now() WHERE id = $1
          AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()
      `, [inv.id]);
      if (!claimed.rowCount) throw new BadRequestException('Invitation is invalid or expired');
      if (!existing) {
        const created = await client.query(
          'INSERT INTO users (id, email, password_hash, full_name) VALUES ($1, $2, $3, $4) ON CONFLICT (email) DO NOTHING',
          [userId, inv.email.toLowerCase(), passwordHash, input.fullName],
        );
        if (!created.rowCount) throw new UnauthorizedException('Account exists: enter your current password');
      }
      const membership = await client.query(
        'INSERT INTO memberships (tenant_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
        [inv.tenant_id, userId, inv.role],
      );
      if (!membership.rowCount) throw new BadRequestException('Invitation is invalid or expired');
      await recordAudit(client, userId, 'invitation.accepted', 'invitation', inv.id);
    });
    const tokens = await this.issueTokens(userId, inv.tenant_id, inv.role);
    return { ...tokens, tenantId: inv.tenant_id, role: inv.role };
  }
}
