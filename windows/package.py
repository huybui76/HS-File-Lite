"""Run with the directory containing the Electron x64 ZIP and NSIS as argument."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import zipfile

here = Path(__file__).resolve().parent
source = here.parent
shared = source.parents[1] / 'HS File' / 'Windows' / 'app'
tools = Path(sys.argv[1]).resolve()
version = json.loads((source / 'src-tauri/tauri.conf.json').read_text())['version']

def stage(folder):
    folder.mkdir(parents=True, exist_ok=True)
    for name in ('icon.ico', 'performance.js', 'preload.js'):
        shutil.copy2(shared / name, folder)
    shutil.copytree(shared / 'bin', folder / 'bin')
    shutil.copytree(source / 'ui', folder / 'ui')
    shutil.copy2(here / 'windows.js', folder / 'ui')
    shutil.copy2(here / 'main.js', folder)
    package = dict(name='hs-file-lite', productName='HS File Lite', version=version, main='main.js')
    (folder / 'package.json').write_text(json.dumps(package))
    index = folder / 'ui/index.html'
    html = index.read_text()
    policy = next(line for line in (shared / 'ui/index.html').read_text().splitlines() if 'Content-Security-Policy' in line)
    index.write_text(html.replace('<script src="app.js"', policy+'\n<script src="windows.js" defer></script>\n<script src="app.js"'))

def build(work):
    dist = work / 'dist'
    with zipfile.ZipFile(tools / 'electron-v45.8.2-win32-x64.zip') as archive:
        for entry in archive.namelist():
            if entry != 'resources/default_app.asar':
                archive.extract(entry, dist)
    (dist / 'electron.exe').rename(dist / 'HS File Lite.exe')
    stage(dist / 'resources/app')
    shutil.copy2(here / 'setup.nsi', work)
    with (work / 'remove.nsh').open('w') as script:
        for item in sorted(dist.rglob('*'),key=lambda f:-len(f.parts)):
            name = str(item.relative_to(dist)).replace('/','\\')
            print(('RMDir' if item.is_dir() else 'Delete')+' "$INSTDIR\\'+name+'"',file=script)
    import os
    nsis = tools / 'nsis'
    subprocess.run([nsis / 'mac/makensis','-INPUTCHARSET','UTF8','-V2','setup.nsi'],
                   cwd=work,env={**os.environ,'NSISDIR':str(nsis)},check=True)
    installer = work / f'HS-File-Lite-{version}-Windows-x64-Setup.exe'
    subprocess.run([tools/'7zz','t','-bso0',installer],check=True)
    output = source.parent / 'Builds' / version
    output.mkdir(parents=True,exist_ok=True)
    print(shutil.copy2(installer,output))

if __name__ == '__main__':
    if len(sys.argv)>2:
        stage(Path(sys.argv[2]))
    else:
        with tempfile.TemporaryDirectory() as work:
            build(Path(work))
