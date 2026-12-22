import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {stageRuntime,unpack} from './runtime_update.mjs';

const sha=s=>createHash('sha256').update(s).digest('hex');
function fixture(t) {
  const app=mkdtempSync(join(tmpdir(),'capsule-runtime-'));
  t.after(()=>rmSync(app,{recursive:true,force:true}));
  mkdirSync(join(app,'codex'));
  const target='0.4.1',pkg=JSON.stringify({name:'codex-capsule',version:target});
  const files={'codex/codex_server.mjs':'server','codex/updater.mjs':'updater','package.json':pkg};
  const manifest={schema:1,version:target,base:{'host.ps1':sha('host')},archive:sha('zip'),
    files:Object.fromEntries(Object.entries(files).map(([p,s])=>[p,sha(s)]))};
  writeFileSync(join(app,'host.ps1'),'host');
  for(const [p,s] of Object.entries(files))writeFileSync(join(app,p),p==='package.json'?'old':s);
  const calls=[];
  const request=async url=>{
    const body=JSON.stringify(manifest);
    calls.push(url);
    if(url.endsWith('manifest.json'))return new Response(body);
    if(url.endsWith('manifest.json.sha256'))return new Response(sha(body)+'  manifest.json');
    if(url.endsWith('package.json'))return new Response(files['package.json']);
    throw Error('Unexpected asset');
  };
  return {app,manifest,calls,files,run:()=>stageRuntime({app,current:app,target,request})};
}
test('only changed files are requested and the live install remains untouched',async t=>{
  const f=fixture(t), result=await f.run();
  assert.equal(result.mode,'delta');assert.equal(result.count,1);
  assert.equal(f.calls.length,3);
  assert.equal(readFileSync(join(f.app,'package.json'),'utf8'),'old');
  assert.equal(readFileSync(join(f.app,result.slot,'package.json'),'utf8'),f.files['package.json']);
  await assert.rejects(f.run(),/busy/);
});
test('host change requests a full upgrade without publishing a pending slot',async t=>{
  const f=fixture(t);f.manifest.base['host.ps1']=sha('other');
  assert.equal(await f.run(),null);assert.equal(f.calls.length,2);
  assert.equal(existsSync(join(f.app,'runtime.pending')),false);
});
test('bad paths, wrong digest and broken archive never switch the live runtime',async t=>{
  const f=fixture(t);f.manifest.files['../x']=sha('x');
  await assert.rejects(f.run(),/archive/);delete f.manifest.files['../x'];
  f.files['package.json']='tampered';await assert.rejects(f.run(),/archive/);
  assert.throws(()=>unpack(Buffer.from('bad'),f.manifest.files),/archive/);
  assert.equal(existsSync(join(f.app,'runtime.pending')),false);
});
