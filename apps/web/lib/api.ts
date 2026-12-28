export const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

type SessionIdentity = { sub: string; tid: string };
export type Session = { accessToken: string; refreshToken: string; generation?: string; identity?: SessionIdentity };

export function decodeSessionIdentity(token: string): SessionIdentity | undefined {
  try {
    const payload = token.split('.')[1];
    const claims = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    if (typeof claims?.sub === 'string' && typeof claims?.tid === 'string') {
      return { sub: claims.sub, tid: claims.tid };
    }
  } catch { /* A malformed token has no recovery identity. */ }
}


let memoryAccess:{marker:string;token:string}|null=null;
export function getSession(): Session | null {
  if(typeof window==='undefined')return null;
  try{
    const raw=localStorage.getItem('session');
    const saved=raw?JSON.parse(raw) as Session:null;
    if(!saved||typeof saved.refreshToken!=='string')return null;
    if(saved.refreshToken.startsWith('cookie:')){
      if(saved.accessToken){
        // Scrub any previously persisted short-lived token.
        localStorage.setItem('session',JSON.stringify({...saved,accessToken:undefined}));
      }
      return {...saved,accessToken:memoryAccess?.marker===saved.refreshToken?memoryAccess.token:''};
    }
    return saved;
  }catch{localStorage.removeItem('session');return null;}
}
export function setSession(s:Session|null){
  if(!s){memoryAccess=null;localStorage.removeItem('session');return;}
  const existing=getSession();
  const generation=s.generation??(existing?.refreshToken===s.refreshToken?existing.generation:undefined)??crypto.randomUUID();
  const sameLogin = existing?.generation === generation;
  const identity = s.accessToken ? decodeSessionIdentity(s.accessToken) : (sameLogin ? existing?.identity : undefined);
  if(s.refreshToken.startsWith('cookie:')){
    const {accessToken,...safe}=s;
    if(accessToken)memoryAccess={marker:s.refreshToken,token:accessToken};
    localStorage.setItem('session',JSON.stringify({...safe,generation,identity}));
  }else{
    memoryAccess=null;
    localStorage.setItem('session',JSON.stringify({...s,generation,identity}));
  }
}
let accessBootstrap:{marker:string;promise:Promise<void>}|null=null;
async function ensureAccess():Promise<Session|null>{
  const session=getSession();
  if(!session||session.accessToken||!session.refreshToken.startsWith('cookie:'))return session;
  if(accessBootstrap?.marker!==session.refreshToken){
    const marker=session.refreshToken;
    const promise=(async()=>{
      try{
        const response=await fetch('/api/session/access',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({refreshToken:marker})});
        if(response.ok){
          const data=await response.json();
          if(typeof data.accessToken==='string'&&getSession()?.refreshToken===marker)memoryAccess={marker,token:data.accessToken};
        }
      }catch{/* A protected API call can recover via the normal refresh path. */}
    })().finally(()=>{if(accessBootstrap?.promise===promise)accessBootstrap=null;});
    accessBootstrap={marker,promise};
  }
  await accessBootstrap.promise;
  return getSession();
}
// Browser auth mutations use a fixed same-origin bridge; API clients remain bearer-based.
const sessionActions=new Set(['/auth/login','/auth/register','/auth/accept-invitation','/auth/switch-tenant','/auth/refresh','/auth/logout']);
let pendingRefresh: { token: string; promise: Promise<Session | null> } | null = null;

async function raw(path: string, init: RequestInit, token?: string) {
  const browserSession=typeof window!=='undefined'&&sessionActions.has(path)&&(init.method??'GET').toUpperCase()==='POST';
  return fetch(browserSession?'/api/session/'+path.slice('/auth/'.length):`${API}${path}`, {
    ...(browserSession?{credentials:'same-origin' as const,cache:'no-store' as const}:{}),
    ...init,
    headers: {
      ...(init.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
}

async function refreshSession(previous: Session): Promise<Session | null> {
  const sameLogin = (current: Session | null) =>
    current && previous.generation && current.generation === previous.generation ? current : null;
  const refresh = async () => {
    const current = getSession();
    if (!current || current.refreshToken !== previous.refreshToken) return sameLogin(current)?await ensureAccess():null;

    const response = await raw('/auth/refresh', {
      method: 'POST',
      body: JSON.stringify({ refreshToken: previous.refreshToken }),
    });
    // A sign-in, logout or refresh in another tab may have completed during the request.
    const latest = getSession();
    if (!latest || latest.refreshToken !== previous.refreshToken) return sameLogin(latest)?await ensureAccess():null;
    if (!response.ok) {
      if (response.status === 401) setSession(null);
      return null;
    }
    const payload = await response.json();
    const next = {
      accessToken: payload.accessToken,
      refreshToken: payload.refreshToken,
      generation: previous.generation ?? crypto.randomUUID(),
    };
    if (getSession()?.refreshToken === previous.refreshToken) {
      setSession(next);
      return next;
    }
    return sameLogin(getSession());
  };

  // Refresh tokens rotate once. Coordinate tabs on the same origin before using one.
  return typeof navigator !== 'undefined' && navigator.locks
    ? navigator.locks.request('boat-two-session-refresh', refresh)
    : refresh();
}

export async function api<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  let session = sessionActions.has(path)&&path!=='/auth/switch-tenant'?getSession():await ensureAccess();
  let res = await raw(path, init, session?.accessToken);

  if (res.status === 401 && session && (!sessionActions.has(path)||path==='/auth/switch-tenant') && !init.signal?.aborted) {
    const previous = session;
    if (pendingRefresh?.token !== previous.refreshToken) {
      const promise = refreshSession(previous).finally(() => {
        if (pendingRefresh?.promise === promise) pendingRefresh = null;
      });
      pendingRefresh = { token: previous.refreshToken, promise };
    }
    session = await pendingRefresh.promise;
    if (
      session &&
      (!previous.generation || previous.generation === session.generation) &&
      !init.signal?.aborted &&
      getSession()?.accessToken === session.accessToken
    ) {
      res = await raw(path, init, session.accessToken);
    }
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.message ?? data?.code ?? `HTTP ${res.status}`) as Error & {
      status: number;
      details?: unknown;
    };
    err.status = res.status;
    err.details = data;
    throw err;
  }
  return data as T;
}

/** تنزيل ملف محمي (يحتاج توكن) كـ Blob، مثل وسائط واتساب الواردة */
export async function apiBlob(path: string): Promise<Blob> {
  const session = await ensureAccess();
  let res = await fetch(`${API}${path}`, {
    headers: session ? { Authorization: `Bearer ${session.accessToken}` } : {},
  });
  if(res.status===401&&session){const next=await refreshSession(session);if(next?.accessToken)res=await fetch(`${API}${path}`,{headers:{Authorization:`Bearer ${next.accessToken}`}});}
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.blob();
}
