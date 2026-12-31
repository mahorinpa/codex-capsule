import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, appendFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readCodexSnapshot } from './codex_reader.mjs';
import { codexQuota } from './codex_limits.mjs';

const id = '00000000-1111-4222-a333-456789012345';
const row = (s,type,payload) => JSON.stringify({timestamp:new Date(1700000000000+s*1000).toISOString(),type,payload});
const event = (s,type,fields={}) => row(s,'event_msg',{type,...fields});
const usage = (input_tokens, cached_input_tokens, output_tokens, reasoning_output_tokens=0) =>
  ({input_tokens,cached_input_tokens,output_tokens,reasoning_output_tokens,total_tokens:input_tokens+output_tokens});
const record = (s,response_id,usage,turn_token_usage,thread_token_usage=turn_token_usage) =>
  row(s,'token_usage_record',{thread_id:id,model:'gpt-6.3-astra',response_id,usage,turn_token_usage,thread_token_usage});
const start = (s,turn_id) => event(s,'task_started',{turn_id,model_context_window:258400});
const quota = {primary:{window_minutes:300,used_percent:17}, secondary:{window_minutes:10080,used_percent:52}};
const a=usage(10000,0,1000,400), b=usage(14000,11000,300,100), sum=usage(24000,11000,1300,500);
const count = event(5,'token_count',{info:{last_token_usage:b,total_token_usage:sum,model_context_window:258400},rate_limits:quota});

test('An empty conversation uses only active desktop quota and never a previous account',()=>{
  const limits = {primary_window:{used_percent:100,limit_window_seconds:18000,reset_at:500},
    secondary_window:{used_percent:40,limit_window_seconds:604800,reset_at:1000}};
  const queries=[{state:{data:{rate_limit:limits},dataUpdatedAt:3000}}];
  const findAll=({queryKey,type})=>type==='active' && queryKey[0]==='rate-limit-status' ? queries : [];
  const value={getQueryCache:()=>({findAll})};
  const footer={__reactFiber$test:{memoizedProps:{value}}};
  const data={quotaAt:1000,quotaGroups:[],attachedAt:2000};
  const live=codexQuota(footer,data,3500);
  assert.equal(live.hideQuota,false);
  assert.deepEqual(live.quotaGroups[0].buckets.map(b=>[b.window,b.remainingFraction,b.resetTime]),
    [['5h',0,500000],['weekly',.6,1000000]]);
  queries.push({state:{data:{rate_limit:limits},dataUpdatedAt:3100}});
  assert.equal(codexQuota(footer,live,3500).hideQuota,true);
  queries.length=1;
  queries[0].state.data.rate_limit=null;
  assert.equal(codexQuota(footer,live,3500).hideQuota,true);
});

test('A new conversation without an ID never uses a recent rollout',async t=>{
  await setup(t,[start(0,'first'),record(2,'1',a,a),count]);
  assert.equal(await readCodexSnapshot(''),null);
});
async function setup(t, rows) {
  const root=await mkdtemp(join(tmpdir(),'astra-capsule-')), old=process.env.CODEX_HOME;
  process.env.CODEX_HOME=root;
  t.after(async()=>{ if(old===undefined)delete process.env.CODEX_HOME;else process.env.CODEX_HOME=old; await rm(root,{recursive:true,force:true}); });
  await mkdir(join(root,'sessions'));
  const file=join(root,'sessions','rollout-test-'+id+'.jsonl');
  await writeFile(file,rows.join('\n')+'\n');
  return async (...more) => { if(more.length)await appendFile(file,more.join('\n')); return readCodexSnapshot(id); };
}

