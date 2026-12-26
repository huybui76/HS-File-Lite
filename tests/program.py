"""Run with python3 tests/program.py '/path/to/HS File.app' on macOS."""
import json
import subprocess
import sys
import tempfile
import time
from pathlib import Path

def verify(player, video, still):
    def request(op, **args):
        print(json.dumps(dict(op=op, **args)), file=player.stdin, flush=True)
        return json.loads(player.stdout.readline())

    assert all(not d['main'] for d in request('screens')['screens'])
    config = dict(route='Preview', name='Test', w=640, h=360, fps=30,
                  fit='Fit', uid='', pair=0, delay=0)
    result = request('take', path=str(video), title='Test', config=config, volume=0, speed=1)
    assert not result['error'], result
    time.sleep(.6)
    for target in [7, 1, 9, 4, 2, 8]:
        result = request('seek', time=target)
        assert abs(result['time'] - target) < .07, result
        deadline = time.monotonic() + 4
        while time.monotonic() < deadline:
            state = request('status')
            assert target - .02 <= state['time'] < target + 1, state
            if not state['seeking'] and state['time'] > target + .04:
                break
            time.sleep(.02)
        else:
            raise AssertionError(('Playback did not resume',target,state))
    missing = dict(config, route='Display', display='missing')
    assert request('config', config=missing)['error']
    assert request('status')['route'] == 'Preview'
    result = request('take', slide=str(still), title='Ảnh', config=config)
    assert not result['error'], result
    for _ in range(40):
        time.sleep(.05)
        if request('status', monitor=True).get('thumb'):
            break
    else:
        raise AssertionError('No Program frame')
    fallback = request('take', path=str(video), title='Local', config=missing, volume=0, speed=1)
    assert not fallback['error'] and fallback['route'] == 'Program', fallback
    assert request('seek', time=3)['time'] == 3
    assert not request('stop')['title']

if __name__ == '__main__':
    binary = Path(sys.argv[1]).resolve() / 'Contents/Helpers/HS File Player.app/Contents/MacOS/hs-player'
    with tempfile.TemporaryDirectory() as folder:
        video = Path(folder) / 'demo.mp4'
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-f', 'lavfi', '-i',
                        'testsrc2=s=640x360:d=12', '-c:v', 'libx264', '-preset',
                        'ultrafast', str(video)], check=True)
        with subprocess.Popen([str(binary)], stdin=subprocess.PIPE,
                              stdout=subprocess.PIPE, text=True) as player:
            verify(player, video, Path(__file__).resolve().parents[1] / 'ui/visuals.png')
        assert player.returncode == 0
        print('PASS Program seek, resume, missing display, still, stop')
