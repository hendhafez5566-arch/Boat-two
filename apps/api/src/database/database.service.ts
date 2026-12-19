import { Injectable, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { Pool, PoolClient, QueryResultRow } from 'pg';
import { env } from '../config/env';

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly pool = new Pool({ connectionString: env.DATABASE_URL });

  private readonly adminPool = env.DATABASE_ADMIN_URL ? new Pool({ connectionString: env.DATABASE_ADMIN_URL, max: 2 }) : null;

  async queryPlatformAiUsage<T extends QueryResultRow>(period: string, after?: string) {
    if (!this.adminPool) throw new ServiceUnavailableException('Platform usage database connection is not configured');
    const role = await this.adminPool.query<{ permitted: boolean }>(
      'SELECT rolsuper OR rolbypassrls AS permitted FROM pg_catalog.pg_roles WHERE rolname = current_user',
    );
    if (!role.rows[0]?.permitted) throw new ServiceUnavailableException(
      'DATABASE_ADMIN_URL must connect as a superuser or a role with BYPASSRLS',
    );
    const result = await this.adminPool.query<T>('SELECT * FROM public.ai_usage_admin_page($1, $2)', [period, after ?? null]);
    if (!result.rowCount) throw new ServiceUnavailableException('Platform usage query returned no companies for this page');
    return result;
  }

  query<T extends QueryResultRow = QueryResultRow>(sql: string, params: unknown[] = []) {
    return this.pool.query<T>(sql, params);
  }

  /** تنفيذ داخل transaction مع ضبط الشركة الحالية ليعمل Row Level Security */
  async withTenant<T>(tenantId: string, fn: (client: PoolClient) => Promise<T>): Promise<T> {
    return this.transaction(async (client) => {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      return fn(client);
    });
  }

  async transaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async onModuleDestroy() {
    await Promise.all([this.pool.end(), this.adminPool?.end()]);
  }
}
