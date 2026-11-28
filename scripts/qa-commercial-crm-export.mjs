import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {assertLocalAcceptance} from './acceptance-local.mjs';
assertLocalAcceptance();
const {chromium}=createRequire(import.meta.url)(process.env.BOAT_PLAYWRIGHT_MODULE||'playwright');
const base='http://localhost:4000',web='http://localhost:3000';
async function api(path,token,body,method=body?'POST':'GET'){
 const r=await fetch(base+path,{method,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})});
 const d=await r.json();assert.ok(r.ok,path+' '+r.status+' '+JSON.stringify(d).slice(0,180));return d;
}
const account=await api('/auth/register',null,{email:randomUUID()+'@example.test',password:'Synthetic-'+randomUUID(),fullName:'CRM QA Owner',workspaceName:'Synthetic CRM QA'});
const token=account.accessToken;
await api('/channels',token,{type:'web',name:'QA channel'});
await api('/workspace/onboarding/complete',token,{});
await api('/crm/contacts',token,{name:'Export matching synthetic',email:'matching@example.test',attributes:{region:'test'}});
await api('/crm/contacts',token,{name:'Unrelated synthetic'});
const browser=await chromium.launch({executablePath:process.env.BOAT_CHROMIUM||'/usr/bin/google-chrome',args:['--no-sandbox']});
try{
 const context=await browser.newContext({viewport:{width:1366,height:936}});
 await context.addInitScript(s=>{localStorage.setItem('session',JSON.stringify(s));localStorage.setItem('boat-language','en');},account);
 const page=await context.newPage();
 await page.goto(web+'/dashboard/crm');
 await page.getByRole('button',{name:'Manage',exact:true}).click();
 await page.getByRole('button',{name:'Export CSV',exact:true}).click();
 const dialog=page.getByRole('dialog');
 await dialog.getByRole('button',{name:'Background export',exact:true}).waitFor();
 const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/crm/jobs'&&r.request().method()==='POST');
 await dialog.getByRole('button',{name:'Background export',exact:true}).click();
 const submitted=await response;assert.ok(submitted.ok());const job=await submitted.json();
 assert.ok(job.id);assert.equal(job.total,2);
 await page.getByRole('heading',{name:'Contact import and export jobs',exact:true}).waitFor();
 console.log('PASS manager background export creates an actual snapshot job');
 await context.close();
}finally{await browser.close();}
