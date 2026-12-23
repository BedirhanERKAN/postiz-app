// Run on the staging host, never against a public site. No credentials or mutation.
import assert from 'node:assert/strict';
const page='http://postizcloud.localhost:4834';
async function check(port,path,status,options={}) {
  const t=performance.now();
  const r=await fetch('http://127.0.0.1:'+port+path,{...options,redirect:'manual',signal:AbortSignal.timeout(12000)});
  const body=await r.text();
  assert.equal(r.status,status,path);
  console.log(path,status,Math.round(performance.now()-t)+'ms');
  return {body,headers:r.headers};
}
const login=await check(4834,'/auth/login',200);
assert.match(login.body,/Postiz Login/i);
assert.doesNotMatch(login.body,/webpack-hmr|next-devtools/i);
for (const path of ['/launches','/harness724']) {
  const r=await check(4834,path,307);
  assert.match(r.headers.get('location')||'',/\/auth(\?|$|\/)/);
}
assert.equal(JSON.parse((await check(3834,'/auth/can-register',200)).body).register,false);
await check(3834,'/harness724',401);
for (const origin of [page,'http://postiz130.localhost:4734']) {
  const r=await check(3834,'/auth/login',204,{method:'OPTIONS',headers:{Origin:origin,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'content-type'}});
  assert.equal(r.headers.get('access-control-allow-origin'),origin===page?page:null);
}
console.log('Cloud staging checks passed');
