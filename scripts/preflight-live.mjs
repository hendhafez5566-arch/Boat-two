import { spawn } from 'node:child_process';
import console from 'node:console';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { liveApi } from './live-smoke-support.mjs';

async function run(command, args, captureStderr = false) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', captureStderr ? 'pipe' : 'inherit'] });
    let stdout = '';
    let stderr = '';
    child.stderr?.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    child.on('error', reject);
    child.on('close', (code, signal) => resolve({ code, signal, stdout, stderr }));
  });
}

async function verify(pass) {
  const root = (path) => fileURLToPath(new globalThis.URL(path, import.meta.url));
  const result = await run('bash', [root('./verify-deployment.sh'), process.env.LIVE_API_URL, process.env.LIVE_APP_URL], true);
  if (result.code !== 0) throw new Error((result.stdout + '\n' + result.stderr).split('\n').find((line) => line.startsWith('FAIL ')) || 'verify-deployment.sh failed');
  const { counts, build } = await liveApi()('/ops/status', { headers: { 'x-ops-token': process.env.OPS_TOKEN } });
  if (build?.commit !== process.env.EXPECTED_COMMIT || typeof build?.tag !== 'string' || !counts ||
    !Object.values(counts).every(Number.isFinite) ||
    !['webhooks', 'messaging', 'ai', 'inventory'].every((group) => counts['metrics_group_up_' + group] === 1)) {
    throw new Error('/ops/status did not confirm the expected build and healthy metric groups');
  }
  pass('seven deployment checks and operator status', `commit=${build.commit} tag=${build.tag}`);
}

async function deploymentResult() {
  const lines = [];
  const missing = ['LIVE_API_URL', 'LIVE_APP_URL', 'META_VERIFY_TOKEN', 'OPS_TOKEN', 'EXPECTED_COMMIT', 'EXPECTED_MIGRATION']
    .filter((key) => !process.env[key]?.trim());
  if (missing.length) return [`SKIP Deployment: missing ${missing.join(', ')}`];
  try {
    await verify((label, evidence) => lines.push(`PASS Deployment ${label} ${evidence}`));
    return lines;
  } catch (error) {
    return [`FAIL Deployment: ${error.message}`];
  }
}

const rows = await deploymentResult();
for (const [name, file] of [
  ['Anthropic', 'anthropic-live-smoke.mjs'],
  ['Meta', 'phase8-meta-live-smoke.mjs'],
  ['Stripe', 'phase8-stripe-live-smoke.mjs'],
]) {
  try {
    const result = await run(process.execPath, [fileURLToPath(new globalThis.URL('./' + file, import.meta.url))]);
    const lines = result.stdout.split('\n').filter((line) => /^(PASS|FAIL|SKIP) /.test(line));
    rows.push(...lines);
    if (!lines.length || ((result.code !== 0 || result.signal) && !lines.some((line) => line.startsWith('FAIL ')))) {
      rows.push(`FAIL ${name}: smoke did not complete (exit ${result.code ?? result.signal})`);
    }
  } catch (error) {
    rows.push(`FAIL ${name}: ${error.message}`);
  }
}

console.log('| Status | Check and evidence |');
console.log('| --- | --- |');
for (const row of rows) {
  const separator = row.indexOf(' ');
  console.log(`| ${row.slice(0, separator)} | ${row.slice(separator + 1).replaceAll('|', '\\|')} |`);
}
if (rows.some((row) => row.startsWith('FAIL ')) || rows.every((row) => row.startsWith('SKIP '))) process.exitCode = 1;
