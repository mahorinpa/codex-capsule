import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, unlinkSync} from 'node:fs';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';

const releases = 'https://github.com/mahorinpa/codex-capsule/releases';
const root = fileURLToPath(new URL('../', import.meta.url));
const version = /^([0-9]{1,6})\.([0-9]{1,6})\.([0-9]{1,6})$/;
function fail(reason) { throw Object.assign(new Error(reason),{reason}); }
export function newer(a,b) {
  if (typeof a!=='string' || typeof b!=='string' || !version.test(a) || !version.test(b)) return false;
  const delta=a.split('.').map((n,i)=>Number(n)-Number(b.split('.')[i]));
  return delta.find(n=>n!==0)>0;
}
export async function latest(request=fetch) {
  const res=await request(releases+'/latest',{redirect:'manual',signal:AbortSignal.timeout(15000)});
  const url=res.headers.get('location') || '';
  await res.body?.cancel();
  const tag=url.slice((releases+'/tag/v').length);
  if (res.status===429) fail('rateLimit');
  if (![301,302,307,308].includes(res.status) || !version.test(tag) || url!==releases+'/tag/v'+tag) fail('invalidRelease');
  return tag;
}

async function asset(url,limit,request) {
  const signal=AbortSignal.timeout(90000);
  for(let n=0;n<4;n++) {
    const res=await request(url,{redirect:'manual',signal});
    if ([301,302,303,307,308].includes(res.status)) {
      await res.body?.cancel();
      const dest=new URL(res.headers.get('location'),url);
      if (dest.protocol!=='https:' || dest.port || dest.username || dest.password ||
          !['release-assets.githubusercontent.com','objects.githubusercontent.com'].includes(dest.hostname)) fail('redirect');
      url=dest.href;
      continue;
    }
    if (!res.ok || !res.body) fail('download');
    let bytes=0;
    const chunks=[];
    for await (const chunk of res.body) {
      if ((bytes+=chunk.length)>limit) fail('size');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
  fail('redirect');
}

export async function download(target,request=fetch) {
  if (!version.test(target) || await latest(request)!==target) fail('releaseChanged');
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
      join(root,'codex/Update.ps1'),'-TargetVersion',target],{cwd:tmp,detached:true,windowsHide:true,stdio:'ignore'});
    await new Promise((ok,bad)=>{
      worker.once('error',bad);
      worker.once('exit',code=>code===0?ok():bad(Object.assign(new Error('install'),{reason:code===3?'archive':'install'})));
    });
  } finally { await rm(tmp,{recursive:true,force:true}).catch(()=>{}); }
}

export function updater({dir=resolve(root,'..'),current=JSON.parse(readFileSync(join(root,'package.json'))).version,
  check=latest,fetchZip=download,apply=launch,installed=process.platform==='win32' && !process.env.CODEX_SWITCHER_CAPSULE_PROFILE &&
    resolve(root).toLowerCase()===resolve(process.env.LOCALAPPDATA||'.','CodexCapsule/app').toLowerCase() && existsSync(join(root,'CapsuleBackground.exe'))}={}) {
  const file=join(dir,'update-settings.json');
  const receipt=join(dir,'update-result.json');
  let cfg={};
  try {const obj=JSON.parse(readFileSync(file,'utf8'));if(obj && typeof obj==='object')cfg=obj;}catch{}
  const state={currentVersion:current,notifyUpdates:cfg.enabled!==false,diagnosticSystem:'win32',releasesUrl:releases};
  function save() {
    try {mkdirSync(dir,{recursive:true});writeFileSync(file+'.tmp',JSON.stringify(cfg));renameSync(file+'.tmp',file);} catch {console.error('[capsule] update settings unavailable');}
  }
  function offer(target) {
    state.update={currentVersion:current,latestVersion:target,releaseUrl:releases+'/tag/v'+target};
  }
  try {
    const result=JSON.parse(readFileSync(receipt,'utf8').replace(/^\uFEFF/,''));
    if (result.status==='failed' && newer(result.target,current)) {offer(result.target);state.install={status:'error',reason:'install'};}
    unlinkSync(receipt);
  } catch {}
  let busy=false,epoch=0,until=0;
  async function action(a) {
    if(!a || busy) return;
    if(a.type==='dismiss') {
      if(state.update)cfg.dismissed=state.update.latestVersion;
      epoch++; state.update=state.checkResult=state.install=null;state.checking=false;save();return;
    }
    if(a.type==='toggleNotify' && typeof a.enabled==='boolean') {
      cfg.enabled=state.notifyUpdates=a.enabled; save();return;
    }
    if(a.type==='install') {
      if(!state.update || a.version!==state.update.latestVersion || !newer(a.version,current) || state.checking)return;
      busy=true;state.install={status:'updating'};
      try {
        if(!installed)fail('notInstalled');
        const zip=await fetchZip(a.version);
        await apply(a.version,zip);
        state.install={status:'updated'};
      } catch(e) {
        state.install={status:'error',reason:e.reason || (e.name==='TimeoutError'?'timeout':'download')};
      } finally {busy=false;}
      return;
    }
    if(!['auto','check'].includes(a.type)||state.checking)return;
    const manual=a.type==='check';
    if(!manual && (!state.notifyUpdates || state.install || Date.now()-Number(cfg.last||0)<21600000))return;
    const id=++epoch;
    state.checking=true;state.manual=manual;
    if(manual)state.checkResult=state.update=state.install=null;
    try {
      const target=await check();
      if(id!==epoch)return;
      cfg.last=Date.now();cfg.latest=target;save();state.update=null;
      if(newer(target,current)) {
        if(manual || target!==cfg.dismissed)offer(target);
      } else if(manual)state.checkResult={status:'current'};
    } catch(e) {
      if(id===epoch && manual)state.checkResult={status:'error',reason:e.reason || (e.name==='TimeoutError'?'timeout':'network')};
    } finally {if(id===epoch){state.checking=false;until=Date.now()+8000;}}
  }
  if(state.notifyUpdates && !state.update && newer(cfg.latest||'',current) && cfg.latest!==cfg.dismissed)offer(cfg.latest);
  function read() {
    if(state.checkResult?.status==='current' && Date.now()>until)state.checkResult=null;
    return {state,sig:JSON.stringify(state)};
  }
  return {read,action};
}
