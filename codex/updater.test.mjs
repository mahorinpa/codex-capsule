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
