import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const cookieName='boat_refresh',accessCookie='boat_access';
const actions=new Set(['login','register','accept-invitation','switch-tenant','refresh','logout','access']);
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
const cookieOptions={httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'strict' as const,path:'/api/session'};
export async function POST(req:NextRequest,{params}:{params:Promise<{action:string}>}){
 const {action}=await params;
 if(!actions.has(action))return json({message:'Not found'},404);
 // Mutations are browser-only, same-origin. Never accept arbitrary proxy paths or forwarded credentials.
 const origin=req.headers.get('origin'),host=req.headers.get('host');
 let trusted=false;try{const source=new URL(origin??'');trusted=source.host===host&&['http:','https:'].includes(source.protocol);}catch{trusted=false;}
 if(!trusted||(req.headers.get('sec-fetch-site')&&req.headers.get('sec-fetch-site')!=='same-origin'))return json({message:'Invalid request origin'},403);
 let body:Record<string,unknown>;
 try{if(Number(req.headers.get('content-length')??0)>16384)return json({message:'Request too large'},413);const value=await req.text();if(value.length>16384)return json({message:'Request too large'},413);body=JSON.parse(value);if(!body||typeof body!=='object'||Array.isArray(body))throw Error();}
 catch{return json({message:'Invalid request'},400);}
 const rotating=action==='refresh'||action==='logout'||action==='access';
 const stored=req.cookies.get(cookieName)?.value??'';
 let marker='';
 if(rotating){
  const presented=body.refreshToken;
  if(typeof presented!=='string')return json({message:'Missing session'},401);
  if(presented.startsWith('cookie:')){
   marker=presented.slice(7);
   const split=stored.indexOf(':');
   if(split<1)return json({message:'Session unavailable'},401);
   if(stored.slice(0,split)!==marker)return json({message:'Session changed; sign in again'},409);
   body={refreshToken:stored.slice(split+1)};
  }else if(/^[0-9a-f]{64}$/.test(presented)){
   // Existing browser sessions migrate on the next successful rotation.
   body={refreshToken:presented};
  }else return json({message:'Invalid session'},401);
 }
 if(action==='access'){
  const cached=req.cookies.get(accessCookie)?.value??'';
  const split=cached.indexOf(':');
  if(!marker||split<1||cached.slice(0,split)!==marker)return json({message:'Access token expired'},401);
  return json({accessToken:cached.slice(split+1)});
 }
 const clear=(res:NextResponse)=>{res.cookies.set(cookieName,'',{...cookieOptions,maxAge:0});res.cookies.set(accessCookie,'',{...cookieOptions,maxAge:0});};
 let base:URL;
 try{base=new URL(process.env.INTERNAL_API_URL??process.env.NEXT_PUBLIC_API_URL??'http://localhost:4000');
  if(base.username||base.password||base.search||base.hash||!['http:','https:'].includes(base.protocol))throw Error();
 }catch{return json({message:'Authentication service unavailable'},503);}
 try{
  const upstream=await fetch(new URL('/auth/'+action,base),{method:'POST',headers:{'Content-Type':'application/json',...(action==='switch-tenant'&&req.headers.get('authorization')?{Authorization:req.headers.get('authorization')!}:{})},body:JSON.stringify(body),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
  if(action==='logout'){
   const res=new NextResponse(null,{status:upstream.ok?204:502,headers:{'Cache-Control':'no-store'}});
   // Never clear a newer cookie merely because a legacy token was revoked.
   if(marker||!stored)clear(res);
   return res;
  }
  const data=await upstream.json().catch(()=>({message:'Authentication service unavailable'}));
  if(!upstream.ok){const res=json(data,upstream.status);if(action==='refresh'&&upstream.status===401&&marker)clear(res);return res;}
  if(typeof data.accessToken!=='string'||typeof data.refreshToken!=='string'||!/^[0-9a-f]{64}$/.test(data.refreshToken))return json({message:'Invalid authentication response'},502);
  const next=randomUUID(),refresh=data.refreshToken;
  const res=json({...data,refreshToken:'cookie:'+next},upstream.status);
  res.cookies.set(cookieName,next+':'+refresh,{...cookieOptions,maxAge:30*86400});
  res.cookies.set(accessCookie,next+':'+data.accessToken,{...cookieOptions,maxAge:Math.max(1,Math.min(3600,Number(data.expiresIn)||900))});
  return res;
 }catch{
  const res=json({message:'Authentication service unavailable'},503);
  if(action==='logout'&&marker)clear(res);
  return res;
 }
}
