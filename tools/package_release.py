"""Build reproducible full and runtime-only Windows release archives from Git."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

def git(*args):
    return subprocess.check_output(['git', *args])

def sha(data):
    return hashlib.sha256(data).hexdigest()

def write_asset(path, data):
    path.write_bytes(data)
    path.with_name(path.name + '.sha256').write_text(
        f'{sha(data)}  {path.name}\n', encoding='ascii')

def archive(path, files):
    with ZipFile(path, 'w') as z:
        for name, data in sorted(files.items()):
            z.writestr(ZipInfo(name), data, compress_type=ZIP_DEFLATED, compresslevel=9)
    write_asset(path, path.read_bytes())

def build(out, rev):
    out.mkdir(parents=True, exist_ok=True)
    names = git('ls-tree','-r','--name-only',rev).decode().splitlines()
    files = {name:git('show',rev+':'+name) for name in names if not name.startswith('.github/')}
    version = json.loads(files['package.json'])['version']
    runtime = {k:v for k,v in files.items() if k=='package.json' or (
        k.startswith(('agy-capsule/agy_capsule/','codex/')) and k.endswith('.mjs') and not k.endswith('.test.mjs'))}
    base = {k:sha(v) for k,v in files.items() if k.endswith(('.cs','.ps1','.cmd')) and not k.endswith('.test.ps1')}
    archive(out/f'codex-capsule-{version}-windows-x64.zip', files)
    archive(out/'runtime.zip',runtime)
    manifest = dict(schema=1,version=version,base=base,files={k:sha(v) for k,v in runtime.items()},
                    archive=sha((out/'runtime.zip').read_bytes()))
    write_asset(out/'manifest.json',json.dumps(manifest,sort_keys=True,indent=2).encode())
    print(version, len(runtime), 'runtime files,', len(files), 'total')

if __name__=='__main__':
    cli=argparse.ArgumentParser()
    cli.add_argument('out',type=Path)
    cli.add_argument('--rev',default='HEAD')
    args=cli.parse_args()
    build(args.out,args.rev)
