export const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

const sessionActions = new Set([
  '/auth/login', '/auth/register', '/auth/accept-invitation',
  '/auth/refresh', '/auth/logout', '/auth/switch-tenant',
]);
let accessToken: string | undefined;
let refreshing: Promise<void> | undefined;
const rateLimitMessage = 'محاولات كتير في وقت قصير. استنى شوية وحاول مرة تانية.';

function raw(path: string, init: RequestInit) {
  const sessionAction = sessionActions.has(path);
  const headers = new Headers(init.headers);
  if (!(init.body instanceof FormData) && init.body !== undefined) headers.set('Content-Type', 'application/json');
  if (accessToken) headers.set('Authorization', 'Bearer ' + accessToken);
  return fetch(sessionAction ? '/api/session/' + path.slice('/auth/'.length) : API + path, {
    ...init,
    headers,
    cache: 'no-store',
  });
}

async function refresh() {
  if (!refreshing) {
    const run = async () => {
      const response = await raw('/auth/refresh', { method: 'POST' });
      if (!response.ok) {
        accessToken = undefined;
        if (response.status === 401 || response.status === 403) window.location.assign('/login');
        throw new Error(response.status === 429 ? rateLimitMessage : `HTTP ${response.status}`);
      }
      const data = await response.json() as { accessToken: string };
      accessToken = data.accessToken;
    };
    refreshing = (async () => {
      if ('locks' in navigator) await navigator.locks.request('boat-refresh', run);
      else await run();
    })().finally(() => { refreshing = undefined; });
  }
  await refreshing;
}

async function request(path: string, init: RequestInit) {
  // Remove credentials persisted by older versions without reusing them.
  if (typeof window !== 'undefined') {
    try { window.localStorage.removeItem('session'); } catch { /* Storage may be disabled. */ }
  }
  if (sessionActions.has(path)) return raw(path, init);
  if (!accessToken) await refresh();
  const attempted = accessToken;
  const response = await raw(path, init);
  if (response.status !== 401 || init.signal?.aborted) return response;
  if (attempted === accessToken) await refresh();
  return raw(path, init);
}

export async function api<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await request(path, init);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(response.status === 429 ? rateLimitMessage : data?.message ?? data?.code ?? `HTTP ${response.status}`) as Error & { details?: unknown };
    error.details = data;
    throw error;
  }
  if (sessionActions.has(path) && typeof data.accessToken === 'string') accessToken = data.accessToken;
  if (path === '/auth/logout') accessToken = undefined;
  return data as T;
}

export async function apiBlob(path: string): Promise<Blob> {
  const response = await request(path, {});
  if (!response.ok) throw new Error(response.status === 429 ? rateLimitMessage : `HTTP ${response.status}`);
  return response.blob();
}
