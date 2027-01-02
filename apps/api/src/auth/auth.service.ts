import { AccountProfile, saveAccountProfile } from './account-profile';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { env } from '../config/env';
import { PlansService } from '../plans/plans.service';
import { Role } from '../common/types';
import { DatabaseService } from '../database/database.service';
import { hashPassword, verifyPassword, isSetupCredential, verifySetupCredential } from './password';

interface Workspace {
  tenant_id: string;
  role: Role;
  name: string;
  slug: string;
}

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

function slugify(name: string) {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `${base || 'workspace'}-${randomBytes(8).toString('hex')}`;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DatabaseService,
    private readonly jwt: JwtService,
    private readonly plans: PlansService,
  ) {}

  private async workspaces(userId: string): Promise<Workspace[]> {
    const r = await this.db.query<Workspace>('SELECT * FROM auth_user_memberships($1)', [userId]);
    return r.rows;
  }

  private async issueTokens(
    userId: string,
    tenantId: string,
    role: Role,
    client: Pick<DatabaseService, 'query'> = this.db,
  ) {
    const account = (
      await client.query<{ session_version: number }>(
        'SELECT session_version FROM users WHERE id=$1 AND disabled_at IS NULL',
        [userId],
      )
    ).rows[0];
    if (!account) throw new UnauthorizedException('Account unavailable');
    const sessionId = randomUUID();
    const accessToken = await this.jwt.signAsync({
      sub: userId,
      tid: tenantId,
      role,
      sv: account.session_version,
      sid: sessionId,
    });
    const refreshToken = randomBytes(32).toString('hex');
    await client.query(
      `INSERT INTO refresh_tokens (user_id, tenant_id, token_hash, expires_at,id)
       VALUES ($1, $2, $3, now() + ($4 || ' days')::interval,$5)`,
      [userId, tenantId, sha256(refreshToken), String(env.REFRESH_TTL_DAYS), sessionId],
    );
    return { accessToken, refreshToken, expiresIn: env.JWT_ACCESS_TTL_SECONDS };
  }

  async registrationPolicy(){return (await this.db.query('SELECT saas_registration_settings($1) AS data',[env.TRIAL_DAYS])).rows[0].data as {selfRegistration:boolean;trialPlanCode:string;trialDays:number};}

  async register(input: {
    brandHostname?: string;
    email: string;
    password: string;
    fullName: string;
    workspaceName: string;
  }) {
    if (input.brandHostname)
      throw new ForbiddenException('Join a branded workspace using an invitation');
    if(!(await this.registrationPolicy()).selfRegistration)throw new ForbiddenException('Self-registration is currently closed');
    const email = input.email.trim().toLowerCase();
    const tenantId = randomUUID();
    const userId = randomUUID();
    const passwordHash = await hashPassword(input.password);

    try {
      await this.db.withTenant(tenantId, async (c) => {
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
          'SELECT saas_registration_record($1,$2,$3)',
          [tenantId,userId,env.TRIAL_DAYS],
        );
      });
    } catch (e) {
      if ((e as { code?: string }).code === '23505') {
        throw new ConflictException('Email already registered');
      }
      if((e as Error).message==='Registration closed')throw new ForbiddenException('Self-registration is currently closed');
      if((e as Error).message==='Registration plan unavailable')throw new ForbiddenException('Registration is temporarily unavailable');
      throw e;
    }

    const tokens = await this.issueTokens(userId, tenantId, 'owner');
    return { ...tokens, tenantId, role: 'owner' as Role };
  }

  private async brandedTenant(host: string): Promise<string> {
    if (env.CUSTOM_DOMAINS_ENABLED !== 'true')
      throw new ForbiddenException('Branded authentication disabled');
    const tenant = (
      await this.db.query('SELECT auth_domain_tenant($1,$2) AS id', [
        host,
        env.BILLING_PAST_DUE_GRACE_DAYS,
      ])
    ).rows[0]?.id;
    if (!tenant) throw new ForbiddenException('Domain unavailable');
    return tenant;
  }
  async login(input: {
    email: string;
    password: string;
    tenantId?: string;
    brandHostname?: string;
    newPassword?: string;
  }) {
    const r = await this.db.query<{ id: string; password_hash: string | null }>(
      'SELECT id, password_hash FROM users WHERE email = $1',
      [input.email.toLowerCase()],
    );
    const user = r.rows[0];
    const setup=isSetupCredential(user?.password_hash ?? null);
    const ok = setup?await verifySetupCredential(input.password,user.password_hash):await verifyPassword(input.password, user?.password_hash ?? null);
    if (!user || !ok) throw new UnauthorizedException('Invalid email or password');

    if (input.brandHostname) input.tenantId = await this.brandedTenant(input.brandHostname);
    const spaces = await this.workspaces(user.id);
    const chosen = input.tenantId ? spaces.find((s) => s.tenant_id === input.tenantId) : spaces[0];
    if (!chosen) throw new ForbiddenException('No workspace for this user');

    if(setup){
      if(!input.newPassword)throw new ForbiddenException({code:'PASSWORD_CHANGE_REQUIRED',message:'Choose a new password before signing in'});
      if(input.newPassword===input.password)throw new BadRequestException('Choose a different password');
      const changed=await this.db.withTenant(chosen.tenant_id,async c=>{
        await c.query('SELECT id FROM tenants FOR NO KEY UPDATE');
        if(!(await c.query('SELECT 1 FROM memberships WHERE user_id=$1',[user.id])).rowCount)return false;
        const updated=await c.query('UPDATE users SET password_hash=$2 WHERE id=$1 AND password_hash=$3 AND disabled_at IS NULL',[user.id,await hashPassword(input.newPassword!),user.password_hash]);
        return !!updated.rowCount;
      });
      if(!changed)throw new UnauthorizedException('Setup credential already used or membership removed');
    }else if(input.newPassword){throw new BadRequestException('Password setup is not required');}
    const tokens = await this.issueTokens(user.id, chosen.tenant_id, chosen.role);
    return {
      ...tokens,
      tenantId: chosen.tenant_id,
      role: chosen.role,
      workspaces: input.brandHostname ? [chosen] : spaces,
    };
  }

  async refresh(refreshToken: string) {
    const hash = sha256(refreshToken);
    const { rows: [session] } = await this.db.query<{ user_id: string; tenant_id: string }>(
      `SELECT user_id, tenant_id FROM refresh_tokens
       WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>now()`,
      [hash],
    );
    if (!session) throw new UnauthorizedException('Invalid refresh token');

    return this.db.withTenant(session.tenant_id, async (client) => {
      // Reset and account revocation lock the user before invalidating refresh tokens.
      const account = await client.query(
        'SELECT id FROM users WHERE id=$1 AND disabled_at IS NULL FOR UPDATE',
        [session.user_id],
      );
      if (!account.rowCount) throw new UnauthorizedException('Account unavailable');

      const consumed = await client.query(
        `UPDATE refresh_tokens SET revoked_at=now()
         WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>now()`,
        [hash],
      );
      if (!consumed.rowCount) throw new UnauthorizedException('Invalid refresh token');

      const { rows } = await client.query<Workspace>('SELECT * FROM auth_user_memberships($1)', [
        session.user_id,
      ]);
      const workspace = rows.find((item) => item.tenant_id === session.tenant_id);
      if (!workspace) throw new ForbiddenException('Membership removed');
      return this.issueTokens(session.user_id, session.tenant_id, workspace.role, client);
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

  async updateProfile(userId: string, input: AccountProfile) {
    const user = await saveAccountProfile(this.db, userId, input);
    if (!user) throw new UnauthorizedException();
    return { user };
  }

  async me(userId: string) {
    const r = await this.db.query(
      'SELECT id, email, full_name, created_at, account_profile, email_verified_at FROM users WHERE id = $1',
      [userId],
    );
    return { user: r.rows[0], workspaces: await this.workspaces(userId) };
  }

  async acceptInvitation(input: {
    token: string;
    password: string;
    fullName: string;
    brandHostname?: string;
  }) {
    const found = await this.db.query<{
      id: string;
      tenant_id: string;
      email: string;
      role: Role;
      expires_at: Date;
      accepted_at: Date | null;
    }>('SELECT * FROM auth_find_invitation($1)', [sha256(input.token)]);
    const inv = found.rows[0];
    if (!inv || inv.accepted_at || inv.expires_at < new Date()) {
      throw new BadRequestException('Invitation is invalid or expired');
    }

    if (input.brandHostname && (await this.brandedTenant(input.brandHostname)) !== inv.tenant_id)
      throw new ForbiddenException('Invitation belongs to a different workspace');

    const accepted = await this.db.withTenant(inv.tenant_id, async (c) => {
      // Same lock as invitation creation: concurrent accept/revoke cannot exceed seats or replay a token.
      await c.query('SELECT id FROM tenants FOR NO KEY UPDATE');
      const locked = (
        await c.query(
          'SELECT id FROM invitations WHERE id=$1 AND accepted_at IS NULL AND expires_at>now() FOR UPDATE',
          [inv.id],
        )
      ).rows[0];
      if (!locked) throw new BadRequestException('Invitation is invalid or expired');
      const existing = (
        await c.query<{ id: string; password_hash: string | null }>(
          'SELECT id,password_hash FROM users WHERE email=$1',
          [inv.email.toLowerCase()],
        )
      ).rows[0];
      if (existing && !(await verifyPassword(input.password, existing.password_hash)))
        throw new UnauthorizedException('Account exists: enter your current password');
      const userId = existing?.id ?? randomUUID();
      const membership = (
        await c.query<{ role: Role }>('SELECT role FROM memberships WHERE user_id=$1', [userId])
      ).rows[0];
      if (!membership) {
        const count = (await c.query('SELECT count(*)::int AS n FROM memberships')).rows[0].n;
        await this.plans.assertWithinLimit(c, 'agents', count);
        if (!existing)
          await c.query('INSERT INTO users(id,email,password_hash,full_name) VALUES($1,$2,$3,$4)', [
            userId,
            inv.email.toLowerCase(),
            await hashPassword(input.password),
            input.fullName,
          ]);
        await c.query('INSERT INTO memberships(tenant_id,user_id,role) VALUES($1,$2,$3)', [
          inv.tenant_id,
          userId,
          inv.role,
        ]);
      }
      await c.query('UPDATE invitations SET accepted_at=now() WHERE id=$1', [inv.id]);
      return { userId, role: membership?.role ?? inv.role };
    });
    const tokens = await this.issueTokens(accepted.userId, inv.tenant_id, accepted.role);
    return { ...tokens, tenantId: inv.tenant_id, role: accepted.role };
  }
}
