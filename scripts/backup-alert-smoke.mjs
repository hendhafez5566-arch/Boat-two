import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import process from 'node:process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const [certificate, privateKey] = process.argv.slice(2);
const received = [];
const server = createServer({ cert: await readFile(certificate), key: await readFile(privateKey) }, (req, res) => {
  let data = '';
  req.on('data', (chunk) => { data += chunk; });
  req.on('end', () => {
    received.push(new globalThis.URLSearchParams(data).get('unit'));
    res.writeHead(204);
    res.end();
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
try {
  for (const unit of ['boat-backup', 'boat-backup-freshness']) {
    const definition = await readFile('deploy/systemd/' + unit + '.service', 'utf8');
    assert.ok(definition.includes('OnFailure=boat-backup-alert@' + unit + '.service'));
    await run('scripts/backup-alert.sh', [unit], { env: {
      ...process.env,
      CURL_CA_BUNDLE: certificate,
      BACKUP_ALERT_URL: 'https://127.0.0.1:' + server.address().port + '/alert',
    } });
  }
  assert.deepEqual(received, ['boat-backup.service', 'boat-backup-freshness.service']);
} finally {
  server.close();
}
