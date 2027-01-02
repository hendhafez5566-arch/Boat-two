import { PlansService } from '../plans/plans.service';
import { marketingCounter, marketingUsage } from '../plans/marketing-usage';
import {BadRequestException,ForbiddenException,Injectable,OnModuleDestroy,OnModuleInit} from '@nestjs/common';
import {DatabaseService} from '../database/database.service';
import {ChannelsService} from '../messaging/channels.service';
import {ExternalEffects} from '../events/external-effect';
import {GRAPH,graphPost,ProviderError} from '../messaging/adapters/adapter';
import {env} from '../config/env';
import {assertOwnedUpload} from '../inbox/files/owned-upload';
import {socialSchema} from './contracts';
import {z} from 'zod';
class MediaNotReady extends Error {}
@Injectable()
export class SocialService implements OnModuleInit,OnModuleDestroy {
 private timer?:NodeJS.Timeout;private running=false;
 constructor(private db:DatabaseService,private channels:ChannelsService,private effects:ExternalEffects,private plans:PlansService){}
 usage(tenant: string) {
  return this.db.withTenant(tenant, async c => marketingUsage(c,(await this.plans.getTenantPlan(c)).limits));
 }
 analytics(tenant: string, range: { from: string; until: string; channel?: 'facebook' | 'instagram' }) {
  return this.db.withTenant(tenant, async c => {
   const plan = await this.plans.getTenantPlan(c);
   if (plan.features.social_reports === false) throw new ForbiddenException('Marketing reports are disabled in this plan');
   const result = await c.query<{
    day: string; channel: 'facebook' | 'instagram'; published: number;
    scheduled: number; comments: number; automaticReplies: number;
   }>(
    `WITH activity AS (
      SELECT ch.type::text AS channel, p.updated_at AS at, 'published' AS kind
      FROM social_posts p JOIN channels ch ON ch.id=p.channel_id WHERE p.status='published'
      UNION ALL
      SELECT ch.type::text, p.scheduled_at, 'scheduled'
      FROM social_posts p JOIN channels ch ON ch.id=p.channel_id WHERE p.status='scheduled'
      UNION ALL
      SELECT ch.type::text, mc.created_at, 'comment'
      FROM marketing_comments mc JOIN channels ch ON ch.id=mc.channel_id
      UNION ALL
      SELECT ch.type::text, mc.replied_at, 'automatic'
      FROM marketing_comments mc JOIN channels ch ON ch.id=mc.channel_id WHERE mc.automation_status='sent'
    )
    SELECT (at AT TIME ZONE 'UTC')::date::text AS day,channel,
      count(*) FILTER (WHERE kind='published')::int AS published,
      count(*) FILTER (WHERE kind='scheduled')::int AS scheduled,
      count(*) FILTER (WHERE kind='comment')::int AS comments,
      count(*) FILTER (WHERE kind='automatic')::int AS "automaticReplies"
    FROM activity WHERE at >= $1::date::timestamp AT TIME ZONE 'UTC'
      AND at < ($2::date + 1)::timestamp AT TIME ZONE 'UTC'
      AND ($3::text IS NULL OR channel=$3)
    GROUP BY 1,2 ORDER BY 1,2`,
    [range.from,range.until,range.channel ?? null],
   );
   return { rows: result.rows };
  });
 }
 list(tenant:string){return this.db.withTenant(tenant,async c=>(await c.query('SELECT p.*,ch.name AS channel_name,ch.type AS channel_type FROM social_posts p JOIN channels ch ON ch.id=p.channel_id ORDER BY p.created_at DESC LIMIT 200')).rows);}
 index(tenant:string,q:{from?:string;until?:string;channelType?:string;format?:string;kind?:string;channelId?:string;status?:string;q:string;page:number;limit:number}){
  return this.db.withTenant(tenant,async c=>{
   const params:unknown[]=[];const conditions:string[]=[];
   const add=(sql:string,value:unknown)=>{params.push(value);conditions.push(sql.replaceAll('?',String(params.length)));};
   if(q.from)add('p.scheduled_at >= $?',q.from);
   if(q.until)add('p.scheduled_at < $?',q.until);
   if(q.channelType)add('ch.type=$?',q.channelType);
   if(q.format)add('p.format=$?',q.format);
   if(q.channelId)add('p.channel_id=$?',q.channelId);
   if(q.status)add('p.status=$?',q.status);
   if(q.kind==='link')conditions.push("p.kind='text' AND p.link_url IS NOT NULL");
   else if(q.kind==='text')conditions.push("p.kind='text' AND p.link_url IS NULL");
   else if(q.kind)add('p.kind=$?',q.kind);
   if(q.q)add("(p.name ILIKE $? OR p.body ILIKE $? OR p.id::text ILIKE $?)",'%'+q.q.replace(/[\\%_]/g,v=>'\\'+v)+'%');
   const where=conditions.length?' WHERE '+conditions.join(' AND '):'';
   const source=' FROM social_posts p JOIN channels ch ON ch.id=p.channel_id';
   const total=Number((await c.query('SELECT count(*)::int AS n'+source+where,params)).rows[0].n);
   const items=(await c.query('SELECT p.*,ch.name AS channel_name,ch.type AS channel_type'+source+where+' ORDER BY '+(q.from?'p.scheduled_at,p.id':'p.created_at DESC,p.id')+' LIMIT $'+(params.length+1)+' OFFSET $'+(params.length+2),[...params,q.limit,(q.page-1)*q.limit])).rows;
   const counts=(await c.query('SELECT format,status,count(*)::int AS count FROM social_posts GROUP BY format,status')).rows;
   return {items,total,counts,page:q.page,limit:q.limit,publishingEnabled:env.EXTERNAL_DELIVERY_ENABLED==='true'};
  });
 }
 detail(tenant:string,id:string){return this.db.withTenant(tenant,async c=>{const p=(await c.query('SELECT p.*,ch.name AS channel_name,ch.type AS channel_type FROM social_posts p JOIN channels ch ON ch.id=p.channel_id WHERE p.id=$1',[id])).rows[0];if(!p)throw new BadRequestException('Post not found');return p;});}
 cancel(tenant:string,id:string){return this.db.withTenant(tenant,async c=>{const row=(await c.query("UPDATE social_posts SET status='draft',scheduled_at=NULL,lease_until=NULL,error=NULL,updated_at=now() WHERE id=$1 AND status='scheduled' AND lease_until IS NULL AND NOT EXISTS (SELECT 1 FROM external_effects e WHERE e.effect_key LIKE 'social:'||social_posts.id::text||':%') RETURNING *",[id])).rows[0];if(!row)throw new BadRequestException('Only a scheduled post that has not started can be returned to draft');return row;});}
 save(tenant:string,input:z.infer<typeof socialSchema>,id?:string){return this.db.withTenant(tenant,async c=>{const channel=(await c.query("SELECT type,status FROM channels WHERE id=$1 AND deleted_at IS NULL AND type IN('facebook','instagram')",[input.channelId])).rows[0];if(!channel)throw new BadRequestException('Choose a Facebook page or Instagram professional account');if(channel.type==='instagram'&&['text','cta'].includes(input.kind))throw new BadRequestException('Instagram publishing requires image, video or carousel');for(const url of input.mediaUrls)await assertOwnedUpload(c,url);if(id){const r=await c.query(`UPDATE social_posts SET channel_id=$2,kind=$3,body=$4,media_urls=$5,link_url=$6,name=COALESCE($7,name),format=COALESCE($8,CASE WHEN kind<>$3 THEN CASE WHEN $3='cta' THEN 'cta' WHEN $3='carousel' THEN 'carousel' ELSE 'multimedia' END ELSE format END),updated_at=now() WHERE id=$1 AND (status='draft' OR (status='scheduled' AND $9='active'
 AND scheduled_at>clock_timestamp() AND lease_until IS NULL AND NOT EXISTS
 (SELECT 1 FROM external_effects e WHERE e.effect_key LIKE 'social:'||social_posts.id::text||':%'))) RETURNING *`,[id,input.channelId,input.kind,input.body,JSON.stringify(input.mediaUrls),input.linkUrl??null,input.name??null,input.format??null,channel.status]);if(!r.rowCount)throw new BadRequestException('Only a draft or an unstarted future scheduled post can be edited');return r.rows[0];}await c.query('SELECT id FROM tenants FOR NO KEY UPDATE');
 await this.plans.assertWithinLimit(c,'social_posts_per_month',await marketingCounter(c,'social_posts_per_month'));
 return(await c.query('INSERT INTO social_posts(tenant_id,channel_id,kind,body,media_urls,link_url,name,format) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',[tenant,input.channelId,input.kind,input.body,JSON.stringify(input.mediaUrls),input.linkUrl??null,input.name??'',input.format??(input.kind==='cta'?'cta':input.kind==='carousel'?'carousel':'multimedia')])).rows[0];});}
 async saveBatch(tenant: string, inputs: z.infer<typeof socialSchema>[]) {
  if (new Set(inputs.map(input => input.channelId)).size !== inputs.length)
    throw new BadRequestException('Choose each account only once');
  return this.db.withTenant(tenant, async () => {
   const posts = [];
   for (const input of inputs) posts.push(await this.save(tenant, input));
   return posts;
  });
 }
 async preview(tenant:string,id:string){const post=await this.db.withTenant(tenant,async c=>(await c.query('SELECT p.*,ch.type FROM social_posts p JOIN channels ch ON ch.id=p.channel_id WHERE p.id=$1',[id])).rows[0]);if(!post)throw new BadRequestException('Post not found');return{mock:true,published:false,provider:post.type,kind:post.kind,body:post.body,media:post.media_urls,link:post.link_url,steps:post.type==='instagram'?['Create media container(s)','Publish container']:post.kind==='carousel'?['Upload unpublished media','Create attached-media post']:['Create page post']};}
 async queue(tenant:string,id:string,scheduledAt:string,immediate=false){if(env.EXTERNAL_DELIVERY_ENABLED!=='true')throw new BadRequestException('External publishing disabled by operator');return this.db.withTenant(tenant,async c=>{
 await c.query('SELECT id FROM tenants FOR NO KEY UPDATE');
 if(!immediate)await this.plans.assertWithinLimit(c,'social_scheduled_posts',await marketingCounter(c,'social_scheduled_posts'));
 const r=await c.query("UPDATE social_posts SET status='scheduled',scheduled_at=$2,updated_at=now() WHERE id=$1 AND status='draft' AND EXISTS (SELECT 1 FROM channels ch WHERE ch.id=social_posts.channel_id AND ch.deleted_at IS NULL AND ch.status='active') RETURNING id,status,scheduled_at",[id,scheduledAt]);if(!r.rowCount)throw new BadRequestException('Only a draft on an active account can be queued');return r.rows[0];});}
 async copy(tenant: string,id: string) {
  return this.db.withTenant(tenant,async c=>{
   const post=(await c.query("SELECT * FROM social_posts WHERE id=$1 AND status IN ('draft','scheduled','published')",[id])).rows[0];
   if(!post)throw new BadRequestException('Post unavailable to copy');
   return this.save(tenant,{
    channelId:post.channel_id,name:post.name,format:post.format,body:post.body,kind:post.kind,
    mediaUrls:post.media_urls,linkUrl:post.link_url??undefined,
   });
  });
 }
 async retry(tenant:string,id:string){return this.db.withTenant(tenant,async c=>{const p=(await c.query("SELECT * FROM social_posts WHERE id=$1 AND status IN('failed','ambiguous')",[id])).rows[0];if(!p)throw new BadRequestException('Only a failed or reconciled ambiguous post can be copied');return this.save(tenant,{name:p.name??'',format:p.format,channelId:p.channel_id,kind:p.kind,body:p.body,mediaUrls:p.media_urls,linkUrl:p.link_url??undefined});});}
 onModuleInit(){if(process.env.NODE_ENV!=='test'){this.timer=setInterval(()=>void this.tick().catch(()=>undefined),5000);this.timer.unref();}}
 onModuleDestroy(){if(this.timer)clearInterval(this.timer);}
 async tick(){if(this.running||env.EXTERNAL_DELIVERY_ENABLED!=='true')return;this.running=true;try{const jobs=await this.db.query('SELECT * FROM social_post_due(10)');for(const job of jobs.rows){
 const post=await this.db.withTenant(job.tenant_id,async c=>{const p=(await c.query('SELECT p.*,ch.type,ch.external_id,ch.credentials_enc,ch.status AS channel_status FROM social_posts p JOIN channels ch ON ch.id=p.channel_id WHERE p.id=$1 FOR UPDATE OF p SKIP LOCKED',[job.id])).rows[0];if(!p)return null;if(p.status==='sending'){if(new Date(p.lease_until)>new Date())return null;await c.query("UPDATE social_posts SET status='ambiguous',error='Send lease expired; reconcile provider before retry',updated_at=now() WHERE id=$1",[p.id]);return null;}if(p.status!=='scheduled'||new Date(p.scheduled_at)>new Date())return null;if(p.channel_status!=='active'){await c.query("UPDATE social_posts SET status='failed',error='Channel disabled',updated_at=now() WHERE id=$1",[p.id]);return null;}await c.query("UPDATE social_posts SET status='sending',lease_until=now()+interval '5 minutes',updated_at=now() WHERE id=$1",[p.id]);return p;});if(!post)continue;
 try{const credentials=this.channels.credentials(post);const token=credentials.pageAccessToken;const base=post.external_id;const request=(path:string,body:unknown)=>this.effects.execute(job.tenant_id,{path,body},()=>graphPost(`${GRAPH}/${path}`,token,body));
 const published=await this.db.eventScope('social:'+post.id,async()=>{
  if(post.type==='instagram'){
   const urls:string[]=post.media_urls;let container:Record<string,unknown>;
   if(post.kind==='carousel'){const children:string[]=[];for(const url of urls){const child=await request(`${base}/media`,{image_url:url,is_carousel_item:true});children.push(String(child.id));}container=await request(`${base}/media`,{media_type:'CAROUSEL',children:children.join(','),caption:post.body});}
   else container=await request(`${base}/media`,post.kind==='video'?{media_type:'REELS',video_url:urls[0],caption:post.body}:{image_url:urls[0],caption:post.body});
   if(!container.id)throw new Error('Provider returned no media container');
   const readiness=await fetch(`${GRAPH}/${container.id}?fields=status_code`,{headers:{Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(10000)});if(!readiness.ok)throw new ProviderError('Cannot verify media readiness',readiness.status);const state=await readiness.json() as {status_code?:string};if(state.status_code==='IN_PROGRESS')throw new MediaNotReady();if(state.status_code&&state.status_code!=='FINISHED')throw new ProviderError('Media processing failed',400);
   return request(`${base}/media_publish`,{creation_id:container.id});
  }
  if(post.kind==='image')return request(`${base}/photos`,{url:post.media_urls[0],caption:post.body});
  if(post.kind==='video')return request(`${base}/videos`,{file_url:post.media_urls[0],description:post.body});
  if(post.kind==='carousel'){const attached=[];for(const url of post.media_urls){const image=await request(`${base}/photos`,{url,published:false});attached.push({media_fbid:image.id});}return request(`${base}/feed`,{message:post.body,attached_media:attached});}
  return request(`${base}/feed`,{message:post.body,...(post.link_url?{link:post.link_url,...(post.kind==='cta'?{call_to_action:{type:'LEARN_MORE',value:{link:post.link_url}}}:{})}:{})});
 });
 if(!published.id)throw new Error('Provider returned no published post ID');await this.db.withTenant(job.tenant_id,c=>c.query("UPDATE social_posts SET status='published',provider_id=$2,error=NULL,lease_until=NULL,updated_at=now() WHERE id=$1",[post.id,String(published.id)]));
 }catch(e){if(e instanceof MediaNotReady){await this.db.withTenant(job.tenant_id,c=>c.query("UPDATE social_posts SET status='scheduled',scheduled_at=now()+interval '30 seconds',lease_until=NULL,updated_at=now() WHERE id=$1",[post.id]));continue;}await this.db.withTenant(job.tenant_id,c=>c.query('UPDATE social_posts SET status=$2,error=$3,lease_until=NULL,updated_at=now() WHERE id=$1',[post.id,e instanceof ProviderError&&e.status<500?'failed':'ambiguous',e instanceof ProviderError?`Provider rejected request (${e.status}); review permissions or processing readiness`:'Outcome unknown; reconcile with provider before retry']));}
 }}finally{this.running=false;}}
}
