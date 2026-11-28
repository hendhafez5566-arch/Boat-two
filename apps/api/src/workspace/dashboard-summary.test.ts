import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import type { PoolClient } from 'pg';
import { dashboardSummary } from './dashboard-summary';

test('dashboard uses the company local calendar, including local midnight',async()=>{
  const db=new PGlite(),c=db as unknown as PoolClient;
  try{
    await db.exec(`
      CREATE TABLE tenants(settings jsonb);
      INSERT INTO tenants VALUES ('{"timezone":"Africa/Cairo"}');
      CREATE TABLE channels(id text,tenant_id text,type text);
      INSERT INTO channels VALUES ('web','tenant','web');
      CREATE TABLE contact_channels(contact_id text,channel_id text,tenant_id text,created_at timestamptz);
      INSERT INTO contact_channels VALUES ('a','web','tenant','2026-11-27 22:30:00+00'),('b','web','tenant','2026-11-27 21:30:00+00');
      CREATE TABLE consent_history(contact_id text,channel_id text,tenant_id text,status text,created_at timestamptz);
      INSERT INTO consent_history VALUES ('a','web','tenant','opted_out','2026-11-27 22:45:00+00');
      CREATE TABLE ai_settings(enabled boolean);
      CREATE TABLE ai_agents(provider_id text,tenant_id text,enabled boolean);
      CREATE TABLE ai_providers(id text,tenant_id text,enabled boolean);
      CREATE TABLE knowledge_sources(id text,tenant_id text,archived_at timestamptz);
      CREATE TABLE knowledge_jobs(source_id text,tenant_id text,status text,updated_at timestamptz);
      CREATE TABLE users(id text,full_name text);
      INSERT INTO users VALUES ('owner','Synthetic owner');
    `);
    const asOf=new Date('2026-11-27T23:00:00Z');
    const local=await dashboardSummary(c,'all','owner',false,asOf);
    assert.equal(local.timezone,'Africa/Cairo');
    assert.equal(local.growth.length,30);
    assert.deepEqual(local.growth.at(-1),{day:'2026-11-28',gain:1,drop:1});
    assert.deepEqual(local.growth.at(-2),{day:'2026-11-27',gain:1,drop:0});
    await db.exec("UPDATE tenants SET settings='{\"timezone\":\"Invalid/Timezone\"}'");
    const utc=await dashboardSummary(c,'all','owner',false,asOf);
    assert.equal(utc.timezone,'UTC');
    assert.deepEqual(utc.growth.at(-1),{day:'2026-11-27',gain:2,drop:1});
  }finally{await db.close();}
});
