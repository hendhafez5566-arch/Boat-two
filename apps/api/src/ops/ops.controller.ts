import { Controller, Get, Header, Headers, Injectable, OnModuleDestroy, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { Pool } from 'pg';
import { Public } from '../auth/decorators';
import { env } from '../config/env';

@Injectable()
export class OpsCounts implements OnModuleDestroy {
  private readonly pool = env.METRICS_DATABASE_URL ? new Pool({
    connectionString: env.METRICS_DATABASE_URL,
    max: 2,
    connectionTimeoutMillis: 3000,
    statement_timeout: 3000,
  }) : undefined;

  async onModuleDestroy() {
    await this.pool?.end();
  }

  async read(token: string | undefined) {
    const supplied = Buffer.from(token ?? '');
    const expected = Buffer.from(env.OPS_TOKEN ?? '');
    if (!expected.length || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      throw new UnauthorizedException();
    }
    if (!this.pool) throw new ServiceUnavailableException({ reason: 'metrics_database_unconfigured' });
    try {
      const { rows: [counts] } = await this.pool.query<{
        channels: string; contacts: string; conversations: string; messages: string;
      }>('SELECT * FROM public.ops_launch_counts() WHERE current_user = $1', ['boat_metrics']);
      if (!counts) throw new Error('Unexpected metrics database role');
      return counts;
    } catch {
      throw new ServiceUnavailableException({ reason: 'metrics_database_failed' });
    }
  }
}

@Public()
@Controller()
export class OpsController {
  constructor(private readonly counts: OpsCounts) {}

  @Get('metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  async metrics(@Headers('x-ops-token') token?: string) {
    const counts = await this.counts.read(token);
    return Object.entries(counts).map(([name, value]) =>
      '# TYPE boat_' + name + ' gauge\nboat_' + name + ' ' + value + '\n',
    ).join('');
  }

  @Get('ops/status')
  status(@Headers('x-ops-token') token?: string) {
    return this.counts.read(token);
  }
}
