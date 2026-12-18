import { createServer } from 'node:http';
import { BlockList, isIP } from 'node:net';
import process from 'node:process';
import next from 'next';

const trusted = new BlockList();
const entries = (process.env.WEB_TRUST_PROXY_ALLOWLIST ?? '').split(',').map((entry) => entry.trim()).filter(Boolean);
if ((process.env.NODE_ENV === 'production' || process.env.WEB_TRUST_PROXY) && !entries.length) throw new Error('Configure WEB_TRUST_PROXY_ALLOWLIST');
if (process.env.NODE_ENV === 'production' && (process.env.AUTH_BRIDGE_SECRET?.trim().length ?? 0) < 32) {
  throw new Error('Configure AUTH_BRIDGE_SECRET in production');
}
for (const entry of entries) {
  const [address, bits, extra] = entry.split('/');
  const family = isIP(address);
  if (!family || extra !== undefined ||
      (bits !== undefined && (!/^\d+$/.test(bits) || Number(bits) < 1 || Number(bits) > (family === 4 ? 32 : 128)))) {
    throw new Error('WEB_TRUST_PROXY_ALLOWLIST requires IP addresses or CIDR networks with nonzero prefixes');
  }
  const type = family === 4 ? 'ipv4' : 'ipv6';
  if (bits === undefined) trusted.addAddress(address, type);
  else trusted.addSubnet(address, Number(bits), type);
}

const dev = process.argv.includes('--dev');
const port = Number(process.env.PORT || 3000);
const app = next({ dev, hostname: '0.0.0.0', port });
await app.prepare();
const handle = app.getRequestHandler();
createServer((req, res) => {
  const peer = req.socket.remoteAddress ?? '';
  const family = isIP(peer);
  const forwarding = req.headers['x-forwarded-for'];
  delete req.headers['x-boat-verified-peer'];
  if (forwarding !== undefined && (!family || !trusted.check(peer, family === 4 ? 'ipv4' : 'ipv6'))) {
    res.writeHead(400).end('Untrusted forwarding header');
    return;
  }
  const address = typeof forwarding === 'string' ? forwarding.split(',').at(-1)?.trim() : peer;
  if (address && isIP(address)) req.headers['x-boat-verified-peer'] = address;
  void handle(req, res);
}).listen(port, '0.0.0.0');
