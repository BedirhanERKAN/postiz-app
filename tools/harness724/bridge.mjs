import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
function check(ok, code){if(!ok) throw Error(code)}
const sites = new Map([['instagram','https://www.instagram.com/'],['tiktok','https://www.tiktok.com/tiktokstudio/upload']]);
export async function draft(prisma, route){
  for(const key of ['org','id','integration','platform'])check(typeof route[key]==='string'&&route[key].trim(),'INVALID_ROUTE');
  const row=await prisma.post.findFirst({
    where:{integration:{is:{organizationId:route.org,disabled:false,deletedAt:null,providerIdentifier:route.platform}},id:route.id,organizationId:route.org,integrationId:route.integration,state:'DRAFT',deletedAt:null,parentPostId:null,releaseId:null,publishedAt:null},
    select:{id:true,organizationId:true,integrationId:true,state:true,deletedAt:true,parentPostId:true,releaseId:true,publishedAt:true,content:true,image:true,updatedAt:true}
  });
  return plan(row,route);
}
export function plan(p,r){
  for(const f of ['id','org','integration','profile','account','platform'])check(typeof r[f]==='string'&&r[f].trim()===r[f]&&r[f],'INVALID_ROUTE');
  check(p&&p.id===r.id&&p.organizationId===r.org&&p.integrationId===r.integration,'SCOPE');
  check(p.state==='DRAFT'&&p.deletedAt===null&&p.parentPostId===null&&p.releaseId===null&&p.publishedAt===null,'NOT_DRAFT');
  check(sites.has(r.platform),'UNSUPPORTED');
  const media=JSON.parse(p.image||'[]');
  check(Array.isArray(media)&&media.every(m=>typeof m?.path==='string'&&m.path.length),'MEDIA');
  check(typeof p.content==='string'&&(p.content.trim()||media.length),'EMPTY');
  check(r.platform!=='tiktok'||(media.length===1&&/\.mp4$/i.test(media[0].path)),'VIDEO_REQUIRED');
  const job={org:r.org,id:p.id,integration:r.integration,profile:r.profile,account:r.account,platform:r.platform,url:sites.get(r.platform),text:p.content,media:media.map(m=>m.path),revision:p.updatedAt};
  return {...job,key:createHash('sha256').update(JSON.stringify(job)).digest('hex')};
}
// Offline-only rehearsal. No browser transport is installed or accepted.
export function rehearsal(path){
  const db=new DatabaseSync(path);
  db.exec('CREATE TABLE IF NOT EXISTS runs (k TEXT PRIMARY KEY, status TEXT NOT NULL)');
  return {close:()=>db.close(),run(job,fixture){
    const calls=[];
    function tool(name,args){
      calls.push({name,args});
      if(name==='browser_health')return fixture.health;
      check(args.profile===job.profile,'PROFILE');
      if(name==='browser_new_tab')return fixture.tab;
      if(name==='browser_snapshot')return fixture.snapshot;
      throw Error('BLOCKED');
    }
    const health=tool('browser_health',{});
    check(health.status==='ready'&&health.profiles.filter(x=>x===job.profile).length===1,'OFFLINE');
    check(db.prepare("INSERT OR IGNORE INTO runs VALUES (?, 'REVIEW')").run(job.key).changes===1,'DUPLICATE');
    const tab=tool('browser_new_tab',{profile:job.profile,url:job.url,active:false});
    check(tab.owned===true&&Number.isSafeInteger(tab.tabId)&&tab.profile===job.profile,'TAB');
    const page=tool('browser_snapshot',{profile:job.profile,tabId:tab.tabId});
    check(page.profile===job.profile&&page.tabId===tab.tabId&&new URL(page.url).origin===new URL(job.url).origin,'CONTEXT');
    check(page.verifiedAccount===job.account,'ACCOUNT');
    db.prepare("UPDATE runs SET status='AWAITING_APPROVAL' WHERE k=?").run(job.key);
    return {status:'AWAITING_APPROVAL',calls,mediaCount:job.media.length};
  }};
}
