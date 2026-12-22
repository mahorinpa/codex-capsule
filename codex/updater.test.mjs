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