test('Astra counts responses once and excludes current generation from prompt segments',async t=>{
  const read=await setup(t,[start(0,'first'),record(2,'1',a,a),record(4,'2',b,sum),count,count,
    event(5,'task_complete',{turn_id:'first',duration_ms:5000,time_to_first_token_ms:1200})]);
  const s=await read();
  assert.equal(s.conversationUsage.requests,2);
  assert.equal(s.turn0Tokens,10000);
  assert.equal(s.totalOutputTokens,600);
  assert.equal(s.totalThinkingTokens,400);
  assert.equal(s.contextTokens,14000);
  assert.equal(s.cachedIn,11000);
  assert.equal(s.cacheMissCount,1);
  assert.equal(s.turnMetrics.requestCount,2);
  assert.equal(s.turnMetrics.write,800);
  assert.equal(s.turnMetrics.thinking,500);
  assert.equal(s.generation.ttft,1.2);
  assert.equal(s.generation.duration,5);
  assert.equal(s.generation.tps,260);
  assert.equal(s.speedStatus.level,'calibrating');
  assert.equal(s.speedStatus.percent,null);
  assert.equal(s.speedStatus.sampleCount,0);
  const next=await read(start(10,'second'),record(13,'3',b,b,usage(38000,22000,1600,600)),'');
  assert.equal(next.turnMetrics.requestCount,1);
  assert.equal(next.turnMetrics.write,200);
  assert.equal(next.cacheMissCount,0);
  assert.equal(next.generation?.ttft ?? null,null);
  assert.equal(next.turnSpeed.hasActiveStep,true);
  const compacted=await read(row(14,'compacted',{window_number:1}),record(15,'4',a,usage(24000,11000,1300,500)),event(16,'turn_aborted',{turn_id:'second'}));
  assert.equal(compacted.compactionCount,1);
  assert.equal(compacted.turn0Tokens,10000);
  assert.equal(compacted.totalOutputTokens,0);
  assert.equal(compacted.turnSpeed?.hasActiveStep??false,false);
  const twice=await read(row(17,'compacted',{window_number:2}),record(18,'5',a,usage(26000,12000,1400,600)));
  assert.equal(twice.compactionCount,2);
});

test('Long low speed is classified relative to the conversation baseline',async t=>{
  const read=await setup(t,[start(0,'first'),record(2,'1',a,a),
    event(5,'task_complete',{turn_id:'first',duration_ms:5000,time_to_first_token_ms:800})]);
  const first=await read();
  assert.equal(first.speedStatus.level,'calibrating');
  const slow=usage(12000,10000,300,100);
  const current=await read(start(10,'slow'),record(11,'2',slow,slow),
    event(12,'task_complete',{turn_id:'slow',duration_ms:40000,time_to_first_token_ms:2000}));
  assert.equal(current.speedStatus.level,'low');
  assert.equal(current.speedStatus.sustainedLow,true);
  assert.ok(current.speedStatus.percent < 50);
});

test('Quota can arrive before usage and incomplete appends recover without recounting',async t=>{
  const read=await setup(t,[start(0,'first'),event(1,'token_count',{info:null,rate_limits:quota})]);
  const pending=await read();
  assert.equal(pending?.quotaGroups[0].buckets.length,2);
  assert.equal(pending.contextPending,true);
  const line=record(2,'1',a,a);
  const split = line.indexOf('token_usage_record') + 5;
  assert.equal((await read(line.slice(0,split))).contextPending,true);
  const ready=await read(line.slice(split));
  assert.equal(ready.contextTokens,10000);
  assert.equal(ready.turnMetrics.requestCount,1);
  const again=await read('',line,'',event(5,'task_complete',{duration_ms:5000}));
  assert.equal(again.turnMetrics.requestCount,1);
  assert.equal(again.generation.ttft,null);
});

test('Large sessions retain their baseline and activity before the last 8 MiB',async t=>{
  const read=await setup(t,[start(0,'first'),record(2,'1',a,a),row(3,'response_item',{type:'message',content:'x'.repeat(9*1024*1024)}),record(4,'2',b,sum),count]);
  const s=await read();
  assert.equal(s.conversationUsage.requests,2);
  assert.equal(s.turn0Tokens,10000);
  assert.equal(s.turnMetrics.requestCount,2);
});

import { contextLimits } from './context_limits.mjs';

