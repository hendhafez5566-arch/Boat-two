import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { socialSchema } from './contracts';

test('social drafts preserve campaign metadata, migration is repeatable, and RLS blocks foreign accounts', async () => {
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: 'postgres://test:test@localhost/test',
    REDIS_URL: 'redis://localhost:6379',
    JWT_SECRET: 'test-only-secret-for-local-validation',
    ENCRYPTION_KEY: '0'.repeat(64),
    EXTERNAL_DELIVERY_ENABLED: 'false',
  });
  const { SocialService } = await import('./social.service');
  const { ExternalEffects } = await import('../events/external-effect');
  const { env } = await import('../config/env');
  const originalFetch=globalThis.fetch;
  const pg = new PGlite();
  const tenant = '11111111-1111-4111-8111-111111111111',
    other = '22222222-2222-4222-8222-222222222222';
  const fb = '33333333-3333-4333-8333-333333333333',
    foreign = '44444444-4444-4444-8444-444444444444',
    ig = '55555555-5555-4555-8555-555555555555';
  const migration = readFileSync('src/database/migrations/093_social_post_name.sql', 'utf8');
  let active: { query: (sql: string, args?: unknown[]) => Promise<unknown> } | null = null;
  const wrap = (tx: {
    query: (sql: string, args?: unknown[]) => Promise<{ rows: unknown[]; affectedRows?: number }>;
  }) => ({
    query: async (sql: string, args?: unknown[]) => {
      const r = await tx.query(sql, args);
      return { ...r, rowCount: r.affectedRows || r.rows.length };
    },
  });
  let scope:{id:string;counter:number}|null=null;
  const db = {
    query: (sql:string,args:unknown[]=[])=>pg.query(sql,args),
    effectKey:()=>scope?scope.id+':'+scope.counter++:null,
    eventScope:async<T>(id:string,fn:()=>Promise<T>)=>{scope={id,counter:0};try{return await fn();}finally{scope=null;}},
    detached:(id:string,fn:(c:unknown)=>Promise<unknown>):Promise<unknown>=>db.withTenant(id,fn),
    withTenant: async (id: string, fn: (c: unknown) => Promise<unknown>) => {
      if (active) return fn(active);
      return pg.transaction(async (tx) => {
        await tx.exec('SET LOCAL ROLE app_user');
        await tx.query("SELECT set_config('app.tenant_id',$1,true)", [id]);
        active = wrap(tx);
        try {
          return await fn(active);
        } finally {
          active = null;
        }
      });
    },
  };
  try {
    await pg.exec(`CREATE ROLE app_user NOSUPERUSER NOBYPASSRLS;
      CREATE TABLE channels(id uuid PRIMARY KEY,tenant_id uuid,name text,type text,status text DEFAULT 'active',external_id text DEFAULT 'synthetic',credentials_enc text,deleted_at timestamptz);
      CREATE TABLE social_posts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid,channel_id uuid,kind text,body text,media_urls jsonb,link_url text,status text DEFAULT 'draft',created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now(),scheduled_at timestamptz,lease_until timestamptz,error text,provider_id text);
      CREATE TABLE external_effects(tenant_id uuid,effect_key text,request_hash text,status text,result jsonb,error text,PRIMARY KEY(tenant_id,effect_key));
      ALTER TABLE external_effects ENABLE ROW LEVEL SECURITY; ALTER TABLE external_effects FORCE ROW LEVEL SECURITY;
      CREATE POLICY tenant_policy ON external_effects USING(tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
      GRANT SELECT,INSERT,UPDATE ON external_effects TO app_user;
      CREATE FUNCTION social_post_due(p_limit int) RETURNS TABLE(id uuid,tenant_id uuid) LANGUAGE sql AS $$ SELECT id,tenant_id FROM social_posts WHERE (status='scheduled' AND scheduled_at<=now()) OR (status='sending' AND lease_until<now()) ORDER BY scheduled_at LIMIT p_limit $$;
      ALTER TABLE channels ENABLE ROW LEVEL SECURITY; ALTER TABLE channels FORCE ROW LEVEL SECURITY;
      ALTER TABLE social_posts ENABLE ROW LEVEL SECURITY; ALTER TABLE social_posts FORCE ROW LEVEL SECURITY;
      CREATE POLICY tenant_policy ON channels USING(tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
      CREATE POLICY tenant_policy ON social_posts USING(tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid) WITH CHECK(tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
      GRANT SELECT ON channels TO app_user; GRANT SELECT,INSERT,UPDATE ON social_posts TO app_user;
    `);
    await pg.query(
      "INSERT INTO channels(id,tenant_id,name,type) VALUES($1,$2,'Page','facebook'),($3,$4,'Foreign','facebook'),($5,$2,'IG','instagram')",
      [fb, tenant, foreign, other, ig],
    );
    await pg.exec(migration);
    await pg.exec(`CREATE TABLE tenants(id uuid PRIMARY KEY);
      INSERT INTO tenants(id) VALUES ('${tenant}'), ('${other}');
      CREATE TABLE flows(id uuid PRIMARY KEY,is_component boolean NOT NULL DEFAULT false,
        published_version_id uuid,status text);
      CREATE TABLE flow_versions(id uuid PRIMARY KEY,channel_ids uuid[],graph jsonb);
      GRANT SELECT ON flows,flow_versions TO app_user;
      CREATE TABLE users(id uuid PRIMARY KEY);
      CREATE TABLE contact_channels(contact_id uuid,channel_id uuid,external_id text);
      CREATE TABLE conversations(id uuid,contact_id uuid,channel_id uuid,status text,created_at timestamptz DEFAULT now());
      GRANT SELECT ON contact_channels,conversations TO app_user;
      CREATE TABLE audit_logs(tenant_id uuid,actor_id uuid,action text,resource_type text,resource_id text);
      GRANT INSERT ON audit_logs TO app_user;
      GRANT SELECT, UPDATE ON tenants TO app_user;`);
    await pg.exec(readFileSync('src/database/migrations/132_marketing_comments.sql', 'utf8'));
    await pg.exec(readFileSync('src/database/migrations/133_marketing_ad_drafts.sql', 'utf8'));
    await pg.exec(readFileSync('src/database/migrations/134_marketing_private_replies.sql', 'utf8'));
    await pg.exec(readFileSync('src/database/migrations/135_marketing_lead_scoring.sql', 'utf8'));
    await pg.exec(readFileSync('src/database/migrations/136_marketing_comment_reply_visibility.sql', 'utf8'));
    await pg.exec(readFileSync('src/database/migrations/137_marketing_meta_ad_accounts.sql', 'utf8'));
    await pg.exec(readFileSync('src/database/migrations/013_meta_connections.sql', 'utf8'));
    await pg.exec(readFileSync('src/database/migrations/138_meta_ad_oauth.sql', 'utf8'));
    const limits:Record<string,number> = {};
    const plan = {
      getTenantPlan:async()=>({ features:{},limits }),
      assertWithinLimit:async(_client:unknown,key:string,used:number)=>{
        if (limits[key] !== undefined && limits[key] !== -1 && used >= limits[key])
          throw new Error('test plan quota exhausted: ' + key);
      },
    } as never;
    const service = new SocialService(db as never, {credentials:()=>({pageAccessToken:'synthetic-test-only'})} as never, new ExternalEffects(db as never),plan);
    await pg.query(
      `INSERT INTO marketing_comments(tenant_id,channel_id,provider_comment_id,provider_post_id,body)
      VALUES ($1,$2,'123','124','التفاصيل'),($3,$4,'125','126','Other company')`,
      [tenant, fb, other, foreign],
    );
    const { MarketingCommentsService } = await import('../messaging/marketing-comments.service');
    const marketing = new MarketingCommentsService(db as never, { credentials:()=>({pageAccessToken:'synthetic-test-only'}) } as never, new ExternalEffects(db as never),plan);
    const visibleComments = await marketing.comments(tenant, { page: 1, channelType: 'facebook' });
    assert.deepEqual(visibleComments.items.map(row => row.body), ['التفاصيل']);
    assert.equal((await marketing.comments(tenant, { page: 1, channelType: 'instagram' })).items.length, 0);
    assert.deepEqual((await marketing.comments(other, { page: 1 })).items.map(row => row.body), ['Other company']);
    await assert.rejects(
      () => marketing.replyToComment(tenant, tenant, visibleComments.items[0].id, 'Thanks'),
      /disabled/,
    );
    const { MarketingAdsController } = await import('./marketing-ads.controller');
    const ads = new MarketingAdsController(db as never,plan);
    const actor = { user:{ tenantId:tenant,userId:tenant } } as never;
    const otherActor = { user:{ tenantId:other,userId:other } } as never;
    const { MarketingLeadScoringController, scoreLead } = await import('./marketing-lead-scoring.controller');
    const scoring = new MarketingLeadScoringController(db as never,plan);
    const scoringRules = [
      {kind:'tag' as const,key:'ready to order',points:30},
      {kind:'minimum' as const,key:'budget',value:100,points:20},
    ];
    assert.equal(scoreLead({tags:['ready to order'],lifecycle:'lead',attributes:{budget:'150'}},scoringRules).score,50);
    assert.equal(scoreLead({tags:[],lifecycle:'lead',attributes:{budget:'  '}},scoringRules).score,0);
    await scoring.save(actor,{revision:0,threshold:50,rules:scoringRules});
    await assert.rejects(()=>scoring.save(actor,{revision:0,threshold:50,rules:[]}),/settings changed/);
    assert.equal((await scoring.get(actor)).revision,1);
    assert.equal((await scoring.get(otherActor)).revision,0);
    const ad = {
      name:'Umrah WhatsApp draft',body:'Ask for departure dates',country:'EG',audience:'Egypt travelers',
      currency:'EGP',totalBudgetMinor:250000,startDate:'2027-01-02',endDate:'2027-01-05',facebookChannelId:fb,
    };
    const adDraft = await ads.create(actor,ad);
    assert.equal((await ads.list(actor))[0].total_budget_minor,250000);
    assert.equal((await ads.list(otherActor)).length,0);
    await assert.rejects(() => ads.update(otherActor,adDraft.id,{...ad,facebookChannelId:foreign}), /Ad draft not found/);
    await assert.rejects(() => ads.create(actor,{...ad,facebookChannelId:foreign}), /selected channel is unavailable/);
    const input = socialSchema.parse({
      name: '  Campaign  ',
      format: 'multimedia',
      channelId: fb,
      kind: 'carousel',
      body: 'Text',
      mediaUrls: ['https://example.test/one.png', 'https://example.test/two.png'],
    });
    const saved = await service.save(tenant, input);
    assert.equal(saved.name, 'Campaign');
    assert.equal(saved.format, 'multimedia');
    assert.equal(saved.status, 'draft');
    await pg.exec(migration); // A new multimedia carousel must keep its explicit category.
    const listed = await service.list(tenant);
    assert.equal(listed.length, 1);
    assert.equal(listed[0].format, 'multimedia');
    const edited = await service.save(tenant, { ...input, name: 'Changed' }, saved.id);
    assert.equal(edited.name, 'Changed');
    const legacyEdit = await service.save(
      tenant,
      { ...input, name: undefined, format: undefined },
      saved.id,
    );
    assert.equal(legacyEdit.name, 'Changed');
    assert.equal(legacyEdit.format, 'multimedia');
    await assert.rejects(service.save(other, input), /Choose a Facebook/);
    await assert.rejects(
      service.save(tenant, { ...input, channelId: foreign }),
      /Choose a Facebook/,
    );
    await assert.rejects(
      service.save(tenant, socialSchema.parse({ channelId: ig, kind: 'text', body: 'No image' })),
      /Instagram publishing requires/,
    );
    await pg.query("UPDATE social_posts SET status='failed' WHERE id=$1", [saved.id]);
    const retry = await service.retry(tenant, saved.id);
    assert.equal(retry.name, 'Changed');
    assert.equal(retry.format, 'multimedia');
    assert.equal(retry.status, 'draft');
    await assert.rejects(service.save(tenant, input, saved.id), /Only a draft/);
    const legacy = await service.save(
      tenant,
      socialSchema.parse({
        channelId: fb,
        kind: 'cta',
        body: 'CTA',
        linkUrl: 'https://example.test',
      }),
    );
    assert.equal(legacy.format, 'cta');
    assert.equal(socialSchema.safeParse({ ...input, name: 'a'.repeat(121) }).success, false);
    assert.equal(socialSchema.safeParse({ ...input, format: 'invented' }).success, false);
    assert.equal(socialSchema.safeParse({ ...input, format: 'cta' }).success, false);
    const batch = await service.saveBatch(tenant, [
      { ...input, name: 'One group', body: 'Facebook caption' },
      { ...input, channelId: ig, name: 'One group', body: 'Instagram caption' },
    ]);
    assert.deepEqual(batch.map(post => post.body), ['Facebook caption', 'Instagram caption']);
    await assert.rejects(() => service.saveBatch(tenant, [input, input]), /only once/);
    await assert.rejects(
      () => service.saveBatch(tenant, [{ ...input, name: 'Atomic rollback' }, { ...input, channelId: foreign }]),
      /Choose a Facebook/,
    );
    assert.equal((await service.index(tenant, { q: 'Atomic rollback', page: 1, limit: 10 })).total, 0);
    const usage = await service.usage(tenant);
    limits.social_posts_per_month = usage.social_posts_per_month.used;
    await assert.rejects(() => service.save(tenant,input), /test plan quota exhausted/);
    delete limits.social_posts_per_month;

    // Search all stored records, not just the legacy latest 200; escape SQL wildcard characters.
    const older=await service.save(tenant,socialSchema.parse({channelId:fb,format:'multimedia',kind:'text',name:'Literal_% older',body:'Searchable'}));
    await pg.query("INSERT INTO social_posts(tenant_id,channel_id,kind,body,media_urls,name,format) SELECT $1,$2,'text','Bulk draft','[]','Newer '||n,'multimedia' FROM generate_series(1,205) n",[tenant,fb]);
    await pg.query("UPDATE social_posts SET created_at=now()-interval '1 day' WHERE id=$1",[older.id]);
    const index=await service.index(tenant,{format:'multimedia',q:'Literal_%',page:1,limit:10});
    assert.equal(index.total,1);assert.equal(index.items[0].id,older.id);
    const page2=await service.index(tenant,{format:'multimedia',q:'Newer ',page:2,limit:10});
    assert.equal(page2.total,205);assert.equal(page2.items.length,10);
    assert.equal((await service.index(other,{q:'Literal_%',page:1,limit:10})).total,0);
    await assert.rejects(()=>service.detail(other,older.id),/Post not found/);
    assert.equal(socialSchema.safeParse({...input,mediaUrls:['https://example.test/a.png','https://example.test/a.png']}).success,false);
    assert.equal(socialSchema.safeParse({...input,body:'   '}).success,false);
    assert.equal(socialSchema.safeParse({channelId:fb,kind:'cta',body:'test',linkUrl:'javascript:alert(1)'}).success,false);
    await assert.rejects(()=>service.queue(tenant,older.id,new Date(Date.now()+60000).toISOString()),/disabled/);
    // Provider is an in-process fake, never a real network call. Exercise the real worker and effect ledger.
    const requests:{url:string;body:Record<string,unknown>|null}[]=[];let readiness=0;
    globalThis.fetch=async(url,options)=>{assert.match(String(url),/^https:\/\/graph.facebook.com\/v21\.0\//);const body=options?.body?JSON.parse(String(options.body)):null;requests.push({url:String(url),body});if(body?.message==='Ambiguous fixture')throw Error('Synthetic lost response');if(String(url).includes('fields=status_code'))return new Response(JSON.stringify({status_code:readiness++===0?'IN_PROGRESS':'FINISHED'}));return new Response(JSON.stringify({id:'fake-'+requests.length}));};
    env.EXTERNAL_DELIVERY_ENABLED='true';
    env.META_APP_ID = '4242';
    env.META_APP_SECRET = 'test-only-secret';
    const socialFetch = globalThis.fetch;
    const {MarketingMetaAdsController}=await import('./marketing-meta-ads.controller');
    const {CryptoService}=await import('../messaging/crypto.service');
    const metaAds=new MarketingMetaAdsController(db as never,new CryptoService(),plan);
    const syntheticToken='fake-only-meta-account-token';
    let mutations=0;
    globalThis.fetch=async (input,options)=>{
      const url=new URL(String(input));
      if(url.pathname.endsWith('/debug_token'))return Response.json({data:{app_id:'4242',is_valid:true,scopes:['ads_read','ads_management']}});
      if(url.pathname.endsWith('/me/adaccounts'))return Response.json({data:[
        {account_id:'700',name:'Synthetic account',currency:'EGP',user_tasks:['ADVERTISE']},
        {account_id:'799',name:'Read only',currency:'EGP',user_tasks:['ANALYZE']},
      ]});
      if(url.pathname.endsWith('/act_700'))return Response.json({account_id:'700',name:'Synthetic account',currency:'EGP',user_tasks:['ADVERTISE']});
      if(url.pathname.endsWith('/act_700/ads'))return Response.json({
        data:[{id:url.searchParams.has('after')?'702':'701',name:'Synthetic ad',effective_status:'PAUSED'}],
        ...(!url.searchParams.has('after')&&{paging:{next:'https://unused.invalid',cursors:{after:'cursor-1'}}}),
      });
      if(url.pathname.endsWith('/act_700/insights'))return Response.json({data:[{ad_id:'701',spend:'0',impressions:'10'}]});
      if(url.pathname.endsWith('/701')&&options?.method==='GET')return Response.json({id:'701',account_id:'700'});
      if(url.pathname.endsWith('/701')&&options?.method==='POST'){mutations++;return Response.json({success:true});}
      throw Error('Unexpected mock provider request');
    };
    const linked=await metaAds.connect(actor,{accountId:'700',token:syntheticToken});
    const listing=await metaAds.list(actor);
    assert.equal(listing.accounts.length,1);
    assert.ok(!JSON.stringify(listing).includes(syntheticToken));
    assert.equal((await metaAds.list(otherActor)).accounts.length,0);
    await assert.rejects(()=>metaAds.objects(otherActor,linked.id,{}),/not found/);
    const firstAds=await metaAds.objects(actor,linked.id,{});
    assert.equal(firstAds.items[0].id,'701');
    assert.equal((await metaAds.objects(actor,linked.id,{after:firstAds.nextCursor})).items[0].id,'702');
    const adInsights=await metaAds.insights(actor,linked.id);
    assert.equal(adInsights.items[0].spend,'0');
    assert.equal(adInsights.items[0].reach,null);
    env.EXTERNAL_DELIVERY_ENABLED='false';
    await assert.rejects(()=>metaAds.status(actor,linked.id,'701',{status:'ACTIVE',confirm:true}),/disabled/);
    env.EXTERNAL_DELIVERY_ENABLED='true';
    await metaAds.status(actor,linked.id,'701',{status:'PAUSED',confirm:true});
    assert.equal(mutations,1);
    assert.equal((await metaAds.health(actor,linked.id)).canManage,true);
    await assert.rejects(()=>metaAds.disconnect(otherActor,linked.id),/not found/);
    await metaAds.disconnect(actor,linked.id);
    assert.equal((await metaAds.list(actor)).accounts.length,0);
    const signer = tenant;
    await pg.query('INSERT INTO users(id) VALUES($1)',[signer]);
    const session = (await pg.query<{id:string}>(
      "INSERT INTO meta_connections(tenant_id,user_id,state_hash,kind,consumed,assets_enc) VALUES($1,$2,'fixture','ads',true,$3) RETURNING id",
      [tenant,signer,new CryptoService().encrypt({ token:syntheticToken })],
    )).rows[0];
    assert.equal((await metaAds.oauthAccounts(otherActor)).sessionId,null);
    const available = await metaAds.oauthAccounts(actor);
    assert.deepEqual(available.items.map(item=>item.id),['700']);
    assert.ok(!JSON.stringify(available).includes(syntheticToken));
    const reconnected = await metaAds.oauthAttach(actor,{sessionId:session.id,accountId:'700'});
    assert.equal(reconnected.id,linked.id);
    await assert.rejects(()=>metaAds.oauthAttach(actor,{sessionId:session.id,accountId:'700'}),/expired/);
    const { findMetaAdRoutes } = await import('../flows/meta-ad-routing');
    const { parseWhatsApp } = await import('../messaging/webhook-parsers');
    const routes = new Map<string,string>();
    for (const ad of ['701','702','703']) {
      const flowId = (await pg.query<{id:string}>(
        `WITH version AS (
          INSERT INTO flow_versions VALUES(gen_random_uuid(),ARRAY[$1::uuid],'{}') RETURNING id
        ) INSERT INTO flows(id,published_version_id,status)
           SELECT gen_random_uuid(),id,'published' FROM version RETURNING id`, [fb],
      )).rows[0].id;
      await pg.query('INSERT INTO marketing_meta_ad_routes VALUES($1,$2,$3,$4)',[tenant,linked.id,ad,flowId]);
      routes.set(ad,flowId);
    }
    const inbound = parseWhatsApp({ entry:[{ changes:[{ value:{
      metadata:{phone_number_id:'600'},
      messages:[...routes.keys()].map(id=>({from:'15555550123',id:'msg-'+id,type:'text',
        text:{body:'Hello'},referral:{ source_id:id,source_type:'ad' }})),
    } }] }] });
    await db.withTenant(tenant,async c=>{
      for (const event of inbound) {
        assert.equal(event.kind,'message');
        if(event.kind!=='message') continue;
        assert.equal(event.externalChannelId,'600');
        const id=event.content.metaAdReferral?.adId;
        assert.ok(id);
        assert.equal((await findMetaAdRoutes(c as never,tenant,id,fb))[0]?.flow_id,routes.get(id));
        assert.equal((await findMetaAdRoutes(c as never,tenant,id,ig)).length,0);
      }
    });
    await db.withTenant(other,async c=>{
      assert.equal((await findMetaAdRoutes(c as never,other,'701',fb)).length,0);
    });
    globalThis.fetch=socialFetch;
    let automaticReplies = 0;
    globalThis.fetch = async (url,options) => {
      if (String(url).includes('/debug_token')) return new Response(JSON.stringify({
        data: { app_id:'4242',is_valid:true,scopes:['pages_manage_engagement'] },
      }));
      if (String(url).endsWith('/800_801/comments')) {
        assert.deepEqual(JSON.parse(String(options?.body)),{message:'أهلًا، إليك التفاصيل'});
        automaticReplies++;
        return new Response(JSON.stringify({id:'800_999'}));
      }
      return socialFetch(url,options);
    };
    let privateSends=0;
    await pg.query("UPDATE channels SET external_id='800' WHERE id=$1",[fb]);
    const publicProvider = globalThis.fetch;
    globalThis.fetch = async (url,options)=>{
      if (String(url).includes('/debug_token')) return new Response(JSON.stringify({
        data:{app_id:'4242',is_valid:true,scopes:['pages_messaging','pages_manage_engagement','pages_read_engagement']},
      }));
      if (String(url).includes('/800/published_posts?')) return new Response(JSON.stringify({
        data:[{id:String(url).includes('after=post-cursor')?'800_810':'800_809',message:'Published outside Bot Two'}],
        paging:{next:'https://unused.invalid',cursors:{after:'post-cursor'}},
      }));
      if (/\/(123|800_810)\?fields=created_time$/.test(String(url))) return new Response(JSON.stringify({created_time:new Date(Date.now()-1000).toISOString()}));
      if (String(url).endsWith('/800/messages')) {
        assert.deepEqual(JSON.parse(String(options?.body)),{recipient:{comment_id:privateSends===0?'123':'800_810'},message:{text:'Thanks'}});
        privateSends++;
        return new Response(JSON.stringify({message_id:'message-1',recipient_id:'3201'}));
      }
      return publicProvider(url,options);
    };
    const postPage=await marketing.providerPosts(tenant,fb);
    assert.deepEqual(postPage.items,[{id:'800_809',label:'Published outside Bot Two'}]);
    assert.equal((await marketing.providerPosts(tenant,fb,postPage.nextCursor??undefined)).items[0].id,'800_810');
    await assert.rejects(()=>marketing.providerPosts(other,fb),/active Facebook/);
    const commentId = visibleComments.items[0].id;
    await assert.rejects(()=>marketing.replyPrivately(other,other,commentId,'Thanks'),/unavailable/);
    await marketing.replyPrivately(tenant,tenant,commentId,'Thanks');
    await assert.rejects(()=>marketing.replyPrivately(tenant,tenant,commentId,'Thanks'),/already has/);
    assert.equal(privateSends,1);
    const afterPrivate=await marketing.comments(tenant,{page:1});
    assert.ok(afterPrivate.items[0].private_reply_at);
    assert.equal(afterPrivate.items[0].conversation_id,null);
    const rule = await marketing.saveRule(tenant,tenant,{
      channelId:fb,name:'Umrah',providerPostId:'800_800',keywords:['التفاصيل'],exclusions:['بدون رد'],
      reply:'أهلًا، إليك التفاصيل',enabled:true,
    });
    assert.ok(rule.id);
    const channel = { id:fb,tenant_id:tenant,type:'facebook' as const,name:'Page',status:'active' as const,credentials_enc:null,settings:{} };
    const event = {
      kind:'comment' as const,channelType:'facebook' as const,externalChannelId:'800',
      externalCommentId:'800_801',externalPostId:'800_800',authorId:'123456',text:'التَّفاصيل؟',
    };
    await marketing.receive(channel,event);
    await marketing.receive(channel,event);
    await marketing.receive(channel,{...event,externalCommentId:'800_802'});
    await marketing.receive(channel,{...event,externalCommentId:'800_803',authorId:'98765',text:'التفاصيل بدون رد'});
    assert.equal(automaticReplies,1);
    const execution = await marketing.comments(tenant,{page:1,automatedOnly:'true'});
    assert.deepEqual(execution.items.map(row=>row.automation_status),['sent']);
    const date = new Date().toISOString().slice(0,10);
    const analytics = await service.analytics(tenant,{from:date,until:date,channel:'facebook'});
    assert.equal(analytics.rows[0].comments,4);
    assert.equal(analytics.rows[0].automaticReplies,1);
    assert.equal((await service.analytics(other,{from:date,until:date})).rows[0].automaticReplies,0);
    await marketing.saveRule(tenant,tenant,{
      channelId:fb,name:'Private reply',providerPostId:'800_809',keywords:[],exclusions:[],
      reply:'Thanks',enabled:true,replyVisibility:'private',
    });
    const privateEvent={...event,externalCommentId:'800_810',externalPostId:'800_809',authorId:'987654'};
    await marketing.receive(channel,privateEvent);
    await marketing.receive(channel,privateEvent);
    await marketing.receive(channel,{...privateEvent,externalCommentId:'800_811'});
    assert.equal(privateSends,2);
    const deliveryLog=await marketing.comments(tenant,{page:1,automatedOnly:'true'});
    assert.equal(deliveryLog.items.filter(row=>row.automation_status==='sent'&&row.private_reply_at).length,1);
    await pg.query("UPDATE channels SET external_id='synthetic' WHERE id=$1",[fb]);
    globalThis.fetch = socialFetch;
    const scheduledAt = new Date(Date.now() + 60_000);
    await service.queue(tenant, older.id, scheduledAt.toISOString());
    const range = {
      q: 'Literal_%',
      from: scheduledAt.toISOString(),
      until: new Date(scheduledAt.getTime() + 86_400_000).toISOString(),
      page: 1,
      limit: 10,
    };
    const calendar = await service.index(tenant, { ...range, channelType: 'facebook' });
    assert.deepEqual(calendar.items.map(post => post.id), [older.id]);
    assert.equal(calendar.total, 1);
    assert.equal((await service.index(tenant, { ...range, channelType: 'instagram' })).total, 0);
    assert.equal((await service.index(other, range)).total, 0);
    const preceding = { ...range, from: new Date().toISOString(), until: range.from };
    assert.equal((await service.index(tenant, preceding)).total, 0);
    const updated = await service.save(tenant,{ ...input,name:'Literal_% older',body:'Scheduled caption' },older.id);
    assert.equal(updated.status,'scheduled');
    assert.equal(new Date(updated.scheduled_at).toISOString(),scheduledAt.toISOString());
    const copied=await service.copy(tenant,older.id);
    assert.equal(copied.status,'draft');
    assert.equal(copied.scheduled_at,null);
    assert.equal((await service.cancel(tenant,older.id)).status,'draft');
    assert.equal((await service.index(tenant, range)).total, 0);
    await assert.rejects(()=>service.cancel(tenant,older.id),/Only a scheduled/);
    const carousel=await service.save(tenant,{...input,name:'Worker carousel'});
    await service.queue(tenant,carousel.id,new Date().toISOString());await service.tick();
    assert.equal((await service.detail(tenant,carousel.id)).status,'published');
    assert.ok(requests.some(r=>Array.isArray(r.body?.attached_media)&&r.body.attached_media.length===2));
    const reel=await service.save(tenant,socialSchema.parse({channelId:ig,kind:'video',body:'Synthetic reel',mediaUrls:['https://example.test/reel.mp4']}));
    await service.queue(tenant,reel.id,new Date().toISOString());await service.tick();
    assert.equal((await service.detail(tenant,reel.id)).status,'scheduled');
    await assert.rejects(()=>service.cancel(tenant,reel.id),/Only a scheduled/);
    await pg.query('UPDATE social_posts SET scheduled_at=now() WHERE id=$1',[reel.id]);await service.tick();
    assert.equal((await service.detail(tenant,reel.id)).status,'published');
    assert.equal(requests.filter(r=>r.body?.media_type==='REELS').length,1);assert.equal(requests.filter(r=>r.url.endsWith('/media_publish')).length,1);
    const ambiguous=await service.save(tenant,socialSchema.parse({channelId:fb,kind:'text',body:'Ambiguous fixture'}));
    await service.queue(tenant,ambiguous.id,new Date().toISOString());await service.tick();
    assert.equal((await service.detail(tenant,ambiguous.id)).status,'ambiguous');const attempts=requests.length;await service.tick();assert.equal(requests.length,attempts);
    assert.equal((await service.retry(tenant,ambiguous.id)).status,'draft');assert.equal(requests.length,attempts);

  } finally {
    globalThis.fetch=originalFetch;env.EXTERNAL_DELIVERY_ENABLED='false';
    await pg.close();
  }
});
