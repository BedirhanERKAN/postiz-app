import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {plan,rehearsal} from './bridge.mjs';
const root=resolve(process.argv[2]);
const require=createRequire(resolve(root,'package.json'));
const {createMcpServer}=await import(resolve(root,'server/tools.mjs'));
const {Client}=require('@modelcontextprotocol/sdk/client/index.js');
const {InMemoryTransport}=require('@modelcontextprotocol/sdk/inMemory.js');
const [a,b]=InMemoryTransport.createLinkedPair();
const seen=[];
const health={status:'ready',profiles:['Marka A','Marka B']};
const server=createMcpServer(async(method,args)=>{
  seen.push([method,args.profile]);
  if(method==='health')return health;
  assert.ok(health.profiles.includes(args.profile));
  if(method==='new_tab')return {tabId:42,profile:args.profile,owned:true,url:args.url};
  assert.equal(method,'snapshot');
  return {tabId:args.tabId,profile:args.profile,title:'Offline',text:'Fixture'};
});
const client=new Client({name:'postiz-offline',version:'1.0.0'});
await server.connect(a);await client.connect(b);
const ledger=rehearsal(':memory:');
try{
for(const profile of health.profiles){
 const job=plan({id:'1',organizationId:'org',integrationId:'ig',state:'DRAFT',deletedAt:null,parentPostId:null,releaseId:null,publishedAt:null,content:'Demo'}, {id:'1',org:'org',integration:'ig',profile,account:'@test',platform:'instagram'});
 const {calls}=ledger.run(job,{health,tab:{tabId:42,profile,owned:true},snapshot:{tabId:42,profile,url:job.url,verifiedAccount:'@test'}});
 for(const {name,args} of calls){
 const res=await client.callTool({name,arguments:args});
 assert.ok(!res.isError,JSON.stringify(res.content));
 assert.deepEqual(seen.at(-1),[name.slice(8),args.profile]);
 }
}
assert.equal(seen.length,6);console.log('PASS real Harness MCP server, 6 in-memory calls, 2 synthetic profiles');
}finally{ledger.close();await client.close();await server.close()}