test('window metadata follows the exact model, refreshes, and never borrows another model', async t => {
  const home = await mkdtemp(join(tmpdir(), 'capsule-models-'));
  t.after(() => rm(home, { recursive:true, force:true }));
  const path = join(home, 'models_cache.json');
  assert.equal(await contextLimits('a', home), null);
  const models = [{slug:'a',context_window:272000,max_context_window:872000,effective_context_window_percent:95},
    {slug:'b',context_window:500000}];
  await writeFile(path, JSON.stringify({models}));
  assert.deepEqual(await contextLimits('a',home), {defaultWindow:272000,maxWindow:872000,percent:95});
  assert.deepEqual(await contextLimits('b',home), {defaultWindow:500000,maxWindow:null,percent:null});
  assert.equal(await contextLimits('unknown',home), null);
  await writeFile(path, JSON.stringify({models:[{slug:'a',context_window:100000}]}));
  assert.equal((await contextLimits('a',home)).defaultWindow,100000);
  await writeFile(path, '{');
  assert.equal(await contextLimits('a',home),null);
});
test('all-time median survives jumps, compaction, profile changes and over 256 turns',async t=>{
  const rows=[];
  for(let i=0;i<260;i++){
    const time=i*20, turn=String(i);
    rows.push(start(time,turn),record(time+1,turn,a,a,usage((i+1)*10000,0,(i+1)*1000)),event(time+10,'task_complete',{
      turn_id:turn,duration_ms:i<130 ? 10000 : 50000
    }));
  }
  rows.push(row(5300,'compacted',{}),start(5310,'other'),
    row(5311,'turn_context',{model:'gpt-6.2-sol'}));
  const read=await setup(t,rows);
  assert.equal((await read()).speedStatus.baselines.all.samples,0);
  const again=await read(row(5312,'turn_context',{model:'gpt-6.3-astra'}),'');
  assert.equal(again.speedStatus.baselineWindow,'all');
  assert.deepEqual(again.speedStatus.baselines.all,{samples:260,tps:60});
  assert.equal(again.speedStatus.history['24h'].samples,0);
  assert.equal(again.speedStatus.baselines['24h'].samples,260);
});
test('manual mode separates future samples, reclassifies existing history and undoes it', async t=>{
  const {changeSpeedMode}=await import('./codex_reader.mjs');
  const read=await setup(t,[start(6010,'a'),record(6011,'a',a,a),event(6012,'task_complete',{turn_id:'a',duration_ms:4000}),start(6013,'b')]);
  const before=await read();
  let rev=0;
  const set=action=>changeSpeedMode(id,{thread:id,rev:++rev,action});
  assert.equal(before.speedStatus.baselines.all.samples,1);
  assert.equal(set('fast'),true);
  const fast=await read();
  assert.equal(fast.speedStatus.baselines.all.samples,0);
  assert.equal(set('declare'),true);
  const marked=await read();
  assert.equal(marked.speedStatus.manual.canUndo,true);
  assert.deepEqual(marked.speedStatus.baselines.all,before.speedStatus.baselines.all);
  assert.equal(marked.speedStatus.globalBaselines.all.samples,fast.speedStatus.globalBaselines.all.samples+1);
  assert.equal(set('undo'),true);
  assert.equal((await read()).speedStatus.baselines.all.samples,0);
  assert.equal(set('normal'),true);
  assert.deepEqual((await read()).speedStatus.globalBaselines.all,before.speedStatus.globalBaselines.all);
  assert.equal(set('declare'),true);
  const regular=await read();
  assert.equal(regular.speedStatus.manual.fast,false);
  assert.equal(regular.speedStatus.baselines.all.samples,0);
  assert.equal(regular.speedStatus.globalBaselines.all.samples,0);
  assert.equal(set('fast'),true);
  assert.equal((await read()).speedStatus.globalBaselines.all.samples,1);
  assert.equal(set('undo'),true);
  assert.equal((await read()).speedStatus.manual.fast,true);
});

