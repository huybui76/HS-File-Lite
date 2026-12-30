"""Package the Windows Rust app, libmpv runtime, media tools, and offline WebView2."""
import argparse
import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
version = json.loads((root / 'src-tauri/tauri.conf.json').read_text(encoding='utf-8'))['version']
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('exe', type=Path, help='release build of hs-file.exe')
parser.add_argument('tools', type=Path, help='legacy tools directory containing nsis/mac/makensis')
parser.add_argument('webview', type=Path, help='Microsoft WebView2 Evergreen Standalone Installer x64')
parser.add_argument('--media', type=Path, default=root.parents[1] / 'HS File' / 'Windows' / 'app' / 'bin')
parser.add_argument('--runtime', type=Path, required=True, help='libmpv x64 runtime, WebView2Loader, Vulkan loader, and licenses')
parser.add_argument('--makensis', type=Path, help='explicit NSIS compiler path')
parser.add_argument('--out', type=Path, default=root.parent / 'Builds' / version)
args = parser.parse_args()
media = args.media.resolve(strict=True)
runtime = args.runtime.resolve(strict=True)
for required in ('libmpv-2.dll', 'WebView2Loader.dll', 'vulkan-1.dll', 'licenses'):
    if not (runtime / required).exists():
        parser.error(f'Missing Windows playback runtime: {runtime / required}')
for required in ('ffmpeg.exe', 'ffprobe.exe', 'LICENSE', 'README.txt'):
    if not (media / required).is_file():
        parser.error(f'Missing media distribution file: {media / required}')

windows = os.name == 'nt'
nsis = args.tools.resolve() / 'nsis'
makensis = (args.makensis or nsis / ('Bin/makensis.exe' if windows else 'mac/makensis')).resolve(strict=True)
host_ffmpeg = media / 'ffmpeg.exe' if windows else shutil.which('ffmpeg')
if host_ffmpeg is None:
    parser.error('Install FFmpeg on the packaging host to generate the playback check clip.')

with tempfile.TemporaryDirectory(prefix='hs-lite-win-') as folder:
    stage = Path(folder)
    dist = stage / 'dist'
    dist.mkdir()
    shutil.copy2(args.exe.resolve(strict=True), dist / 'HS File Lite.exe')
    for name in ('libmpv-2.dll', 'WebView2Loader.dll', 'vulkan-1.dll'):
        shutil.copy2(runtime / name, dist / name)
    shutil.copytree(runtime / 'licenses', dist / 'licenses')
    shutil.copytree(media, dist / 'bin')
    shutil.copy2(root / 'src-tauri/icons/icon.ico', stage / 'icon.ico')
    shutil.copy2(args.webview.resolve(strict=True), stage / 'WebView2Setup.exe')
    shutil.copy2(root / 'windows/setup-rust.nsi', stage / 'setup.nsi')
    subprocess.run([
        host_ffmpeg, '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
        '-i', 'testsrc2=size=64x64:rate=30', '-t', '1', '-an',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
        stage / 'playback-check.mp4',
    ], check=True)
    prefix = '/' if windows else '-'
    env = {**os.environ}
    if not windows and not args.makensis:
        env['NSISDIR'] = str(nsis)
    subprocess.run([
        makensis, f'{prefix}INPUTCHARSET', 'UTF8', f'{prefix}V2',
        f'{prefix}DAPP_VERSION={version}', 'setup.nsi',
    ], cwd=stage, env=env, check=True)
    installer = stage / f'HS-File-Lite-{version}-Windows-x64-Rust-Setup.exe'
    seven_zip = args.tools.resolve() / ('7z.exe' if windows else '7zz')
    if seven_zip.is_file():
        subprocess.run([seven_zip, 't', '-bso0', installer], check=True)
    args.out.mkdir(parents=True, exist_ok=True)
    print(shutil.copy2(installer, args.out))
