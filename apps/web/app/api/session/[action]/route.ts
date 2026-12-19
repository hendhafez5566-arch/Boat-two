import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import { NextRequest, NextResponse } from 'next/server';

const authActions = new Set(['login', 'register', 'accept-invitation', 'refresh', 'logout', 'switch-tenant']);
const cookieName = 'boat_refresh';
const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'strict' as const,
  path: '/api/session',
};

export async function POST(request: NextRequest, { params }: { params: { action: string } }) {
  const { action } = params;
  if (!authActions.has(action)) return NextResponse.json({ message: 'Not found' }, { status: 404 });
  const origin = request.headers.get('origin');
  const expectedHost = request.headers.get('host');
  if (!expectedHost || (origin !== 'https://' + expectedHost && origin !== 'http://' + expectedHost) || request.headers.get('sec-fetch-site') === 'cross-site') {
    return NextResponse.json({ message: 'Invalid origin' }, { status: 403 });
  }

  const refresh = action === 'refresh' || action === 'logout';
  const token = request.cookies.get(cookieName)?.value;
  if (refresh && !token) return new NextResponse(null, { status: action === 'logout' ? 204 : 401 });

  const authorization = request.headers.get('authorization');
  const api = process.env.API_INTERNAL_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
  const path = '/auth/' + action;
  const ip = request.headers.get('x-boat-verified-peer');
  const secret = process.env.AUTH_BRIDGE_SECRET;
  const forwardedHeaders: Record<string, string> = {};
  if (ip && isIP(ip) && secret && secret.length >= 32) {
    const now = String(Date.now());
    forwardedHeaders['x-boat-client-ip'] = ip;
    forwardedHeaders['x-boat-client-time'] = now;
    forwardedHeaders['x-boat-client-proof'] = createHmac('sha256', secret)
      .update(`POST:${path}:${ip}:${now}`).digest('hex');
  }
  const response = await fetch(api + path, {
    method: 'POST',
    cache: 'no-store',
    redirect: 'error',
    headers: {
      'Content-Type': 'application/json',
      ...forwardedHeaders,
      ...(authorization ? { Authorization: authorization } : {}),
    },
    body: refresh ? JSON.stringify({ refreshToken: token }) : await request.text(),
  }).catch(() => null);
  const headers = { 'Cache-Control': 'no-store' };
  if (action === 'logout') {
    const result = new NextResponse(null, { status: response?.ok ? 204 : response?.status ?? 502, headers });
    result.cookies.set(cookieName, '', { ...cookieOptions, maxAge: 0 });
    return result;
  }

  if (!response) return NextResponse.json({ message: 'Auth service unavailable' }, { status: 502, headers });
  const raw = await response.json().catch(() => ({ message: 'Auth service returned an invalid response' }));
  const { refreshToken, refreshExpiresIn, ...payload } = raw as Record<string, unknown>;
  const result = NextResponse.json(payload, { status: response.status, headers });
  if (response.ok && typeof refreshToken === 'string' && typeof refreshExpiresIn === 'number' && Number.isSafeInteger(refreshExpiresIn) && refreshExpiresIn > 0) {
    result.cookies.set(cookieName, refreshToken, { ...cookieOptions, maxAge: refreshExpiresIn });
  } else if (action === 'refresh' && (response.status === 401 || response.status === 403)) {
    result.cookies.set(cookieName, '', { ...cookieOptions, maxAge: 0 });
  }
  return result;
}
