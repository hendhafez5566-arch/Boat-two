import { createHmac, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { Request } from 'express';

export function bridgeIp(req: Request, secret: string | undefined, now: number): string | undefined {
  if (!secret || !req.path.toLowerCase().startsWith('/auth/')) return;
  const ip = req.get('x-boat-client-ip') ?? '';
  const timestamp = req.get('x-boat-client-time') ?? '';
  const proof = req.get('x-boat-client-proof') ?? '';
  if (!isIP(ip) || !/^\d{13}$/.test(timestamp) || Math.abs(now - Number(timestamp)) > 30_000 || !/^[a-f0-9]{64}$/.test(proof)) return;
  const expected = createHmac('sha256', secret).update(`${req.method}:${req.path}:${ip}:${timestamp}`).digest();
  if (timingSafeEqual(expected, Buffer.from(proof, 'hex'))) return ip;
}
