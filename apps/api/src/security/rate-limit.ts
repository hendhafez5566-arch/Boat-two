import type { RequestHandler } from 'express';
import { bridgeIp } from './auth-bridge';

const minute = 60_000;
const maxBuckets = 50_000;
type Bucket = { count: number; reset: number };

export function rateLimit(now = Date.now, bridgeSecret?: string): RequestHandler {
  const buckets = new Map<string, Bucket>();
  let sweepAt = 0;
  return (req, res, next) => {
    const path = req.path.toLowerCase();
    if (req.method === 'OPTIONS' || path === '/widget.js' || /^\/(?:webhooks(?:\/|$)|billing\/webhook\/?$)/.test(path)) {
      next();
      return;
    }

    const time = now();
    if (time >= sweepAt) {
      for (const [key, bucket] of buckets) if (bucket.reset <= time) buckets.delete(key);
      sweepAt = time + minute;
    }

    function consume(key: string, limit: number): number {
      const previous = buckets.get(key);
      const bucket = previous && previous.reset > time ? previous : { count: 0, reset: time + minute };
      if (bucket.count >= limit || (!previous && buckets.size >= maxBuckets)) {
        return Math.max(1, Math.ceil((bucket.reset - time) / 1000));
      }
      bucket.count++;
      buckets.set(key, bucket);
      return 0;
    }

    const ip = bridgeIp(req, bridgeSecret, time) ?? req.ip ?? req.socket.remoteAddress ?? 'unknown';
    let retry: number;
    if (path.startsWith('/auth/')) {
      retry = consume('auth:' + ip, 10);
    } else if (path.startsWith('/widget/')) {
      let channel = req.path.split('/')[2] ?? '';
      try { channel = decodeURIComponent(channel); } catch { /* Malformed paths fail routing. */ }
      retry = consume('widget-ip:' + ip, 6000);
      if (!retry && req.method === 'POST' && /\/session\/?$/.test(path)) {
        retry = consume('widget-session:' + channel + ':' + ip, 10);
      } else if (!retry && typeof req.query.visitorId === 'string' && /^[a-z0-9_-]{8,64}$/i.test(req.query.visitorId)) {
        // Keep case intact because visitor identifiers are case-sensitive.
        retry = consume('widget-visitor:' + channel + ':' + req.query.visitorId, 120);
      }
    } else {
      retry = consume('default:' + ip, 60);
    }
    if (!retry) {
      next();
      return;
    }
    res.setHeader('Retry-After', String(retry));
    res.status(429).json({ statusCode: 429, message: 'Too many requests' });
  };
}
