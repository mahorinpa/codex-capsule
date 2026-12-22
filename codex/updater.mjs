import {createVersionChecker, CURRENT_VERSION as CURRENT, RELEASES_URL as releases} from './version_check.mjs';
import {downloadArchive,updateFetch} from './update_archive.mjs';
import {setTimeout as delay} from 'node:timers/promises';
import {stageRuntime,slotName} from './runtime_update.mjs';
import {basename} from 'node:path';
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, unlinkSync} from 'node:fs';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';


const root = fileURLToPath(new URL('../', import.meta.url));
const app=slotName.test(basename(root)) ? resolve(root,'..') : root;
const version = /^([0-9]{1,6})\.([0-9]{1,6})\.([0-9]{1,6})$/;
function fail(reason) { throw Object.assign(new Error(reason),{reason}); }
export function newer(a,b) {
  if (typeof a!=='string' || typeof b!=='string' || !version.test(a) || !version.test(b)) return false;
  const delta=a.split('.').map((n,i)=>Number(n)-Number(b.split('.')[i]));
  return delta.find(n=>n!==0)>0;
}
export async function latest(request=updateFetch) {
  const suffix=request===updateFetch?'?capsule='+Date.now():'';
  const res=await request(releases+'/latest'+suffix,{redirect:'manual',signal:AbortSignal.timeout(15000)});
  const url=res.headers.get('location') || '';
  await res.body?.cancel();
  const tag=url.slice((releases+'/tag/v').length);
  if (res.status===429) fail('rateLimit');
  if (![301,302,307,308].includes(res.status) || !version.test(tag) || url!==releases+'/tag/v'+tag) fail('invalidRelease');
  return tag;
}

async function asset(url,maxBytes,fetchImpl) {
  return downloadArchive(url,{maxBytes,fetchImpl,timeoutMs:90000});
}

export function releaseCheck(currentVersion,request=updateFetch,now=Date.now) {
  const query=createVersionChecker({currentVersion,fetchImpl:request,now});
  return async () => {
    const result=await query();
    if (result.status!=='error') return result;
    if (!['rateLimit','invalidRelease'].includes(result.reason)) {
      try { return {latestVersion:await latest(request)}; } catch {}
    }
    throw Object.assign(new Error(result.reason),result);
  };
}

async function confirmRelease(target,request=updateFetch) {
  if (!version.test(target)) fail('invalidRelease');
  let confirmed;
  try { confirmed=await latest(request); }
  catch(e) {
    if (e.reason) throw e;
    confirmed=(await releaseCheck(CURRENT,request)()).latestVersion;
  }
  if (confirmed!==target) fail('releaseChanged');
}
export async function download(target,request=updateFetch) {
  await confirmRelease(target,request);
  const name='codex-capsule-'+target+'-windows-x64.zip';
  const url=releases+'/download/v'+target+'/'+name;
  const [digest,filename,...rest]=(await asset(url+'.sha256',1024,request)).toString().trim().split(/\s+/);
  if (!/^[a-f0-9]{64}$/i.test(digest) || filename!==name || rest.length) fail('archive');
  const zip=await asset(url,64*1024*1024,request);
  if (createHash('sha256').update(zip).digest('hex')!==digest.toLowerCase()) fail('archive');
  return zip;
}

export async function launch(target,zip) {
  const tmp=await mkdtemp(join(tmpdir(),'codex-capsule-'));
  try {
    await writeFile(join(tmp,'package.zip'),zip,{flag:'wx'});
    const shell=join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
    // The watcher stops this Node process during installation. Keep the
    // installer outside its Windows job. Windows PowerShell itself may exit
    // without running a script when spawned directly with DETACHED_PROCESS.
    const relay = `
      const child = require('node:child_process').spawn(process.argv[1], process.argv.slice(2), {
        windowsHide: true, stdio: 'ignore'
      });
      child.once('error', () => process.exit(1));
      child.once('exit', code => process.exit(code ?? 1));
    `;
    const worker=spawn(process.execPath,['--input-type=commonjs','-e',relay,shell,'-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',
      join(app,'codex/Update.ps1'),'-TargetVersion',target],{cwd:tmp,detached:true,windowsHide:true,stdio:'ignore'});
    await new Promise((ok,bad)=>{
      worker.once('error',bad);
      worker.once('exit',code=>code===0?ok():bad(Object.assign(new Error('install'),{reason:code===3?'archive':'install'})));
    });
  } finally { await rm(tmp,{recursive:true,force:true}).catch(()=>{}); }
}

