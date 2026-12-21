import type { RequestHandler } from 'express';
import { bridgeIp } from './auth-bridge';

const minute = 60_000;
const loginFailureLimit = 30;
const maxBuckets = 50_000;
type Bucket = { count: number; reset: number };

export function rateLimit(now = Date.now, bridgeSecret?: string): RequestHandler {
  const buckets = new Map<string, Bucket>();
  const pendingLogins = new Map<string, number>();
  let sweepAt = 0;
  return (req, res, next) => {
    const path = req.path.toLowerCase();
    if (req.method === 'OPTIONS' || path === '/widget.js' || /^\/(?:metrics|ops\/status)\/?$/.test(path) || /^\/(?:webhooks(?:\/|$)|billing\/webhook\/?$)/.test(path)) {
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
    if (req.method === 'POST' && /^\/auth\/login\/?$/.test(path)) {
      const key = 'login-failure:' + ip;
      const bucket = buckets.get(key);
      const failures = bucket && bucket.reset > time ? bucket.count : 0;
      const pending = pendingLogins.get(ip) ?? 0;
      if (failures > loginFailureLimit) {
        retry = Math.max(1, Math.ceil(((bucket?.reset ?? time) - time) / 1000));
      } else if (pending >= 10 || (!pending && pendingLogins.size >= maxBuckets)) {
        retry = 1;
      } else {
        if (failures === loginFailureLimit) {
          res.locals.loginFailureRetryAfter = Math.max(1, Math.ceil(((bucket?.reset ?? time) - time) / 1000));
        }
        pendingLogins.set(ip, pending + 1);
        const release = () => {
          res.off('finish', finish);
          res.off('close', release);
          const remaining = (pendingLogins.get(ip) ?? 1) - 1;
          if (remaining) pendingLogins.set(ip, remaining);
          else pendingLogins.delete(ip);
        };
        const finish = () => {
          if (res.statusCode === 401 || res.statusCode === 429) consume(key, loginFailureLimit + 1);
          release();
        };
        res.once('finish', finish);
        res.once('close', release);
        next();
        return;
      }
    } else if (req.method === 'POST' && /^\/auth\/refresh\/?$/.test(path)) {
      retry = consume('auth-refresh:' + ip, 120);
    } else if (req.method === 'POST' && /^\/auth\/register\/?$/.test(path)) {
      retry = consume('auth-register:' + ip, 30);
    } else if (req.method === 'POST' && /^\/auth\/logout\/?$/.test(path)) {
      retry = consume('auth-logout:' + ip, 120);
    } else if (req.method === 'GET' && /^\/auth\/me\/?$/.test(path)) {
      retry = consume('auth-me:' + ip, 120);
    } else if (req.method === 'POST' && /^\/auth\/switch-tenant\/?$/.test(path)) {
      retry = consume('auth-switch-tenant:' + ip, 60);
    } else if (path.startsWith('/auth/')) {
      retry = consume('auth:' + ip, 10);
    } else if (path.startsWith('/widget/')) {
      let channel = req.path.split('/')[2] ?? '';
      try { channel = decodeURIComponent(channel); } catch { /* Malformed paths fail routing. */ }
      retry = consume('widget-ip:' + ip, 6000);
      if (!retry && req.method === 'POST' && /\/session\/?$/.test(path)) {
        retry = consume('widget-session:' + channel + ':' + ip, 60);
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
