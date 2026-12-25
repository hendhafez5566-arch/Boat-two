import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';

async function main() {
  const url = process.env.DATABASE_ADMIN_URL;
  if (!url) throw new Error('DATABASE_ADMIN_URL is required');
  const client = new Client({ connectionString: url });
  await client.connect();
  await client.query("SELECT pg_advisory_lock(hashtext('boat-schema-migrations'))");
  const { rows: [role] } = await client.query(
    'SELECT rolsuper OR rolbypassrls AS allowed FROM pg_catalog.pg_roles WHERE rolname = current_user',
  );
  if (!role?.allowed) throw new Error('Migration role requires superuser or BYPASSRLS');
  await client.query(
    'CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
  );
  const applied = await client.query('SELECT name FROM schema_migrations');
  const done = new Set<string>(applied.rows.map((r) => r.name as string));
  const dir = join(__dirname, 'migrations');
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    if (done.has(file)) continue;
    console.log('Applying', file);
    const sql = readFileSync(join(dir, file), 'utf8');
    const index = /^-- concurrent-index: ([a-z0-9_]+)\r?\n/.exec(sql)?.[1];
    if (index) {
      const invalid = await client.query(`
        SELECT 1 FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = $1 AND NOT i.indisvalid
      `, [index]);
      if (invalid.rowCount) await client.query(`DROP INDEX CONCURRENTLY public."${index}"`);
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations(name) VALUES ($1)', [file]);
      continue;
    }
    await client.query('BEGIN');
    try {
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations(name) VALUES ($1)', [file]);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    }
  }
  await client.query('REVOKE ALL ON public.schema_migrations FROM PUBLIC');
  await client.query('GRANT SELECT ON public.schema_migrations TO app_user');
  console.log('Migrations up to date');
  await client.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
