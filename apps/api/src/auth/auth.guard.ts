import { SSE_METADATA } from '@nestjs/common/constants';
import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { AuthedRequest, Role } from '../common/types';
import { DatabaseService } from '../database/database.service';
import { rolesFor } from './roles';
import { IS_PUBLIC, ROLES_KEY } from './decorators';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
    private readonly db: DatabaseService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    const stream = Boolean(this.reflector.get<boolean>(SSE_METADATA, ctx.getHandler()));
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets) && !stream) return true;

    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const header = req.headers.authorization ?? '';
    const [scheme, bearer] = header.split(' ');
    const token = stream && typeof req.query.ticket === 'string' ? req.query.ticket : scheme === 'Bearer' ? bearer : undefined;
    if (!token) throw new UnauthorizedException('Missing token');

    try {
      const payload = await this.jwt.verifyAsync<{ sub: string; tid: string; role: Role; purpose?: string }>(token);
      if (stream ? payload.purpose !== 'sse' : Boolean(payload.purpose)) throw new Error('Invalid token purpose');
      req.user = { userId: payload.sub, tenantId: payload.tid, role: payload.role };
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }

    const membership = await this.db.withTenant(req.user.tenantId, (client) =>
      client.query<{ role: Role }>('SELECT role FROM memberships WHERE tenant_id = $1 AND user_id = $2',
        [req.user.tenantId, req.user.userId]));
    if (membership.rows[0]?.role !== req.user.role) throw new UnauthorizedException('Membership has changed');

    if (stream) return true;
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, targets);
    if (!rolesFor(roles).includes(req.user.role)) {
      throw new ForbiddenException('Insufficient role');
    }
    return true;
  }
}
