"""Exercise repeated takes with local silent video and still-image fixtures."""
import subprocess, time, json, sys, os
from pathlib import Path
app=Path(sys.argv[1])
fixtures=Path(sys.argv[2])
player=app/'Contents/Helpers/HS File Player.app/Contents/MacOS/hs-player'
p=subprocess.Popen([str(player)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
def call(op,**kw):
 print(json.dumps(dict(op=op,**kw)),file=p.stdin,flush=True)
 r=json.loads(p.stdout.readline())
 assert not r.get('error'),r
 return r
def mem():
 return int(subprocess.check_output(['ps','-p',str(p.pid),'-o','rss=']))//1024
cfg=dict(route='Program',name='Program',w=1920,h=1080,fps=60,fit='Fit',uid='',pair=0,delay=0,silent=True)
start=time.monotonic()
try:
 for i in range(1000):
  video=i%20==0
  name='motion.mp4' if video else ['photo.jpg','a.png'][i%2]
  path=str((fixtures/name).resolve())
  a=call('take',title=name,config=cfg,fade=.04 if i%5==1 else 0,volume=0,**{('path' if video else 'slide'):path})
  end=time.monotonic()+3
  while True:
   time.sleep(.012)
   r=call('status',monitor=False,monitorHz=0)
   assert r['seq']==a['seq'] and r['title']==name
   if r['rendered'] and not r['transitioning'] and (not video or r['decoded']>=2):break
   assert time.monotonic()<end,r
  if (i+1)%100==0:print(i+1,mem(),'MiB',round(time.monotonic()-start,1),'s',flush=True)
 print('PASS',flush=True)
finally:
 call('stop');p.stdin.close();p.wait(timeout=5)
