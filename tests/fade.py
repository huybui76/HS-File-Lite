import subprocess,json,time,io,base64,sys
from pathlib import Path
from PIL import Image,ImageStat
import tempfile
tmp=tempfile.TemporaryDirectory()
player=Path(sys.argv[1])/'Contents/Helpers/HS File Player.app/Contents/MacOS/hs-player'
for name in ('red','blue','green'):
 Image.new('RGB',(1920,1080),name).save(Path(tmp.name)/(name+'.png'))
p=subprocess.Popen([str(player)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
def op(action,**kw):
 print(json.dumps(dict(op=action,**kw)),file=p.stdin,flush=True)
 return json.loads(p.stdout.readline())
def path(name):return str(Path(tmp.name)/(name+'.png'))
def stage(name):assert op('preload',slide=path(name))['queued']
cfg=dict(route='Program',name='Test',w=1920,h=1080,fps=60,fit='Fit',uid='',pair=0,delay=0)
def take(name,fade):
 t=time.monotonic()
 r=op('take',slide=path(name),title=name,config=cfg,fade=fade)
 print('take',name,round(1000*(time.monotonic()-t),1),'ms')
 assert not r['error'],r
def sample(dur):
 start=time.monotonic();frames=[];last=-1;counts=[]
 while time.monotonic()-start<dur:
  t=time.monotonic();x=op('status',monitor=True,lastFrame=last)
  counts.append(x['rendered'])
  if x.get('thumb'):
   last=x['frameID'];frames.append((round((t-start)*1000),base64.b64decode(x['thumb'])))
  time.sleep(max(0,.0155-time.monotonic()+t))
 out=[]
 for t,b in frames:
  im=Image.open(io.BytesIO(b)).convert('RGB')
  out.append((t,tuple(round(v,2) for v in ImageStat.Stat(im.resize((24,16))).mean)))
 print('ticks',max(counts),'distinct',len(set(v for t,v in out)),'black',sum(max(v)<3 for t,v in out),out[::max(1,len(out)//4)])
 assert out and not any(max(v)<3 for t,v in out)

 return out
try:
 stage('red');stage('blue');stage('green');time.sleep(.45)
 take('red',.5);sample(.4)
 take('blue',.5);f=sample(.7)
 assert f[0][1][0]>215 and f[-1][1][2]>215 and any(a>100 and b>100 for t,(a,g,b) in f)
 take('green',.5);time.sleep(.14);take('red',.5);f=sample(.7)
 assert f[0][1][2]>100 and f[-1][1][0]>220
 take('blue',0);f=sample(.35)
 assert f[-1][1][2]>215 and not any(a>100 and b>100 for t,(a,g,b) in f)
 print(op('stop')['title'],'PASS')
finally:
 p.stdin.close();p.wait(timeout=5)
 tmp.cleanup()
