import { BadRequestException, Body, Controller, Get, Header, HttpCode, Injectable, OnModuleDestroy, OnModuleInit, Post, Req, ServiceUnavailableException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Request } from 'express';
import { z } from 'zod';
import { env } from '../config/env';
import { DatabaseService } from '../database/database.service';
import { CryptoService } from '../messaging/crypto.service';
import { safeHttpRequest } from '../flows/http-safe';
import { parse } from '../common/zod';
import { Public } from './decorators';
import { AuthRateLimit } from './auth-rate-limit';
import { hashPassword } from './password';
type Kind='verify'|'reset';
const digest=(token:string)=>createHash('sha256').update(token).digest('hex');
export function accountEmailReady(){
 return env.EXTERNAL_DELIVERY_ENABLED==='true'&&env.EMAIL_DELIVERY_ENABLED==='true'&&!!env.EMAIL_GATEWAY_URL&&!!env.EMAIL_GATEWAY_TOKEN&&new URL(env.APP_URL).protocol==='https:';
}
@Injectable()
export class AccountEmail implements OnModuleInit,OnModuleDestroy{
 private timer?:NodeJS.Timeout;
 private busy=false;
 constructor(private db:DatabaseService,private crypto:CryptoService){}
 async queue(email:string,kind:Kind,language:'ar'|'en'){
  if(!accountEmailReady())throw new ServiceUnavailableException('Account email is unavailable');
  const token=randomBytes(32).toString('base64url');
  await this.db.query('SELECT auth_queue_email_action($1,$2,$3,$4,$5)',[email,kind,randomUUID(),digest(token),this.crypto.encrypt({token,language})]);
 }
 async consume(kind:Kind,token:string,password?:string){
  const next=kind==='reset'?await hashPassword(password!):null;
  const result=await this.db.query<{ok:boolean}>('SELECT auth_consume_email_action($1,$2,$3) AS ok',[kind,digest(token),next]);
  if(!result.rows[0]?.ok)throw new BadRequestException('Account link is invalid or expired');
  return {completed:true};
 }
 onModuleInit(){
  if(process.env.NODE_ENV!=='test'){
   this.timer=setInterval(()=>{void this.tick().catch(()=>{});},10000);this.timer.unref();
  }
 }
 onModuleDestroy(){if(this.timer)clearInterval(this.timer);}
 async tick(){
  if(this.busy)return;this.busy=true;
  try{
   await this.db.query('SELECT auth_prune_email_actions()');
   if(!accountEmailReady())return;
   const jobs=await this.db.query<{id:string;email:string;kind:Kind;payload_enc:string}>('SELECT * FROM auth_claim_email_actions(5)');
   for(const job of jobs.rows){
    let accepted=false;
    try{
     const {token,language}=this.crypto.decrypt<{token:string;language:'ar'|'en'}>(job.payload_enc);
     const url=new URL('/account-email',env.APP_URL);
     url.hash=new URLSearchParams({kind:job.kind,token}).toString();
     const ar=language==='ar',reset=job.kind==='reset';
     const subject=reset?(ar?'إعادة تعيين كلمة المرور':'Reset your password'):(ar?'تأكيد البريد الإلكتروني':'Verify your email address');
     const text=subject+'\n'+url.toString()+'\n'+(ar?'الرابط صالح لمدة 30 دقيقة. تجاهل الرسالة إذا لم تطلبها.':'This link expires in 30 minutes. Ignore this message if you did not request it.');
     const response=await safeHttpRequest({method:'POST',url:env.EMAIL_GATEWAY_URL!,headers:{Authorization:'Bearer '+env.EMAIL_GATEWAY_TOKEN,'Content-Type':'application/json','Idempotency-Key':'boat-account-'+job.id},body:JSON.stringify({to:job.email,subject,text,reference:{jobId:job.id,kind:'account_email'}}),timeoutMs:10000});
     accepted=response.ok&&z.object({accepted:z.literal(true),id:z.string().min(1).max(255)}).safeParse(response.body).success;
    }catch{/* Uncertain delivery is not replayed. User can request a fresh link. */}
    await this.db.query('SELECT auth_finish_email_action($1,$2)',[job.id,accepted]);
   }
  }finally{this.busy=false;}
 }
}
const kind=z.enum(['verify','reset']),token=z.string().regex(/^[A-Za-z0-9_-]{43}$/);
@Controller('auth/account-email')
export class AccountEmailController{
 constructor(private mail:AccountEmail,private limits:AuthRateLimit){}
 @Public() @Get('status') @Header('Cache-Control','no-store')
 status(){return {available:accountEmailReady()};}
 @Public() @Post('request') @HttpCode(202)
 async request(@Req() req:Request,@Body() body:unknown){
  const input=parse(z.object({email:z.string().trim().email().max(254),kind,language:z.enum(['ar','en']).default('ar')}).strict(),body);
  await this.limits.consume('account-email:'+input.kind,input.email,req,3);
  await this.mail.queue(input.email,input.kind,input.language);
  return {accepted:true};
 }
 @Public() @Post('complete') @HttpCode(200)
 async complete(@Req() req:Request,@Body() body:unknown){
  const input=parse(z.discriminatedUnion('kind',[z.object({kind:z.literal('verify'),token}).strict(),z.object({kind:z.literal('reset'),token,password:z.string().min(8).max(128)}).strict()]),body);
  await this.limits.consume('account-email-complete',input.token,req,5);
  return this.mail.consume(input.kind,input.token,input.kind==='reset'?input.password:undefined);
 }
}
