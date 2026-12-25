import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { readdir, mkdtemp, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Public } from '../auth/decorators';
import { env } from '../config/env';
import { DatabaseService } from '../database/database.service';
import { RedisService } from '../redis/redis.service';

@Controller('health')
export class HealthController {
  constructor(private readonly db: DatabaseService, private readonly redis: RedisService) {}

  @Public() @Get()
  async check() {
    await this.db.query('SELECT 1');
    return { status: 'ok', db: 'up', time: new Date().toISOString() };
  }

  @Public() @Get('live')
  live() {
    return { status: 'ok' };
  }

  @Public() @Get('ready')
  async ready() {
    const shipped = await readdir(join(__dirname, '../database/migrations'))
      .catch(() => { throw this.notReady('migration_files_missing'); });
    const expected = shipped.filter((file) => file.endsWith('.sql')).sort();
    if (!expected.length) throw this.notReady('migration_files_missing');

    const { rows: [connection] } = await this.db.query<{ role: string }>('SELECT current_user AS role')
      .catch(() => { throw this.notReady('database_unreachable'); });
    if (connection?.role !== 'app_user') throw this.notReady('unexpected_database_role');
    const { rows } = await this.db.query<{ name: string }>('SELECT name FROM public.schema_migrations')
      .catch(() => { throw this.notReady('migration_history_unavailable'); });
    const actual = new Set(rows.map(({ name }) => name));
    if (actual.size !== expected.length || expected.some((name) => !actual.has(name))) {
      throw this.notReady('schema_mismatch');
    }
    try {
      const probe = await mkdtemp(join(env.UPLOAD_DIR, '.readiness-'));
      await rmdir(probe);
    } catch {
      throw this.notReady('uploads_unwritable');
    }

    const redis = this.redis.status;
    return {
      status: 'ok', db: 'up', redis, migration: expected.at(-1),
      commit: env.BUILD_COMMIT, imageTag: env.BUILD_IMAGE_TAG,
      ...(redis === 'down' ? { warning: 'redis_unavailable' } : {}),
    };
  }

  private notReady(reason: string) {
    return new ServiceUnavailableException({ status: 'unavailable', reason });
  }
}