test('new completed turns stay in their own mode after restart', async t=>{
  const {changeSpeedMode}=await import('./codex_reader.mjs');
  const read=await setup(t,[start(1,'first'),record(2,'1',a,a),
    event(3,'task_complete',{turn_id:'first',duration_ms:10000}),start(4,'second')]);
  await read();
  assert.equal(changeSpeedMode(id,{action:'fast',rev:10,thread:id}),true);
  const now=Date.now()/1000-1700000000;
  const fast=await read(record(now+1,'2',b,b,sum),
    event(now+2,'task_complete',{turn_id:'second',duration_ms:5000}),start(now+3,'third'),'');
  assert.deepEqual(fast.speedStatus.baselines.all,{samples:1,tps:60});
  const restarted=await import('./codex_reader.mjs?restart');
  const after=await restarted.readCodexSnapshot(id);
  assert.equal(after.speedStatus.manual.fast,true);
  assert.deepEqual(after.speedStatus.globalBaselines.all,{samples:1,tps:60});
  const realNow=Date.now;
  try {
    Date.now=()=>realNow()+5000;
    assert.equal(restarted.changeSpeedMode(id,{action:'normal',rev:11,thread:id}),true);
    const regular=await restarted.readCodexSnapshot(id);
    assert.deepEqual(regular.speedStatus.globalBaselines.all,{samples:1,tps:100});
  } finally { Date.now=realNow; }
});

test('automatic mode pins the running turn, survives reload and resumes after correction',async t=>{
  const read=await setup(t,[start(1,'one'),record(2,'1',a,a)]);
  const auto=tier=>readCodexSnapshot(id,tier);
  assert.equal((await auto('normal')).speedStatus.globalMode,'normal');
  assert.equal((await auto('fast')).speedStatus.manual.pinned,true);
  await read(event(4,'task_complete',{turn_id:'one',duration_ms:10000}),start(5,'two'),record(6,'2',b,b,sum),'');
  assert.equal((await auto('fast')).speedStatus.baselines.all.samples,0);
  await read(event(7,'task_complete',{turn_id:'two',duration_ms:5000}),start(8,'three'),'');
  const restarted=await import('./codex_reader.mjs?auto-restart');
  const get=async mode=>(await restarted.readCodexSnapshot(id,mode)).speedStatus;
  const v=await get('fast');
  assert.deepEqual(v.baselines.all,{samples:1,tps:60});
  assert.deepEqual(v.globalBaselines.all,v.baselines.all);
  assert.ok(restarted.changeSpeedMode(id,{thread:id,rev:1,action:'normal'}));
  const regular=await get('fast');
  assert.deepEqual(regular.baselines.all,{samples:1,tps:100});
  assert.deepEqual(regular.globalBaselines.all,regular.baselines.all);
  assert.equal(regular.manual.override,true);
  assert.ok(restarted.changeSpeedMode(id,{thread:id,rev:2,action:'auto'}));
  assert.equal((await get('fast')).manual.override,false);
  assert.deepEqual((await get('fast')).baselines.all,v.baselines.all);
});

test('history includes first completion, short replies and no aborted turns, ratios use pre-turn data', async t=>{
  const read=await setup(t,[start(0,'a'),record(1,'a',a,a),event(10,'task_complete',{turn_id:'a',duration_ms:10000})]);
  const first=(await read()).speedStatus;
  assert.deepEqual(first.history.all,{completed:1,samples:1,tps:100});
  assert.deepEqual(first.globalHistory.all,first.history.all);
  assert.equal(first.percent,null);
  const tiny=usage(50,0,5);
  const short=(await read(start(20,'b'),record(21,'b',tiny,tiny),event(23,'task_complete',{turn_id:'b',duration_ms:3000}), '')).speedStatus;
  assert.equal(short.shortReply,true);
  assert.deepEqual(short.history.all,{completed:2,samples:1,tps:100});
  assert.equal(short.baselineTps,100);
  assert.equal(short.percent,null);
  const last=(await read(start(30,'c'),record(31,'c',b,b),event(500,'task_complete',{turn_id:'c',duration_ms:5000}), '')).speedStatus;
  assert.deepEqual(last.history.all,{completed:3,samples:2,tps:80});
  assert.deepEqual(last.baselines['5m'],{samples:1,tps:100});
  assert.equal(last.history['5m'].completed,0);
  assert.equal(last.percent,60);
  const aborted=(await read(start(510,'d'),event(511,'turn_aborted',{turn_id:'d'}),'')).speedStatus;
  assert.deepEqual(aborted.history.all,last.history.all);
  const replay=await import('./codex_reader.mjs?history-replay');
  const again=(await replay.readCodexSnapshot(id)).speedStatus;
  assert.deepEqual(again.globalHistory.all,last.history.all);
});

