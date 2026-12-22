import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {newer,latest,download,updater} from './updater.mjs';

const tag='0.4.0', redirect=()=>Response.redirect('https://github.com/mahorinpa/codex-capsule/releases/tag/v'+tag);
test('only stable, newer releases from this repo',async()=>{
  assert.ok(newer('0.10.0','0.9.9'));
  for(const v of ['0.3.9','0.3.8','1.0.0-rc','../file'])assert.ok(!newer(v,'0.3.9'));
  await assert.rejects(latest(()=>Response.redirect('https://example.org/tag/v1.0.0')));
  await assert.rejects(download('0.3.9',redirect),/releaseChanged/);
});
test('verify asset filename, digest and download host',async()=>{
  const data=Buffer.from('fixture');
  const sha=createHash('sha256').update(data).digest('hex');
  const serve=(url)=>url.endsWith('/latest')?redirect():url.endsWith('.sha256')?
    new Response(sha+'  codex-capsule-'+tag+'-windows-x64.zip'):new Response(data);
  assert.deepEqual(await download(tag,serve),data);
  await assert.rejects(download(tag,url=>url.endsWith('.zip')?new Response('broken'):serve(url)),/archive/);
  await assert.rejects(download(tag,url=>url.endsWith('.zip')?Response.redirect('https://example.org'):serve(url)),/redirect/);
});
test('manual check, opt-out, dismissal, duplicate clicks and failures',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'capsule-check-'));
  t.after(()=>rmSync(dir,{force:true,recursive:true}));
  let checks=0,applied=0;
  const opts={dir,current:'0.3.9',installed:true,check:async()=>{checks++;return tag;},
    fetchZip:async()=>Buffer.alloc(1),apply:async()=>{applied++;throw Object.assign(new Error(),{reason:'archive'});}};
  const u=updater(opts);
  await u.action({type:'auto'});
  assert.equal(u.read().state.update.latestVersion,tag);
  assert.equal(applied,0);
  await u.action({type:'install',version:'1.0.0'});
  assert.equal(applied,0);
  await Promise.all([1,2].map(()=>u.action({type:'install',version:tag})));
  assert.equal(applied,1);
  assert.equal(u.read().state.install.reason,'archive');
  await u.action({type:'dismiss'});
  assert.ok(!updater(opts).read().state.update);
  await u.action({type:'toggleNotify',enabled:false});
  const v=updater(opts);
  await v.action({type:'auto'});
  assert.equal(checks,1);
  await v.action({type:'check'});
  assert.equal(checks,2);
  assert.equal(v.read().state.update.latestVersion,tag);
});

