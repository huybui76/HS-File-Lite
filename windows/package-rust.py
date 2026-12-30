"""Bundle an x64 Rust build with the existing media tools and WebView2 bootstrapper."""
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
exe, tools, webview = map(lambda arg: Path(arg).resolve(strict=True), sys.argv[1:4])
media = root.parents[1] / 'HS File' / 'Windows' / 'app' / 'bin'

with tempfile.TemporaryDirectory(prefix='hs-lite-win-') as folder:
    stage = Path(folder)
    dist = stage / 'dist'
    dist.mkdir()
    shutil.copy2(exe, dist / 'HS File Lite.exe')
    for runtime in map(Path, sys.argv[4:]):
        shutil.copy2(runtime, dist)
    shutil.copytree(media, dist / 'bin')
    shutil.copy2(root / 'src-tauri/icons/icon.ico', stage / 'icon.ico')
    shutil.copy2(webview, stage / 'WebView2Setup.exe')
    shutil.copy2(root / 'windows/setup-rust.nsi', stage / 'setup.nsi')
    nsis = tools / 'nsis'
    subprocess.run([nsis / 'mac/makensis', '-INPUTCHARSET', 'UTF8', '-V2', 'setup.nsi'],
                   cwd=stage, env={**os.environ, 'NSISDIR': str(nsis)}, check=True)
    installer = stage / 'HS-File-Lite-0.6.7-Windows-x64-Rust-Setup.exe'
    subprocess.run([tools / '7zz', 't', '-bso0', installer], check=True)
    dest = root.parent / 'Builds' / '0.6.7'
    dest.mkdir(parents=True, exist_ok=True)
    print(shutil.copy2(installer, dest))
