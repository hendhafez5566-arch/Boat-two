import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { splitStatements } from './split-statements.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const api = join(root, 'apps/api');
const migrations = 'apps/api/src/database/migrations';
const runner = 'apps/api/src/database/migrate.ts';
const portDirectory = join(root, 'db/port-from-main');
const reportPath = join(root, 'docs/port/migration-replay-report.md');
const designCommit = git('rev-parse', 'HEAD').toString().trim();
const sourceCommit = '3aea9dc753fcabf03d407b149e24fb006a52fa34';
const require = createRequire(join(api, 'package.json'));
const { Client } = require('pg');

function git(...args) {
  return execFileSync('git', args, { cwd: root });
}

async function guards() {
  const eventBase = process.env.REPLAY_BASE_REF;
  const baseRef = eventBase ? 'refs/remotes/origin/' + eventBase : 'origin/qa/commercial-upgrade-20261214';
  const base = git('merge-base', baseRef, 'HEAD').toString().trim();
  try {
    git('diff', '--quiet', base, '--', runner);
    // Additions are native to this run. Existing files must stay intact.
    git('diff', '--quiet', '--no-renames', '--diff-filter=a', base, '--', migrations);
  } catch {
    throw new Error('The migration runner or an existing native migration differs from the merge base');
  }
  const baseline = (await readdir(join(root, migrations), { withFileTypes: true }))
    .filter((entry) => entry.name.endsWith('.sql'));
  if (baseline.some((entry) => !entry.isFile() || Number(entry.name.match(/^\d+/)?.[0]) >= 900)) {
    throw new Error('An active migration is not a regular file or has a port number');
  }
  const files = (await readdir(portDirectory, { withFileTypes: true })).sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  if (files.length !== 20 || files.some((entry) => !entry.isFile() || !/^\d{3}a?_[a-z0-9_]+\.sql$/.test(entry.name) ||
    Number(entry.name.slice(0, 3)) < 900)) {
    throw new Error('Port directory must contain exactly 20 regular, numbered SQL files');
  }

  const portable = [];
  const originals = new Set();
  for (const { name } of files) {
    const bodyWithHeader = await readFile(join(portDirectory, name));
    const [heading, original, number, source, port, blank] = bodyWithHeader.toString('utf8').split('\n', 6);
    const originalName = original?.match(new RegExp('^-- Original file: ' + migrations + '/([0-9]{3}a?_[a-z0-9_]+\\.sql)$'))?.[1];
    const originalNumber = originalName?.split('_')[0];
    const portNumber = name.split('_')[0];
    if (heading !== '-- Ported from main. Not applied anywhere yet.' || blank !== '' || !originalName ||
      number !== '-- Original number: ' + originalNumber || source !== '-- Source commit: 3aea9dc7 (main)' ||
      port !== '-- Ported number: ' + portNumber + '. Body below is byte-identical to the original.' ||
      Number(originalNumber.slice(0, 3)) < 8 || Number(originalNumber.slice(0, 3)) > 29 ||
      originalNumber === '009' ||
      name !== String(Number(originalNumber.slice(0, 3)) + 893) + originalName.slice(3) ||
      originals.has(originalName)) {
      throw new Error('Incorrect provenance header: ' + name);
    }
    originals.add(originalName);
    const headerBytes = Buffer.byteLength([heading, original, number, source, port, '', ''].join('\n'));
    const body = bodyWithHeader.subarray(headerBytes);
    if (!body.equals(git('show', sourceCommit + ':' + migrations + '/' + originalName))) {
      throw new Error('SQL differs from source: ' + name);
    }
    const statements = splitStatements(bodyWithHeader.toString('utf8'));
    if (!statements.length) throw new Error('No statements: ' + name);
    portable.push({ name, originalName, originalNumber, statements });
  }
  return { baseline: baseline.map(({ name }) => name).sort(), portable };
}