export function updater({dir=resolve(app,'..'),current=JSON.parse(readFileSync(join(root,'package.json'))).version,
  now=Date.now,check=releaseCheck(current,updateFetch,now),fetchZip=download,apply=launch,sleep=delay,installed=process.platform==='win32' && !process.env.CODEX_SWITCHER_CAPSULE_PROFILE &&
    resolve(app).toLowerCase()===resolve(process.env.LOCALAPPDATA||'.','CodexCapsule/app').toLowerCase() && existsSync(join(app,'CapsuleBackground.exe'))}={}) {
  const file=join(dir,'update-settings.json');
  const receipt=join(dir,'update-result.json');
  let cfg={};
  try {const obj=JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));if(obj && typeof obj==='object' && !Array.isArray(obj))cfg=obj;}catch{}
  const state={currentVersion:current,notifyUpdates:cfg.enabled!==false,diagnosticSystem:'win32',releasesUrl:releases};
  function save() {
    try {mkdirSync(dir,{recursive:true});writeFileSync(file+'.tmp',JSON.stringify(cfg));renameSync(file+'.tmp',file);} catch {console.error('[capsule] update settings unavailable');}
  }
  function offer(target,releaseSummary) {
    state.update={currentVersion:current,latestVersion:target,releaseSummary,releaseUrl:releases+'/tag/v'+target};
  }
  try {
    const result=JSON.parse(readFileSync(receipt,'utf8').replace(/^\uFEFF/,''));
    if (result.status==='failed' && newer(result.target,current)) {offer(result.target);state.install={status:'error',reason:'install'};}
    unlinkSync(receipt);
  } catch {}
  const sixHours=21600000;
  let busy=false, flight=null, epoch=0, until=0;
  let next=Number(cfg.next)||Number(cfg.last||0)+sixHours;
  if (!cfg.last && !cfg.next || !Number.isFinite(next)) next=0;
  if (cfg.checkedVersion && cfg.checkedVersion!==current || newer(current,cfg.latest)) next=0;
  function syncCheck() {
    state.lastCheck=cfg.checkedAt || cfg.last || null;
    state.lastSource=cfg.source;
    state.lastError=cfg.failure;
    state.lastVersion=cfg.latest;
    state.nextCheck=state.notifyUpdates ? next : null;
  }
  function cachedOffer() {
    if(state.notifyUpdates && !state.update && newer(cfg.latest,current) && cfg.latest!==cfg.dismissed)
      offer(cfg.latest,cfg.summary);
  }
  async function checkNow(id,source) {
    state.checking=true;
    state.manual=source==='check';
    state.checkResult=null;
    try {
      const answer=await check();
      const target=typeof answer==='string'?answer:answer.latestVersion;
      if(!version.test(target))fail('invalidRelease');
      if(id!==epoch)return;
      next=now()+sixHours;
      Object.assign(cfg,{last:now(),latest:target,summary:answer.releaseSummary,failures:0,failure:null,limitedUntil:0});
      state.update=state.install=null;
      if(newer(target,current)) {
        if(state.manual || target!==cfg.dismissed)offer(target,cfg.summary);
      } else if(state.manual)state.checkResult={status:'current'};
    } catch(e) {
      if(id!==epoch)return;
      const reason=e.reason || (e.name==='TimeoutError'?'timeout':'network');
      cfg.failures=Math.min(3,(Number(cfg.failures)||0)+1);
      cfg.failure=reason;
      next=now()+[5,15,30][cfg.failures-1]*60000;
      if(reason==='rateLimit') {
        if(Number.isFinite(e.retryAt) && e.retryAt>now())next=e.retryAt;
        cfg.limitedUntil=next;
      }
      if(state.manual)state.checkResult={status:'error',reason};
    } finally {
      if(id===epoch) {
        Object.assign(cfg,{next,checkedAt:now(),checkedVersion:current,source});
        until=now()+8000;syncCheck();save();
      }
      state.checking=false;
    }
  }
  async function install(target) {
    busy=true;state.install={status:'updating'};
    try {
      if(!installed)fail('notInstalled');
      let zip;
      for(let attempt=0;attempt<3;attempt++){
        try {
          if(fetchZip===download && apply===launch && process.env.CAPSULE_RUN_ID) {
            await confirmRelease(target);
            const ticket=await stageRuntime({app,current:root,target});
            if(ticket)return; // Only the persistent watcher can commit the candidate.
          }
          zip=await fetchZip(target);break;
        }
        catch(e) {
          const reason=e.reason || (e.name==='TimeoutError'?'timeout':'network');
          if(attempt===2 || !['download','timeout','network','http'].includes(reason))throw e;
          await sleep([1500,5000][attempt]);
        }
      }
      await apply(target,zip);
      state.install={status:'updated'};
    } catch(e) {
      state.install={status:'error',reason:e.reason || (e.name==='TimeoutError'?'timeout':'download')};
    } finally {busy=false;}
  }
  async function action(a) {
    if(!a || busy || state.install?.status==='updating')return;
    if(a.type==='dismiss') {
      if(state.update)cfg.dismissed=state.update.latestVersion;
      epoch++;state.update=state.checkResult=state.install=null;save();return;
    }
    if(a.type==='toggleNotify' && typeof a.enabled==='boolean') {
      cfg.enabled=state.notifyUpdates=a.enabled;
      if(!a.enabled && !state.manual) {epoch++;state.update=null;}
      if(a.enabled)cachedOffer();
      syncCheck();save();
      if(a.enabled)return action({type:'auto'});
      return;
    }
    if(a.type==='install') {
      if(!state.update || a.version!==state.update.latestVersion || !newer(a.version,current) || state.checking)return;
      return install(a.version);
    }
    if(!['auto','check','online'].includes(a.type))return;
    const manual=a.type==='check';
    if(flight) {
      if(manual)state.manual=true;
      return flight;
    }
    const recovered=a.type==='online' && ['network','timeout','http'].includes(cfg.failure) && now()-cfg.checkedAt>=5000;
    if(!manual && (!state.notifyUpdates || state.install?.status==='updated' || (!recovered && now()<next)))return;
    if(now()<cfg.limitedUntil) {
      if(manual){state.manual=true;state.checkResult={status:'error',reason:'rateLimit'};}
      return;
    }
    flight=checkNow(++epoch,a.type).finally(()=>{flight=null;});
    return flight;
  }
  syncCheck();cachedOffer();
  function read() {
    if(state.checkResult?.status==='current' && now()>until)state.checkResult=null;
    return {state,sig:JSON.stringify(state)};
  }
  return {read,action};
}