test('same thread keeps the original account per turn after switches, restart and missing identity',async t=>{
  const {readFile}=await import('node:fs/promises');
  const read=await setup(t,[]);
  const auth=join(process.env.CODEX_HOME,'auth.json');
  const select=account_id=>writeFile(auth,JSON.stringify({tokens:{account_id,access_token:'test-only-secret'}}));
  const now=Date.now()/1000-1700000000+2;
  const view=async()=> (await readCodexSnapshot(id,'fast')).speedStatus;
  await select('account-A');
  await read(start(now,'first'),record(now+1,'one',a,a),'');
  assert.ok((await view()).accountMatches);
  await select('account-BB');
  assert.equal((await view()).accountMatches,false);
  await read(event(now+10,'task_complete',{turn_id:'first',duration_ms:10000}),'');
  const second=await view();
  assert.equal(second.accountGlobal.completed.all.completed,0);
  assert.equal(second.globalHistory.all.completed,1);
  await read(start(now+12,'second'),record(now+13,'two',b,b,sum),'');
  await view();
  await read(event(now+17,'task_complete',{turn_id:'second',duration_ms:5000}),'');
  const bView=await view();
  assert.deepEqual(bView.accountSession.completed.all,{completed:1,samples:1,tps:60});
  assert.deepEqual(bView.accountGlobal.completed.all,bView.accountSession.completed.all);
  assert.equal(bView.globalHistory.all.completed,2);
  await select('account-A');
  const again=await import('./codex_reader.mjs?identity-restart');
  const current=(await again.readCodexSnapshot(id,'fast')).speedStatus;
  assert.equal(current.accountGlobal.completed.all.tps,100);
  assert.equal(current.accountSession.completed.all.completed,1);
  assert.equal(current.accountMatches,false);
  assert.equal(current.globalHistory.all.completed,2);
  await writeFile(auth,'{}');
  const unknown=await view();
  assert.equal(unknown.accountKnown,false);
  assert.equal(unknown.accountGlobal.completed.all.completed,0);
  assert.equal(unknown.globalHistory.all.completed,2);
  const saved=await readFile(join(process.env.CODEX_HOME,'CodexCapsule','speed-baselines.json'),'utf8');
  assert.doesNotMatch(saved+JSON.stringify(current),/account-A|account-BB|test-only-secret/);
});
test('unattributed history stays device-only, migration keeps original bytes and settings',async t=>{
  const {readFile}=await import('node:fs/promises');
  const read=await setup(t,[start(0,'old'),record(1,'old',a,a),event(3,'task_complete',{turn_id:'old',duration_ms:10000})]);
  const dest=join(process.env.CODEX_HOME,'CodexCapsule');
  await mkdir(dest);
  const file=join(dest,'speed-baselines.json');
  const old=JSON.stringify({version:1,profiles:{legacy:{model:'gpt-6.3-astra',mode:'Standard',samples:[{at:999,tps:60}]}},manualModes:{other:{rev:12}}});
  await writeFile(file,old);
  await writeFile(join(process.env.CODEX_HOME,'auth.json'),JSON.stringify({tokens:{account_id:'new-account'}}));
  const s=(await read()).speedStatus;
  assert.equal(s.accountGlobal.completed.all.completed,0);
  assert.equal(s.globalHistory.all.completed,2);
  assert.equal(await readFile(file+'.pre-050','utf8'),old);
  const migrated=JSON.parse(await readFile(file,'utf8'));
  assert.equal(migrated.manualModes.other.rev,12);
  assert.equal(migrated.profiles.legacy.samples[0].tps,60);
});