function report({ database, version, before, after, files, started }) {
  const outcomes = files.flatMap(({ statements }) => statements);
  const clean = files.filter(({ verdict }) => verdict === 'clean').length;
  const failed = outcomes.filter(({ failure }) => failure).length;
  const lines = [
    '# Migration replay report', '',
    '- Design branch commit: ' + designCommit,
    '- Source main commit: ' + sourceCommit,
    '- Scratch database: ' + database,
    '- PostgreSQL: ' + version,
    '- Node.js: ' + process.version,
    '- Started UTC: ' + started, '',
    '## Summary', '',
    '| Ported files | Clean | Failing | Statements applied | Statements failed | Baseline files |',
    '| ---: | ---: | ---: | ---: | ---: | ---: |',
    `| ${files.length} | ${clean} | ${files.length - clean} | ${outcomes.length - failed} | ${failed} | ${before} |`, '',
    `The migration ledger contained **${before}** rows before replay and **${after}** after replay.`, '',
    '| Ported file | Original file | Statements | Verdict | First failure SQLSTATE |',
    '| --- | --- | ---: | --- | --- |',
    ...files.map((file) => `| \`${file.name}\` | \`${file.originalName}\` | ${file.statements.length} | ${file.verdict} | ${file.statements.find((item) => item.failure)?.failure.code ?? '—'} |`),
    '',
  ];
  for (const file of files) {
    lines.push('## ' + file.name, '',
      `Original: \`${file.originalName}\` (${file.originalNumber}), source \`3aea9dc7\`. Verdict: **${file.verdict}**. Statements: ${file.statements.length}.`, '');
    for (const statement of file.statements) {
      const { index, line, text, failure } = statement;
      lines.push(`### Statement ${index} · line ${line} · ${failure ? 'failed' : 'applied'}`, '');
      if (failure) {
        lines.push(`- SQLSTATE: \`${failure.code}\``, '- Message: ' + failure.message);
        if (failure.detail) lines.push('- Detail: ' + failure.detail);
        lines.push('', '\x60\x60\x60sql', text, '\x60\x60\x60', '');
      }
    }
  }
  return lines.join('\n') + '\n';
}

async function main() {
  const started = new Date().toISOString();
  const { baseline, portable } = await guards();
  const adminUrl = process.env.DATABASE_ADMIN_URL;
  if (!adminUrl) throw new Error('DATABASE_ADMIN_URL is required');
  const database = `boat_migration_replay_${designCommit.slice(0, 7)}_${process.pid}_${Date.now()}`;
  const scratchUrl = new URL(adminUrl);
  scratchUrl.pathname = '/' + database;
  const admin = new Client({ connectionString: adminUrl });
  const scratch = new Client({ connectionString: scratchUrl.href });
  let created = false;
  try {
    await admin.connect();
    const { rows: [server] } = await admin.query(`
      SELECT current_setting('server_version') AS version, current_setting('server_version_num')::int AS version_number,
        (SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname = current_user) AS superuser
    `);
    if (!server.superuser || Math.floor(server.version_number / 10000) !== 16) {
      throw new Error('Replay requires an isolated real PostgreSQL 16 server and a superuser');
    }
    await admin.query(`CREATE DATABASE "${database}" TEMPLATE template0`);
    created = true;
    await scratch.connect();
    const identity = await scratch.query('SELECT current_database() AS name');
    if (identity.rows[0].name !== database) throw new Error('Scratch database connection mismatch');
    await admin.query(`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'app_user') THEN
          CREATE ROLE app_user LOGIN NOSUPERUSER NOBYPASSRLS;
        END IF;
      END $$;
    `);
    const run = spawnSync(process.execPath, ['--import', 'tsx', 'src/database/migrate.ts'], {
      cwd: api, env: { ...process.env, DATABASE_ADMIN_URL: scratchUrl.href, BOAT_ALLOW_LEGACY_DEMO_BOOTSTRAP: 'false' },
      stdio: 'inherit',
    });
    if (run.status !== 0) throw run.error ?? new Error('Design migration runner failed');
    const ledger = async () => (await scratch.query('SELECT name FROM schema_migrations ORDER BY name COLLATE "C"')).rows
      .map(({ name }) => name);
    const before = await ledger();
    if (JSON.stringify(before) !== JSON.stringify(baseline)) throw new Error('Incomplete design migration ledger');

    for (const file of portable) {
      for (const statement of file.statements) {
        try {
          await scratch.query(statement.text);
        } catch (error) {
          if (!/^[0-9A-Z]{5}$/.test(error.code ?? '') || /^08|^57P0[123]/.test(error.code)) throw error;
          statement.failure = { code: error.code, message: error.message, detail: error.detail };
        }
      }
      file.verdict = file.statements.some(({ failure }) => failure) ? 'failing' : 'clean';
    }
    const after = await ledger();
    if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('Replay changed the design migration ledger');
    const evidence = report({ database, version: server.version, before: before.length, after: after.length, files: portable, started });
    await mkdir(dirname(reportPath), { recursive: true });
    await writeFile(reportPath, evidence);
    console.log('--- BEGIN MIGRATION REPLAY REPORT ---');
    process.stdout.write(evidence);
    console.log('--- END MIGRATION REPLAY REPORT ---');
    console.log('Report SHA-256: ' + createHash('sha256').update(evidence).digest('hex'));
  } finally {
    try {
      await scratch.end();
    } finally {
      try {
        if (created) await admin.query(`DROP DATABASE "${database}" WITH (FORCE)`);
      } finally {
        await admin.end();
      }
    }
  }
}

await main().catch((error) => {
  console.error('Migration replay failed:', error.message);
  process.exitCode = 1;
});