import {releaseCheck} from './updater.mjs';
function clockFixture(t,options={}) {
  const dir=mkdtempSync(join(tmpdir(),'capsule-clock-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  let time=1800000000000;
  const opts={dir,now:()=>time,current:'0.3.10',installed:true,...options};
  const make=()=>updater(opts);
  return {make,advance:ms=>time+=ms,opts};
}
test('background failures persist 5/15/30 minute deadlines and resume six-hour checks',async t=>{
  let count=0;
  const {make,advance}=clockFixture(t,{check:async()=>{if(++count<=3)throw Error('offline');return tag;}});
  let u=make();
  for(const minutes of [5,15,30]){
    await u.action({type:'auto'});
    const {lastCheck,nextCheck,lastError}=u.read().state;
    assert.equal(lastError,'network');assert.equal(nextCheck-lastCheck,minutes*60000);
    advance(minutes*60000-1);
    u=make();await u.action({type:'auto'});assert.equal(u.read().state.lastCheck,lastCheck);
    advance(1);
  }
  await u.action({type:'auto'});assert.equal(u.read().state.update.latestVersion,tag);
  advance(21600000-1);await u.action({type:'auto'});assert.equal(count,4);
  advance(1);await u.action({type:'auto'});assert.equal(count,5);
});
test('network recovery retries once and concurrent clicks join the same request',async t=>{
  let calls=0;
  const {make,advance}=clockFixture(t,{check:async()=>{if(++calls===1)throw Error();return tag;}});
  const u=make();await u.action({type:'auto'});advance(6000);
  await Promise.all(['online','check','online'].map(type=>u.action({type})));
  assert.equal(calls,2);assert.equal(u.read().state.update.latestVersion,tag);
  await u.action({type:'toggleNotify',enabled:false});
  advance(21600000);await u.action({type:'auto'});assert.equal(calls,2);
});
test('API, Atom fallback, latest redirect and draft exclusion',async()=>{
  const api=await releaseCheck('0.3.10',async()=>Response.json({tag_name:'v0.3.11'}))();
  assert.equal(api.latestVersion,'0.3.11');
  const query=releaseCheck('0.3.10',async url=>url.endsWith('.atom') ?
    new Response('<feed><entry><link href="https://github.com/mahorinpa/codex-capsule/releases/tag/v0.3.11"/></entry></feed>'):new Response('',{status:503}));
  assert.equal((await query()).latestVersion,'0.3.11');
  const fallback=releaseCheck('0.3.10',async url=>url.startsWith('https://github.com/')&&url.endsWith('/latest')?redirect():new Response('',{status:503}));
  assert.equal((await fallback()).latestVersion,tag);
  await assert.rejects(releaseCheck('0.3.10',async()=>Response.json({tag_name:'v1.0.0',draft:true}))(),/invalidRelease/);
});
test('Retry-After survives restart and manual or online triggers',async t=>{
  const {make,advance,opts}=clockFixture(t);
  let calls=0;
  opts.check=releaseCheck(opts.current,async url=>{
    if(url.endsWith('.atom'))throw Error();
    calls++;return new Response('',{status:429,headers:{'Retry-After':'90'}});
  },opts.now);
  let u=make();await u.action({type:'auto'});assert.equal(u.read().state.lastError,'rateLimit');
  advance(89999);u=make();await u.action({type:'online'});await u.action({type:'check'});assert.equal(calls,1);
  advance(1);await u.action({type:'auto'});assert.equal(calls,2);
});
test('retry transient asset failures only, never retry corrupt archives or apply twice',async t=>{
  let calls=0,applies=0;const waits=[];
  const {make,opts}=clockFixture(t,{check:async()=>tag,sleep:async ms=>waits.push(ms),
    fetchZip:async()=>{if(++calls<3)throw new TypeError('network');return Buffer.alloc(1);},
    apply:async()=>{applies++;}});
  const run=async()=>{const u=make();await u.action({type:'check'});await u.action({type:'install',version:tag});return u.read().state.install;};
  assert.equal((await run()).status,'updated');assert.deepEqual(waits,[1500,5000]);assert.equal(applies,1);
  opts.fetchZip=async()=>{calls++;throw Object.assign(Error(),{reason:'archive'});};
  assert.equal((await run()).reason,'archive');assert.equal(calls,4);assert.equal(applies,1);
});

test('hot update replaces the v0.3.10 dictionary for all locales',async()=>{
  const {getPresentationScript}=await import('../agy-capsule/agy_capsule/ui.mjs');
  const {runInNewContext}=await import('node:vm');
  const ctx={__agyCapsulePresentation:{version:118}};
  runInNewContext(getPresentationScript(),ctx);
  ctx.__agyCapsulePresentation={version:ctx.__agyCapsulePresentation.version};
  runInNewContext(getPresentationScript(),ctx);
  const {dictionaries}=ctx.__agyCapsulePresentation;
  for(const locale of ['en','zh-CN','zh-TW']){
    for(const key of ['checkedAuto','checkedManual','retryAt'])assert.ok(dictionaries[locale][key]);
  }
});

import {proxyFor,transport,downloadArchive,UpdateError} from './update_archive.mjs';
const rawUrl='https://raw.githubusercontent.com/mahorinpa/codex-capsule/v0.4.1/package.json';
test('proxy resolution preserves explicit bypass and consults Windows only without an environment proxy',async()=>{
  const env={HTTPS_PROXY:'127.0.0.1:1234',NO_PROXY:'.github.com, foo.test:443'};
  const never=()=>assert.fail('unnecessary system lookup');
  assert.equal(await proxyFor(rawUrl,env,never),'http://127.0.0.1:1234/');
  assert.equal(await proxyFor('https://api.github.com',env,never),'');
  assert.equal(await proxyFor(rawUrl,{no_proxy:'*'},never),'');
  assert.equal(await proxyFor(rawUrl,{http_proxy:'http://localhost:3128'},never),'http://localhost:3128/');
  assert.equal(await proxyFor(rawUrl,{},origin=>{
    assert.equal(origin,'https://raw.githubusercontent.com');
    return 'https://p.example';
  }),'https://p.example/');
  await assert.rejects(proxyFor(rawUrl,{HTTPS_PROXY:'file:///bad'}),/download/);
});
test('backup transport preserves proxy and handles connection failures, broken bodies and 5xx',async()=>{
  const route=async()=>'http://localhost:1234/';
  for(const node of [async()=>{throw Error('reset')},async()=>new Response(null,{status:502})]){
    let calls=0;
    const fetchImpl=transport({node,supportsProxy:true,route,curl:async(url,opts,p,limit)=>{
      assert.equal(p,await route());assert.equal(limit,16);calls++;return new Response('ok');
    }});
    assert.equal(String(await downloadArchive(rawUrl,{raw:true,fetchImpl,maxBytes:16})),'ok');
    assert.equal(calls,1);
  }
});
test('fallback keeps host restrictions and never retries limits or oversized responses',async()=>{
  let calls=0;
  const options={route:async()=>'',curl:async()=>{calls++;return Response.redirect('https://example.org/a')}};
  const broken=transport({...options,node:async()=>{throw Error('offline')}});
  await assert.rejects(downloadArchive(rawUrl,{raw:true,fetchImpl:broken}),/redirect/);
  assert.equal(calls,1);
  await assert.rejects(broken('https://example.org/a'),/redirect/);
  const rate=transport({...options,node:async()=>new Response(null,{status:429})});
  await assert.rejects(downloadArchive(rawUrl,{raw:true,fetchImpl:rate}),/rateLimit/);
  const oversized=transport({...options,node:async()=>{throw new UpdateError('size')}});
  await assert.rejects(oversized(rawUrl),/size/);
  assert.equal(calls,1);
});
test('older Node uses system curl for a proxy, with no silent direct connection',async()=>{
  const request=transport({supportsProxy:false,route:async()=>'http://localhost:1234/',
    node:async()=>assert.fail('direct'),curl:async()=>new Response('ok')});
  assert.equal(await (await request(rawUrl)).text(),'ok');
});

test('all three release metadata sources refresh without modifying signed assets or tag paths',async()=>{
  const calls=[];
  const request=transport({route:async()=>'',node:async(url,opts)=>{
    calls.push([url,new Headers(opts.headers)]);return new Response('ok');
  }});
  const urls=['https://api.github.com/repos/mahorinpa/codex-capsule/releases/latest',
    'https://github.com/mahorinpa/codex-capsule/releases.atom',
    'https://github.com/mahorinpa/codex-capsule/releases/latest',
    rawUrl,'https://release-assets.githubusercontent.com/a?sig=AB%2F%20%2B'];
  for(const u of urls)await request(u,{headers:{Accept:'application/atom+xml'}});
  for(const [i,[url,h]] of calls.entries()){
    assert.equal(h.get('Accept'),'application/atom+xml');
    if(i<3){
      assert.equal(h.get('Cache-Control'),'no-cache');
      assert.match(new URL(url).searchParams.get('capsule'),/^\d+$/);
    }else assert.equal(url,urls[i]);
  }
});
