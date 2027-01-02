import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FlowActionsService } from './flow-actions.service';

type Dependencies = ConstructorParameters<typeof FlowActionsService>;
type FakeDb = {
  withTenant: <T>(tenant: string, fn: (client: { query: (sql: string, params: string[]) => Promise<{ rowCount?: number; rows: object[] }> }) => Promise<T>) => Promise<T>;
};

test('durable action receipts deduplicate events, reject changed replays and isolate tenants', async () => {
  const receipts = new Map<string,string>(); const updates:string[]=[];
  const db: FakeDb={ withTenant:async(tenant,fn)=>fn({query:async(sql:string,p:string[])=>{
    if(sql.startsWith('INSERT INTO flow_action_receipts')) {const key=tenant+':'+p[1];if(receipts.has(key))return{rowCount:0,rows:[]};receipts.set(key,p[2]);return{rowCount:1,rows:[{}]};}
    if(sql.startsWith('SELECT request_hash'))return{rows:[{request_hash:receipts.get(tenant+':'+p[0])}]};
    if(sql.startsWith('UPDATE contacts'))updates.push(tenant);
    return{rowCount:1,rows:[{}]};
  }}) };
  const service=new FlowActionsService(db as unknown as Dependencies[0],{} as unknown as Dependencies[1],{} as unknown as Dependencies[2],{} as unknown as Dependencies[3]);
  const scope={tenantId:'tenant-a',conversationId:'conv',contactId:'contact',eventId:'inbound-1'};
  const action={type:'set_field' as const,key:'interest',value:'umrah'};
  await service.execute(scope,action,'node:option:button:0');await service.execute(scope,action,'node:option:button:0');
  assert.deepEqual(updates,['tenant-a']);
  await assert.rejects(service.execute(scope,{...action,value:'changed'},'node:option:button:0'),/replay changed/);
  await service.execute({...scope,tenantId:'tenant-b'},action,'node:option:button:0');assert.deepEqual(updates,['tenant-a','tenant-b']);
  await assert.rejects(service.execute({...scope,eventId:undefined},action,'x'),/event ID/);
});

test('department assignments reject missing tenant membership before changing conversations',async()=>{
  let changed=false;
  const db: FakeDb={withTenant:async(_,fn)=>fn({query:async(sql:string)=>{if(sql.startsWith('UPDATE'))changed=true;return{rowCount:0,rows:[]};}})};
  const service=new FlowActionsService(db as unknown as Dependencies[0],{} as unknown as Dependencies[1],{} as unknown as Dependencies[2],{emit:()=>{}} as unknown as Dependencies[3]);
  await assert.rejects(service.assign({tenantId:'a',contactId:'c',conversationId:'cv'},{departmentId:'other-tenant-department'}),/Department unavailable/);
  assert.equal(changed,false);
});
