import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID, createHash } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { hashPassword } from './password';
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
test('account email actions are private, expire, are single use and revoke earlier sessions',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`
   CREATE ROLE app_user;CREATE ROLE boat_platform;
   CREATE TABLE users(id uuid PRIMARY KEY,email text UNIQUE,password_hash text,session_version int NOT NULL DEFAULT 0,disabled_at timestamptz);
   CREATE TABLE refresh_tokens(id uuid PRIMARY KEY,user_id uuid REFERENCES users(id),revoked_at timestamptz);
  `);
  await db.exec(readFileSync('src/database/migrations/124_account_email_actions.sql','utf8'));
  const uid=randomUUID(),session=randomUUID(),email='synthetic@example.test',initial=await hashPassword('synthetic-original'),next=await hashPassword('synthetic-replacement');
  await db.query('INSERT INTO users(id,email,password_hash) VALUES($1,$2,$3)',[uid,email,initial]);
  await db.query('INSERT INTO refresh_tokens(id,user_id) VALUES($1,$2)',[session,uid]);
  const queue=async(kind:string,token:string,address=email)=>{await db.query('SELECT auth_queue_email_action($1,$2,$3,$4,$5)',[address,kind,randomUUID(),hash(token),'synthetic-ciphertext']);};
  const complete=async(kind:string,token:string,password:string|null=null)=>(await db.query<{ok:boolean}>('SELECT auth_consume_email_action($1,$2,$3) AS ok',[kind,hash(token),password])).rows[0].ok;
  await queue('verify','unknown','missing@example.test');
  assert.equal((await db.query('SELECT * FROM account_email_actions')).rows.length,0);
  await queue('verify','expired');await db.exec("UPDATE account_email_actions SET expires_at=now()-interval '1 second'");
  assert.equal(await complete('verify','expired'),false);
  await queue('verify','first');await queue('verify','second');
  assert.equal(await complete('verify','first'),false);
  const claimed=await db.query<{id:string}>('SELECT * FROM auth_claim_email_actions(5)');
  assert.equal(claimed.rows.length,1);
  assert.equal((await db.query('SELECT * FROM auth_claim_email_actions(5)')).rows.length,0);
  await db.query('SELECT auth_finish_email_action($1,true)',[claimed.rows[0].id]);
  assert.equal((await db.query<{payload_enc:string|null}>('SELECT payload_enc FROM account_email_actions')).rows[0].payload_enc,null);
  assert.equal(await complete('reset','second',next),false);
  assert.equal(await complete('verify','second'),true);
  assert.equal(await complete('verify','second'),false);
  await queue('reset','reset');
  assert.equal(await complete('reset','reset',next),true);
  assert.equal(await complete('reset','reset',next),false);
  const u=(await db.query<{password_hash:string;session_version:number;email_verified_at:unknown}>('SELECT * FROM users')).rows[0];
  assert.equal(u.password_hash,next);assert.equal(u.session_version,1);assert.ok(u.email_verified_at);
  assert.ok((await db.query<{revoked_at:unknown}>('SELECT revoked_at FROM refresh_tokens')).rows[0].revoked_at);
  await db.exec('UPDATE users SET disabled_at=now()');
  await queue('reset','disabled');
  assert.equal(await complete('reset','disabled',initial),false);
  await db.exec('SET ROLE app_user');
  await assert.rejects(db.query('SELECT * FROM account_email_actions'),/permission denied/);
 }finally{await db.close();}
});
