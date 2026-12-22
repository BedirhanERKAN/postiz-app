import test from 'node:test';
import assert from 'node:assert/strict';
import {draft,plan,rehearsal} from './bridge.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const r={id:'1',org:'org',integration:'ig',platform:'instagram',profile:'A',account:'@example'};
const p={id:'1',organizationId:'org',integrationId:'ig',state:'DRAFT',deletedAt:null,parentPostId:null,publishedAt:null,releaseId:null,content:'Merhaba',image:'[{"path":"sample.jpg"}]'};
const j=plan(p,r);
const sample={health:{status:'ready',profiles:['A','B']},tab:{owned:true,profile:'A',tabId:1},snapshot:{profile:'A',verifiedAccount:r.account,url:j.url,tabId:1}};
for(const [name,change] of Object.entries({org:{organizationId:'other'},channel:{integrationId:'other'},queued:{state:'QUEUE'},deleted:{deletedAt:1},published:{releaseId:'2'},thread:{parentPostId:'x'},media:{image:'{}'},empty:{image:null,content:''}}))
test(name,()=>assert.throws(()=>plan({...p,...change},r)));
test('scoped select',async()=>assert.deepEqual(await draft({post:{findFirst:({where})=>{assert.equal(where.organizationId,'org');assert.equal(where.state,'DRAFT');return p}}},r),j));
test('video',()=>{const t={...r,platform:'tiktok'};assert.throws(()=>plan(p,t));assert.equal(plan({...p,image:'[{"path":"test.mp4"}]'},t).media.length,1)});
for(const [name,change] of Object.entries({offline:{health:{status:'offline'}},missing:{health:{status:'ready',profiles:['B']}},foreign:{tab:{...sample.tab,owned:false}},redirect:{snapshot:{...sample.snapshot,url:'https://example.org'}},wrong:{snapshot:{...sample.snapshot,verifiedAccount:'wrong'}},stale:{snapshot:{...sample.snapshot,tabId:2}}}))
test(name,()=>{const b=rehearsal(':memory:');try{assert.throws(()=>b.run(j,{...sample,...change}))}finally{b.close()}});
test('A B routing and restart',()=>{
 const dir=mkdtempSync(join(tmpdir(),'724-'));const file=join(dir,'test.db');let b=rehearsal(file);
 try{for(const profile of ['A','B']){
 const result=b.run(plan(p,{...r,profile}),{...sample,tab:{...sample.tab,profile},snapshot:{...sample.snapshot,profile}});
 assert.equal(result.status,'AWAITING_APPROVAL');assert.deepEqual(result.calls.map(c=>c.args.profile),[undefined,profile,profile]);
 }b.close();b=rehearsal(file);assert.throws(()=>b.run(j,sample),/DUPLICATE/)}finally{b.close();rmSync(dir,{recursive:true})}
});
import {preview} from './preview.mjs';
test('preview omits text and paths',async()=>{
 const result=await preview({post:{findFirst:()=>p}},r);
 assert.equal(result.mediaCount,1);assert.equal(result.status,'OFFLINE_ONLY');assert.doesNotMatch(JSON.stringify(result),/sample|Merhaba/);
});
test('reject missing scope before query',async()=>{await assert.rejects(draft({},{}),/INVALID_ROUTE/)});
