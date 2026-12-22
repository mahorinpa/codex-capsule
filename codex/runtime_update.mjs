import {createHash,randomUUID} from 'node:crypto';
import {inflateRawSync} from 'node:zlib';
import {readFile,writeFile,readdir,mkdir,rm,rename,lstat} from 'node:fs/promises';
import {join,dirname,resolve} from 'node:path';
import {downloadArchive,UpdateError,updateFetch} from './update_archive.mjs';
import {RELEASES_URL,REPO} from './version_check.mjs';

const digest=data=>createHash('sha256').update(data).digest('hex');
const hash=/^[a-f0-9]{64}$/;
const modulePath=/^(?:codex|agy-capsule\/agy_capsule)\/[a-z][a-z0-9_]*\.mjs$/;
const basePath=/^(?:codex\/)?[A-Za-z0-9_-]+\.(?:cs|ps1|cmd)$/;
const invalid=()=>{throw new UpdateError('archive');};
const validPath=p=>!/(?:^|\/)(?:con|prn|aux|nul|com\d|lpt\d)\./i.test(p);
const MAX=16*1024*1024;
export const slotName=/^runtime-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

// Only accept the flat, descriptor-free ZIP layout emitted by package_release.py.
// No archive path is used for writing. All output paths come from the allowlist.
export function unpack(data,expected) {
  const files=new Map();
  let off=0,total=0;
  while(off+30<=data.length && data.readUInt32LE(off)===0x04034b50) {
    const size=data.readUInt32LE(off+18), length=data.readUInt32LE(off+22);
    const n=data.readUInt16LE(off+26);
    const key=data.toString('utf8',off+30,off+30+n);
    off+=30+n+data.readUInt16LE(off+28);
    if(!Object.hasOwn(expected,key)||files.has(key)||off+size>data.length||
        !length||(total+=length)>MAX)invalid();
    let buf;
    try {buf=inflateRawSync(data.subarray(off,off+size),{maxOutputLength:length});}
    catch {invalid();}
    if(buf.length!==length||digest(buf)!==expected[key])invalid();
    files.set(key,buf);off+=size;
  }
  if(files.size!==Object.keys(expected).length)invalid();
  return files;
}

async function local(path) {
  try {return (await lstat(path)).isFile()?await readFile(path):null;}
  catch(e){if(e.code==='ENOENT')return null;throw e;}
}
async function compatible(base,app) {
  const paths=[];
  for(const folder of ['','codex']) {
    for(const name of await readdir(join(app,folder))) {
      if(/\.(cmd|ps1|cs)$/i.test(name)&&!name.endsWith('.test.ps1'))paths.push(folder?folder+'/'+name:name);
    }
  }
  if(!base || !paths.length || paths.length!==Object.keys(base).length)return false;
  for(const p of paths){
    if(!basePath.test(p)||!validPath(p)||!Object.hasOwn(base,p))return false;
    const buf=await local(join(app,p));
    if(!buf||digest(buf)!==base[p])return false;
  }
  return true;
}
export async function stageRuntime({app,current,target,request=updateFetch}) {
  if(!/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(target))invalid();
  const url=RELEASES_URL+'/download/v'+target+'/';
  const get=(name,maxBytes)=>downloadArchive(url+name,{fetchImpl:request,maxBytes,timeoutMs:30000});
  let json;
  try {json=await get('manifest.json',65536);}
  catch(e){if(e.reason==='download'||e.reason==='timeout')return null;throw e;}
  const check=(await get('manifest.json.sha256',256)).toString().trim();
  if(check!==digest(json)+'  manifest.json')invalid();
  let m;
  try {m=JSON.parse(json);}catch{invalid();}
  if(m.version!==target)invalid();
  if(m.schema!==1||!await compatible(m.base,app))return null;
  const paths=Object.keys(m.files||{});
  if(paths.length>128||!hash.test(m.archive)||!paths.includes('package.json')||
     !paths.includes('codex/codex_server.mjs')||!paths.includes('codex/updater.mjs'))invalid();
  const files=new Map(),changed=[];
  for(const p of paths) {
    if(!(p==='package.json'||modulePath.test(p))||!validPath(p)||!hash.test(m.files[p]))invalid();
    const data=await local(join(current,p));
    if(data && digest(data)===m.files[p])files.set(p,data);
    else changed.push(p);
  }
  let mode='delta';
  if(changed.length<=5) {
    await Promise.all(changed.map(async p=>{
      const raw='https://raw.githubusercontent.com/'+REPO+'/v'+target+'/'+p;
      try {
        const data=await downloadArchive(raw,{fetchImpl:request,maxBytes:4*1024*1024,timeoutMs:8000,raw:true});
        if(digest(data)!==m.files[p])invalid();
        files.set(p,data);
      } catch(e){if(!['download','timeout','rateLimit'].includes(e.reason))throw e;}
    }));
  }
  if(files.size!==paths.length){
    const zip=await get('runtime.zip',MAX);
    if(digest(zip)!==m.archive)invalid();
    for(const [p,data] of unpack(zip,m.files))files.set(p,data);
    mode='runtime';
  }
  const pkg=JSON.parse(files.get('package.json').toString());
  if(pkg.name!=='codex-capsule'||pkg.version!==target)invalid();
  const slot='runtime-'+randomUUID(),dest=join(app,slot);
  const pending=join(app,'runtime.pending');
  if(await local(pending))throw new UpdateError('busy');
  await mkdir(dest);
  try {
    for(const [p,data] of files) {
      const path=join(dest,p);
      await mkdir(dirname(path),{recursive:true});
      await writeFile(path,data,{flag:'wx'});
    }
    const ticket={slot,version:target,mode,count:changed.length};
    const tmp=join(dest,'ticket.tmp');
    await writeFile(tmp,JSON.stringify(ticket));
    await rename(tmp,pending);
    return ticket;
  }catch(e){await rm(dest,{force:true,recursive:true});throw e;}
}
