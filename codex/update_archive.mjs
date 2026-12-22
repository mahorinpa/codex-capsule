// Adapted from Lumidarin/agy-capsule (MIT), copyright 2026 Lumidarin.
export class UpdateError extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

const allowedHosts = new Set(['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com']);
const redirects = new Set([301, 302, 303, 307, 308]);
import {execFile,spawn} from 'node:child_process';
import {Agent,get} from 'node:https';
import {join} from 'node:path';

const proxyCache=new Map();
const winTool=name=>join(process.env.SystemRoot||'C:\\Windows','System32',name);
const nativeProxy=process.allowedNodeEnvironmentFlags.has('--use-env-proxy');

// Resolve WinINET/PAC per origin, without passing signed asset URLs or credentials
// on the command line. Keep the user's environment and the global Node agent intact.
export async function systemProxy(origin) {
  if(process.platform!=='win32')return '';
  const cached=proxyCache.get(origin);
  if(cached?.until>Date.now())return cached.value;
  const value=new Promise(resolve=>{
    const cmd='$ErrorActionPreference="Stop";$u=[uri]$env:CAPSULE_ORIGIN;$p=[Net.WebRequest]::GetSystemWebProxy().GetProxy($u);if($p -and $p -ne $u){$p.AbsoluteUri}';
    execFile(winTool('WindowsPowerShell/v1.0/powershell.exe'),
      ['-NoProfile','-NonInteractive','-Command',cmd],
      {windowsHide:true,timeout:2200,maxBuffer:4096,env:{...process.env,CAPSULE_ORIGIN:origin}},
      (err,out)=>resolve(err?'':out.trim()));
  });
  proxyCache.set(origin,{until:Date.now()+60000,value});
  return value;
}
export async function proxyFor(url,env=process.env,lookup=systemProxy) {
  const {hostname,origin}=new URL(url);
  const bypass=env.no_proxy??env.NO_PROXY??'';
  for(const part of bypass.toLowerCase().split(/[\s,;]+/)){
    const domain=part.replace(/:443$/,'').replace(/^\*?\./,'');
    if(domain==='*'||hostname===domain||hostname.endsWith('.'+domain))return '';
  }
  const proxy=env.https_proxy||env.HTTPS_PROXY||env.all_proxy||env.ALL_PROXY||
    env.http_proxy||env.HTTP_PROXY||await lookup(origin);
  if(!proxy)return '';
  const parsed=URL.parse(proxy.includes('://')?proxy:'http://'+proxy);
  if(!parsed||!['http:','https:','socks5:','socks5h:','socks4:','socks4a:'].includes(parsed.protocol))
    throw new UpdateError('download');
  return parsed.href;
}
function result(status,headers,body,redirect){
  if(redirect==='error'&&redirects.has(status))throw new UpdateError('redirect');
  return new Response([204,205,304].includes(status)?null:body,{status,headers});
}
async function nodeGet(url,{signal,headers,redirect},proxy,limit) {
  const agent=new Agent({keepAlive:false,proxyEnv:proxy?{HTTPS_PROXY:proxy}:{}});
  const stop=()=>agent.destroy();
  signal.addEventListener('abort',stop,{once:true});
  try {
    const res=await new Promise((resolve,reject)=>{
      get(url,{signal,agent,headers},resolve).once('error',reject);
    });
    if(res.statusCode!==200){
      res.destroy();
      return result(res.statusCode,res.headers,null,redirect);
    }
    const chunks=[];
    let size=0;
    for await(const chunk of res){
      if((size+=chunk.length)>limit)throw new UpdateError('size');
      chunks.push(chunk);
    }
    if(!res.complete)throw Error('Interrupted');
    return result(res.statusCode,res.headers,Buffer.concat(chunks),redirect);
  } finally {signal.removeEventListener('abort',stop);agent.destroy();}
}

