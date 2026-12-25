import { Controller, Get, Header, Headers, Injectable, OnModuleDestroy, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { Pool } from 'pg';
import { Public } from '../auth/decorators';
import { providerCounts, stripeBillingAuditFailureCount } from './provider-metrics';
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

  async read(token: string | undefined, partial = false) {
    const supplied = Buffer.from(token ?? '');
    const expected = Buffer.from(env.OPS_TOKEN ?? '');
    if (!expected.length || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      throw new UnauthorizedException();
    }
    const pool = this.pool;
    if (!pool) throw new ServiceUnavailableException({ reason: 'metrics_database_unconfigured' });
    const groups = ['webhooks', 'messaging', 'ai', 'inventory'];
    const values = await Promise.all(groups.map(async (group) => {
      try {
        const { rows: [row] } = await pool.query<{ counts: Record<string, number> }>(
          'SELECT public.ops_launch_counts($1) AS counts WHERE current_user = $2', [group, 'boat_metrics'],
        );
        if (!row) throw new Error('Unexpected metrics database role');
        return row.counts;
      } catch {
        if (!partial) throw new ServiceUnavailableException({ reason: 'metrics_database_failed', group });
        return null;
      }
    }));
    if (values.every((value) => value === null)) {
      throw new ServiceUnavailableException({ reason: 'metrics_all_groups_failed' });
    }
    const groupHealth = Object.fromEntries(groups.map((group, index) => ['metrics_group_up_' + group, Number(values[index] !== null)]));
    const counts: Record<string, number> = Object.assign({}, ...values, groupHealth, providerCounts(), {
      uptime_seconds: process.uptime(), stripe_billing_audit_failures_total: stripeBillingAuditFailureCount(),
    });
    return { counts, build: { commit: env.BUILD_COMMIT, tag: env.BUILD_IMAGE_TAG } };
  }
}

@Public()
@Controller()
export class OpsController {
  constructor(private readonly counts: OpsCounts) {}

  @Get('metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  async metrics(@Headers('x-ops-token') token?: string) {
    const { counts, build } = await this.counts.read(token, true);
    return Object.entries(counts).map(([name, value]) =>
      '# TYPE boat_' + name + (name.endsWith('_total') ? ' counter' : ' gauge') + '\nboat_' + name + ' ' + value + '\n',
    ).join('') + `# TYPE boat_build_info gauge\nboat_build_info{commit="${build.commit}",tag="${build.tag}"} 1\n`;
  }

  @Get('ops/status')
  status(@Headers('x-ops-token') token?: string) {
    return this.counts.read(token);
  }
}