// No shell, curlrc, automatic redirects or insecure TLS flags. Supply proxy
// credentials only via the child environment and the signed URL via stdin.
function curlGet(url,{signal,headers,redirect},proxy,limit){
  const env={...process.env};
  for(const key of Object.keys(env))if(/^(https?|all|no)_proxy$/i.test(key))delete env[key];
  if(proxy)env.HTTPS_PROXY=proxy;
  const args=['-q','--silent','--globoff','--proto','=https','--suppress-connect-headers',
    '--include','--connect-timeout','6','--max-time','60','--config','-'];
  for(const [key,value] of new Headers(headers))args.push('-H',key+': '+value);
  return new Promise((resolve,reject)=>{
    const child=spawn(process.platform==='win32'?winTool('curl.exe'):'curl',args,
      {env,signal,windowsHide:true,stdio:['pipe','pipe','ignore']});
    child.on('error',reject);
    child.stdin.on('error',()=>{});
    child.stdin.end('url = "'+new URL(url).href.replace(/["\\]/g,'\\$&')+'"\n');
    const chunks=[];
    let size=0;
    child.stdout.on('data',chunk=>{
      if((size+=chunk.length)>limit+65536){child.kill();reject(new UpdateError('size'));return;}
      chunks.push(chunk);
    });
    child.on('close',code=>{
      try{
        if(code!==0)throw Error('Download failed');
        const data=Buffer.concat(chunks);
        const end=data.indexOf('\r\n\r\n');
        if(end<0||end>65536)throw Error('Invalid headers');
        const [line,...fields]=data.toString('latin1',0,end).split('\r\n');
        const status=Number(line.split(' ')[1]);
        const h=new Headers();
        for(const field of fields){
          const i=field.indexOf(':');
          if(i>0)h.append(field.slice(0,i),field.slice(i+1).trim());
        }
        const body=data.subarray(end+4);
        if(status===200&&body.length>limit)throw new UpdateError('size');
        resolve(result(status,h,status===200?body:null,redirect));
      }catch(e){reject(e);}
    });
  });
}
export function transport({route=proxyFor,node=nodeGet,curl=curlGet,supportsProxy=nativeProxy}={}){
  return async(url,options={})=>{
    const u=new URL(url);
    if(u.protocol!=='https:'||u.username||u.password||u.port||
       ![...allowedHosts,'api.github.com','raw.githubusercontent.com'].includes(u.hostname))throw new UpdateError('redirect');
    const signal=options.signal??AbortSignal.timeout(30000);
    // Only mutable release metadata should bypass intermediary caches.
    // Leave pinned source URLs and signed asset redirects byte-for-byte intact.
    if ((u.hostname==='api.github.com' && u.pathname.endsWith('/releases/latest')) ||
        (u.hostname==='github.com' && /\/releases(?:\.atom|\/latest)$/.test(u.pathname))) {
      u.searchParams.set('capsule',String(Date.now()));
      url=u.href;
      const headers=new Headers(options.headers);
      headers.set('Cache-Control','no-cache');
      options={...options,headers};
    }
    const proxy=await route(url);
    const methods=proxy&&(!supportsProxy||proxy.startsWith('socks'))?[curl]:[node,curl];
    const limit=options.maxBytes??4*1024*1024;
    for(const [i,method] of methods.entries()){
      signal.throwIfAborted();
      const attempt=i===0&&methods.length>1?AbortSignal.any([signal,AbortSignal.timeout(Math.min(12000,options.attemptMs??4000))]):signal;
      try {
        const r=await method(url,{...options,signal:attempt},proxy,limit);
        if(r.status<500||i===methods.length-1)return r;
        await r.body?.cancel();
      }catch(e){
        if(e instanceof UpdateError||signal.aborted||i===methods.length-1)throw e;
      }
    }
  };
}
export const updateFetch=transport();

export async function downloadArchive(startUrl, {
  fetchImpl = updateFetch, timeoutMs = 30_000, maxBytes = 8 * 1024 * 1024, raw = false,
} = {}) {
  const signal = AbortSignal.timeout(timeoutMs);
  function approvedUrl(value, base) {
    const url = typeof value === 'string' && value && URL.parse(value, base);
    if (!url || (base && url.hostname === "github.com") || url.protocol !== 'https:' || (raw ? url.hostname !== 'raw.githubusercontent.com' : !allowedHosts.has(url.hostname)) || url.port || url.username || url.password) {
      throw new UpdateError('redirect');
    }
    return url.href;
  }
  try {
    let url = approvedUrl(startUrl);
    for (let i = 0; i <= 4; i++) {
      const res = await fetchImpl(url, { redirect: 'manual', signal, maxBytes, attemptMs: Math.floor(timeoutMs/2), headers: { 'User-Agent': 'codex-capsule' } });
      if (res.url) {
        try { approvedUrl(res.url); } catch (error) { void res.body?.cancel().catch(() => {}); throw error; }
      }
      if (redirects.has(res.status)) {
        void res.body?.cancel().catch(() => {});
        url = approvedUrl(res.headers.get('location'), url);
        continue;
      }
      if (res.status === 429 || res.status === 403) throw new UpdateError('rateLimit');
      if (!res.ok || !res.body) {
        void res.body?.cancel().catch(() => {});
        throw new UpdateError('download');
      }
      if (Number(res.headers.get('content-length')) > maxBytes) {
        void res.body.cancel().catch(() => {});
        throw new UpdateError('size');
      }
      const chunks = [];
      let size = 0;
      const reader = res.body.getReader();
      try {
        while (true) {
          signal.throwIfAborted();
          const { value, done } = await reader.read();
          if (done) return Buffer.concat(chunks, size);
          size += value.byteLength;
          if (size > maxBytes) throw new UpdateError('size');
          chunks.push(Buffer.from(value));
        }
      } catch (error) {
        void reader.cancel().catch(() => {});
        throw error;
      } finally {
        reader.releaseLock();
      }
    }
    throw new UpdateError('redirect');
  } catch (error) {
    if (error instanceof UpdateError) throw error;
    throw new UpdateError(signal.aborted || error?.name === 'TimeoutError' ? 'timeout' : 'download');
  }
}

