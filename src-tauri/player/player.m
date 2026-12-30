#import <Cocoa/Cocoa.h>
#import <AVFoundation/AVFoundation.h>
#import <CoreAudio/CoreAudio.h>
#import <Metal/Metal.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <dlfcn.h>

@protocol HSShare
-(instancetype)initWithName:(NSString*)name device:(id<MTLDevice>)device options:(NSDictionary*)options;
-(void)publishFrameTexture:(id<MTLTexture>)tex onCommandBuffer:(id<MTLCommandBuffer>)cmd imageRegion:(NSRect)region flipped:(BOOL)flipped;
-(BOOL)hasClients;
-(void)stop;
@end
typedef struct {const char *name,*groups;bool video,audio;} Sender;
typedef struct {int width,height; uint32_t fourcc;int fps,den;float aspect;int format;int64_t tc;void *data;int stride;const char *metadata;int64_t timestamp;} VideoFrame;
static void *ndi,*(*createSender)(Sender*);
static void (*sendFrame)(void*,VideoFrame*),(*destroySender)(void*);
static int (*receivers)(void*,uint32_t);
static id<HSShare> syphon;
static id<MTLDevice> gpu;
static id<MTLCommandQueue> queue;
static id<MTLTexture> texture;
static CIContext *ci;
static CGColorSpaceRef space;
static NSMutableData *pixels,*nextPixels;
static NSString *error=@"",*source=@"",*route=@"",*label=@"";
static NSDictionary *config=@{};
static AVPlayer *player;
static AVPlayerItemVideoOutput *output;
static BOOL silent,dirty=YES,monitorDirty;
static double lastEncode,monitorHz=60;
static unsigned long long decoded,loops;
static AVURLAsset *warmAsset;
static NSArray *warmKey;
static AVPlayer *standby;
static AVPlayerItemVideoOutput *standbyOutput;
static BOOL standbyReady,standbySilent,usedStandby;
static double standbyIn,fadeDeadline;
static unsigned movingBlendFrames;
static void clearStandby(void){
 [standby cancelPendingPrerolls];[standby pause];standby=nil;standbyOutput=nil;standbyReady=NO;
}
static AVPlayerItemVideoOutput *videoOutput(void){
 return [[AVPlayerItemVideoOutput alloc]initWithPixelBufferAttributes:@{(id)kCVPixelBufferPixelFormatTypeKey:@(kCVPixelFormatType_32BGRA),(id)kCVPixelBufferMetalCompatibilityKey:@YES}];
}
// One muted decoder, primed at the upcoming clip's actual trim point.
static void prerollWhenReady(AVPlayer *candidate,int retries){
 if(standby!=candidate||candidate.status==AVPlayerStatusFailed)return;
 if(candidate.status!=AVPlayerStatusReadyToPlay){
  if(retries>0)dispatch_after(dispatch_time(DISPATCH_TIME_NOW,10*NSEC_PER_MSEC),dispatch_get_main_queue(),^{prerollWhenReady(candidate,retries-1);});
  return;
 }
 if(standbySilent)for(AVPlayerItemTrack *t in candidate.currentItem.tracks)if([t.assetTrack.mediaType isEqual:AVMediaTypeAudio])t.enabled=NO;
 [candidate prerollAtRate:1 completionHandler:^(BOOL ready){
  dispatch_async(dispatch_get_main_queue(),^{if(standby==candidate)standbyReady=ready;});
 }];
}
static void prime(double start,BOOL mute){
 if(standby&&standbyIn==start&&standbySilent==mute)return;
 clearStandby();standbyIn=start;standbySilent=mute;
 AVPlayerItem *item=[AVPlayerItem playerItemWithAsset:warmAsset];
 standbyOutput=videoOutput();[item addOutput:standbyOutput];
 AVPlayer *candidate=[AVPlayer playerWithPlayerItem:item];
 standby=candidate;candidate.muted=YES;
 [candidate seekToTime:CMTimeMakeWithSeconds(start,60000) toleranceBefore:kCMTimeZero toleranceAfter:kCMTimeZero completionHandler:^(BOOL done){
  dispatch_async(dispatch_get_main_queue(),^{if(done)prerollWhenReady(candidate,100);});
 }];
}
static dispatch_source_t timer;
static int timerRate;
static void pace(int hz){
 if(hz==timerRate||!timer)return;
 timerRate=hz;
 dispatch_source_set_timer(timer,DISPATCH_TIME_NOW,NSEC_PER_SEC/hz,150000);
}
static NSString *pushDir;
static AVPlayer *outgoingPlayer;
static AVPlayerItemVideoOutput *outgoingVideo;
static NSDictionary *outgoingConfig;
static double outgoingEnd;
static void releaseOutgoing(void){
 [outgoingPlayer pause];outgoingPlayer=nil;outgoingVideo=nil;outgoingConfig=nil;
}
static CIImage *monitorFrame,*ungradedFrame,*frozenFrame;
static BOOL previousBlack;
static CIImage *frame,*slide,*canvas,*hold;
static double staticPauseAt, fadePausedAt, outgoingPausedRate;
static double cameraZoom=1,pageZoom=1,scrollDuration=0,scrollY=0;
static double fadeStart,fadeLength,elapsed,lastTick,entered,finish,lower,speed=1,vol=.8;
static BOOL loop,paused,black,freeze,ended,mediaFailed;
static int W=1920,H=1080,F=30,frames,dropped,actual,sequence;
static NSArray *box;
static double now(void){return NSProcessInfo.processInfo.systemUptime;}
static double seconds(CMTime t){double x=CMTimeGetSeconds(t);return isfinite(x)?x:0;}
static NSArray *devices(void){
 NSMutableArray *a=[NSMutableArray array];
 AudioObjectPropertyAddress addr={kAudioHardwarePropertyDevices,kAudioObjectPropertyScopeGlobal,0};
 UInt32 n=0;AudioObjectGetPropertyDataSize(1,&addr,0,NULL,&n);
 AudioDeviceID *ids=calloc(1,n);
 AudioObjectGetPropertyData(1,&addr,0,NULL,&n,ids);
 for(int i=0;i<n/4;i++){
  AudioDeviceID d=ids[i];UInt32 len=0;
  AudioObjectPropertyAddress pa={kAudioDevicePropertyStreamConfiguration,kAudioObjectPropertyScopeOutput,0};
  if(AudioObjectGetPropertyDataSize(d,&pa,0,NULL,&len)||!len)continue;
  AudioBufferList *list=calloc(1,len);int count=0;
  if(!AudioObjectGetPropertyData(d,&pa,0,NULL,&len,list))
   for(int j=0;j<list->mNumberBuffers;j++)count+=list->mBuffers[j].mNumberChannels;
  free(list);if(!count)continue;
  CFStringRef name=NULL;len=sizeof(name);pa.mSelector=kAudioObjectPropertyName;pa.mScope=kAudioObjectPropertyScopeGlobal;
  AudioObjectGetPropertyData(d,&pa,0,NULL,&len,&name);
  CFStringRef uid=NULL;pa.mSelector=kAudioDevicePropertyDeviceUID;
  AudioObjectGetPropertyData(d,&pa,0,NULL,&len,&uid);
  if(name&&uid)[a addObject:@{@"id":@(d),@"name":(__bridge NSString*)name,@"uid":(__bridge NSString*)uid,@"channels":@(count)}];
  if(name)CFRelease(name);if(uid)CFRelease(uid);
 }
 free(ids);return a;
}
#import "sound.h"
#import "tap.h"
#import "capture.h"
#import "camera.h"
#import "stats.h"
#include "display.h"
#include "slide-cache.h"
static void closeRoute(void){
 hideWall();
 [syphon stop];syphon=nil;if(ndi){sendFrame(ndi,NULL);destroySender(ndi);}ndi=NULL;pixels=nil;nextPixels=nil;texture=nil;route=@"";label=@"";
}
static void configure(NSDictionary *c){
 int w=[c[@"w"] intValue],h=[c[@"h"] intValue],f=[c[@"fps"] intValue];
 if(w<16||w>8192||h<16||h>8192||w*h>34000000||f<1||f>120){error=@"Canvas hoặc FPS không hợp lệ";return;}
 NSString *kind=c[@"route"]?:@"",*name=c[@"name"]?:@"HS File";
 if([kind isEqual:@"NDI"]&&w%2){error=@"NDI cần chiều rộng chẵn";return;}
 NSScreen *target=nil;
 if([kind isEqual:@"Display"]){
  name=c[@"display"];target=lookupScreen(name);
  if(!target||!NSEqualSizes([target convertRectToBacking:target.frame].size,CGSizeMake(w,h))){error=@"Màn hình không khả dụng. Tải lại danh sách.";return;}
 }
 config=c;
 if(![route isEqual:kind]||![name isEqual:label]){
  closeRoute();
  if(target){openWall(target,name,w,h);}else if([kind isEqual:@"Syphon"]){
   if(!NSClassFromString(@"SyphonMetalServer"))dlopen("/Applications/OBS.app/Contents/Frameworks/Syphon.framework/Syphon",RTLD_LOCAL|RTLD_NOW);
   if(!NSClassFromString(@"SyphonMetalServer"))dlopen("/Applications/Chataigne.app/Contents/Frameworks/Syphon.framework/Syphon",RTLD_LOCAL|RTLD_NOW);
   syphon=[(id<HSShare>)[NSClassFromString(@"SyphonMetalServer") alloc] initWithName:name device:gpu options:nil];
   if(!syphon){error=@"Thiếu Syphon Metal (OBS hoặc Chataigne)";return;}
  }else if([kind isEqual:@"NDI"]){
   static void *lib;if(!lib)lib=dlopen("/usr/local/lib/libndi.dylib",RTLD_LOCAL|RTLD_NOW);
   if(lib){
    createSender=dlsym(lib,"NDIlib_send_create");destroySender=dlsym(lib,"NDIlib_send_destroy");
    receivers=dlsym(lib,"NDIlib_send_get_no_connections");sendFrame=dlsym(lib,"NDIlib_send_send_video_async_v2");
    bool (*initialize)(void)=dlsym(lib,"NDIlib_initialize");
    Sender desc={name.UTF8String,NULL,false,false};
    if(initialize&&initialize()&&createSender&&destroySender&&receivers&&sendFrame)ndi=createSender(&desc);
   }
   if(!ndi){error=@"Không khởi động được NDI Runtime";return;}
  }
  route=kind;label=name;
 }
 if(F!=f){lastTick=0;if(surface)resetOutputStats();}
 W=w;H=h;F=f;
 if(syphon&&(!texture||texture.width!=w||texture.height!=h)){
  MTLTextureDescriptor *desc=[MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatBGRA8Unorm width:w height:h mipmapped:NO];
  desc.usage=MTLTextureUsageRenderTarget|MTLTextureUsageShaderRead|MTLTextureUsageShaderWrite;
  texture=[gpu newTextureWithDescriptor:desc];
 }
 if(ndi&&pixels.length!=w*h*4){sendFrame(ndi,NULL);pixels=[NSMutableData dataWithLength:w*h*4];nextPixels=[NSMutableData dataWithLength:w*h*4];}
}
static CIImage *fit(CIImage *in,CGRect dest,NSString *mode,double zoom,double x,double y,double angle){
 if(!in||CGRectIsEmpty(in.extent))return nil;
 CGRect r=in.extent;double a=dest.size.width/r.size.width,b=dest.size.height/r.size.height;
 if(![mode isEqual:@"Stretch"])a=b=[mode isEqual:@"Fill"]?MAX(a,b):MIN(a,b);
 CGAffineTransform t=CGAffineTransformMakeTranslation(CGRectGetMidX(dest)+x,CGRectGetMidY(dest)-y);
 t=CGAffineTransformRotate(t,-angle*M_PI/180);
 t=CGAffineTransformScale(t,a*zoom,b*zoom);
 t=CGAffineTransformTranslate(t,-CGRectGetMidX(r),-CGRectGetMidY(r));
 return [in imageByApplyingTransform:t];
}
// Local scale acts on the source axes, output scale on the canvas axes.
static CIImage *gradeImage(CIImage *image, NSDictionary *g);
static CIImage *compose(CIImage *pic,CGRect bounds,CIImage *bg,NSDictionary *cfg,NSString *mode,double zoom,double x,double y){
 NSDictionary *local=cfg[@"clip"];
 double z=[local[@"zoom"] doubleValue]?:1;
 CIImage *im=fit(gradeImage(pic,local[@"grade"]),bounds,local[@"fit"]?:mode,z,0,0,0);
 double cx=CGRectGetMidX(bounds),cy=CGRectGetMidY(bounds);
 CGAffineTransform t=CGAffineTransformMakeTranslation(cx+x,cy-y);
 t=CGAffineTransformRotate(t,-[cfg[@"angle"] doubleValue]*M_PI/180);
 t=CGAffineTransformScale(t,zoom*([cfg[@"zoomX"] doubleValue]?:1),zoom*([cfg[@"zoomY"] doubleValue]?:1));
 t=CGAffineTransformTranslate(t,[local[@"x"] doubleValue],-[local[@"y"] doubleValue]);
 t=CGAffineTransformRotate(t,-[local[@"angle"] doubleValue]*M_PI/180);
 t=CGAffineTransformScale(t,[local[@"zoomX"] doubleValue]?:1,[local[@"zoomY"] doubleValue]?:1);
 t=CGAffineTransformTranslate(t,-cx,-cy);
 return [[[im imageByApplyingTransform:t] imageByCompositingOverImage:bg] imageByCroppingToRect:bounds];
}
static unsigned seekID;
static BOOL seeking;
static double seekTarget;
static void seekAttempt(double t,unsigned attempt){
 unsigned request=++seekID;seeking=YES;seekTarget=MAX(0,t);
 AVPlayer *target=player;
 if(!target){seeking=NO;return;}
 // Flush old sound and resume only from the most recent completed seek.
 [target pause];target.muted=YES;clearAudioQueue();
 [target.currentItem cancelPendingSeeks];
 CMTime tolerance=attempt?CMTimeMake(1,30):kCMTimeZero;
 [player seekToTime:CMTimeMakeWithSeconds(MAX(0,t),60000) toleranceBefore:kCMTimeZero toleranceAfter:tolerance completionHandler:^(BOOL finished){
  dispatch_async(dispatch_get_main_queue(),^{
   if(request!=seekID||player!=target)return;
   seeking=NO;
   target.muted=silent||!linked;
   if(!finished){paused=YES;mediaFailed=decoded==0;error=@"Không tua được đến vị trí đã chọn";return;}
   if(!paused&&!ended){restartSound();target.rate=speed;}
  });
 }];
 ended=NO;
 // A decoder can leave an exact seek pending after several rapid jumps.
 // Retry only the current request, never a superseded cue or stopped item.
 dispatch_after(dispatch_time(DISPATCH_TIME_NOW,900*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
  if(!seeking||request!=seekID||player!=target)return;
  if(attempt<2){seekAttempt(t,attempt+1);return;}
  ++seekID;seeking=NO;paused=YES;[target.currentItem cancelPendingSeeks];
  target.muted=silent||!linked;mediaFailed=decoded==0;error=@"Tua quá thời gian. Hãy chọn lại vị trí.";
 });
}
static void seek(double t){seekAttempt(t,0);}
static BOOL waitingForFrame;
static double monitorUntil;
static void encodeMonitor(void);
static void updateOutgoing(CGRect bounds,CIImage *bg){
  if(outgoingPlayer){
   CMTime t=outgoingPlayer.currentTime;
   if(outgoingEnd>0&&seconds(t)>=outgoingEnd)releaseOutgoing();
   else if([outgoingVideo hasNewPixelBufferForItemTime:t]){
    CVPixelBufferRef buf=[outgoingVideo copyPixelBufferForItemTime:t itemTimeForDisplay:nil];
    if(buf){
     movingBlendFrames++;NSDictionary *c=outgoingConfig;
     hold=compose([CIImage imageWithCVPixelBuffer:buf],bounds,bg,c,c[@"fit"],[c[@"zoom"] doubleValue]?:1,[c[@"x"] doubleValue],[c[@"y"] doubleValue]);
     CVPixelBufferRelease(buf);
    }
   }
  }
}
static double gradeComponent(NSDictionary *grade, NSString *key, double fallback, double lo, double hi){
 NSNumber *value=grade[key];
 if(![value isKindOfClass:NSNumber.class]||!isfinite(value.doubleValue))return fallback;
 return fmax(lo,fmin(hi,value.doubleValue));
}
static CIImage *gradeImage(CIImage *image, NSDictionary *g){
 if(![g isKindOfClass:NSDictionary.class])return image;
 double brightness=gradeComponent(g,@"brightness",0,-100,100);
 double contrast=gradeComponent(g,@"contrast",100,0,200)/100;
 double temp=gradeComponent(g,@"temperature",0,-100,100)/100;
 double red=gradeComponent(g,@"red",255,0,255)/255;
 double green=gradeComponent(g,@"green",255,0,255)/255;
 double blue=gradeComponent(g,@"blue",255,0,255)/255;
 if(brightness==0&&contrast==1&&temp==0&&red==1&&green==1&&blue==1)return image;
 double exposure=1+brightness/100;
 double r=red*(1+.22*temp)*exposure, b=blue*(1-.22*temp)*exposure, g0=green*exposure;
 double pivot=.18*(1-contrast);
 return [image imageByApplyingFilter:@"CIColorMatrix" withInputParameters:@{
  @"inputRVector":[CIVector vectorWithX:r*contrast Y:0 Z:0 W:0],
  @"inputGVector":[CIVector vectorWithX:0 Y:g0*contrast Z:0 W:0],
  @"inputBVector":[CIVector vectorWithX:0 Y:0 Z:b*contrast W:0],
  @"inputBiasVector":[CIVector vectorWithX:r*pivot Y:g0*pivot Z:b*pivot W:0]
 }];
}
static void publish(CIImage *send,CGRect bounds,double time){
 if(!black){
  ungradedFrame=send;
  if(freeze&&!frozenFrame)frozenFrame=send;
 }
 if(black)send=[[CIImage imageWithColor:CIColor.blackColor] imageByCroppingToRect:bounds];
 if(surface&&!black)send=gradeImage(send,config[@"grade"]);
 monitorFrame=send;
 if(!freeze||black!=previousBlack)monitorDirty=YES;
 previousBlack=black;
 if(surface){showFrame(send,bounds);}else if(syphon&&texture){
  id<MTLCommandBuffer> cmd=[queue commandBuffer];
  [ci render:send toMTLTexture:texture commandBuffer:cmd bounds:bounds colorSpace:space];
  [syphon publishFrameTexture:texture onCommandBuffer:cmd imageRegion:bounds flipped:NO];[cmd commit];
 }else if(ndi){
  [ci render:send toBitmap:pixels.mutableBytes rowBytes:4*W bounds:bounds format:kCIFormatBGRA8 colorSpace:space];
  VideoFrame v={W,H,0x41524742,F,1,(float)W/H,1,INT64_MAX,pixels.mutableBytes,W*4,NULL,0};
  sendFrame(ndi,&v);NSMutableData *swap=pixels;pixels=nextPixels;nextPixels=swap;
 }
 if(time<monitorUntil&&(hold||(slide&&time<fadeStart+fadeLength+.10)))encodeMonitor();
 frames++;
}
static void keepOutgoing(double time){
 if(!waitingForFrame||!hold||!outgoingPlayer)return;
 CGRect bounds=CGRectMake(0,0,W,H);
 CIImage *bg=[[CIImage imageWithColor:CIColor.blackColor] imageByCroppingToRect:bounds];
 updateOutgoing(bounds,bg);publish(hold,bounds,time);
}
static void tick(void){
 if(!source.length&&!black){pace(2);return;}
 if(!surface&&!dirty&&!waitingForFrame&&!hold&&!stream&&!cameraLive&&!scrollDuration&&!syphon&&!ndi&&
    ((!player&&slide)||(player&&ended))){
  actual=0;pace(2);return;
 }
 double time=now();
 if(time+(wallLink?.003:.0003)<lastTick)return;
 // Only the active timeline has frame deadlines. Static slides and
 // frames held after playback should not accrue dropped video frames.
 BOOL moving=(!paused&&!ended&&(player||stream||cameraLive||scrollDuration>0))||(hold&&!fadePausedAt&&time<fadeStart+fadeLength);
 if(moving&&!black&&!freeze&&lastTick&&time-lastTick>1.0/F&&source.length)dropped+=floor((time-lastTick)*F);
 lastTick=lastTick&&time-lastTick<1.0/F?lastTick+1.0/F:time+1.0/F;
 if(time-elapsed>=1){actual=round(frames/(time-elapsed));frames=0;elapsed=time;}
 BOOL fresh=NO;
 if(player){
  if(player.status==AVPlayerStatusFailed||player.currentItem.status==AVPlayerItemStatusFailed){mediaFailed=YES;error=player.currentItem.error.localizedDescription?:@"Không đọc được nguồn";return;}
  CMTime t=player.currentTime;double duration=seconds(player.currentItem.duration),at=seconds(t);
  // AVFoundation may offer a still frame while the audio device is priming.
  if(seeking&&!(freeze&&frozenFrame)){keepOutgoing(time);return;}
  if(linked&&!frame&&!paused&&!ended&&(player.timeControlStatus!=AVPlayerTimeControlStatusPlaying||at<=lower+0.001)){keepOutgoing(time);return;}
  if([output hasNewPixelBufferForItemTime:t]){
   CVPixelBufferRef buf=[output copyPixelBufferForItemTime:t itemTimeForDisplay:nil];
   if(buf){fresh=YES;decoded++;frame=[CIImage imageWithCVPixelBuffer:buf];CVPixelBufferRelease(buf);}
  }
  if(!seeking&&!paused&&!ended&&duration>0&&at>=((finish>lower)?MIN(duration,finish):duration)-.008){
   if(loop){loops++;seek(lower);}else{ended=YES;[player pause];stopSound();}
  }
  if(silent){leftPeak=rightPeak=0;}else if(linked){leftPeak=paused||ended?0:peakA*vol;rightPeak=paused||ended?0:peakB*vol;}else pumpSound();
 }
 if(freeze&&frozenFrame){
  if(dirty||surface||syphon||ndi){
   dirty=NO;
   publish(frozenFrame,CGRectMake(0,0,W,H),time);
  }
  return;
 }
 if(!frame&&!slide&&!captureFrame&&!black){keepOutgoing(time);return;}
 // The external display has its own cadence. A repeated source frame is
 // presented again without asking the decoder or JPEG monitor for another.
 if(!fresh&&!dirty&&!waitingForFrame&&!hold&&!scrollDuration&&!syphon&&!ndi&&!cameraLive&&!stream&&monitorFrame){
  if(surface){showFrame(monitorFrame,CGRectMake(0,0,W,H));frames++;}
  return;
 }
 dirty=NO;
 CGRect bounds=CGRectMake(0,0,W,H);
 CIImage *bg=[[CIImage imageWithColor:CIColor.blackColor] imageByCroppingToRect:bounds];
 if(!freeze||!canvas){
  CIImage *pic=captureFrame?:frame;
  if(slide){
   pic=slide;
   if(frame&&box.count==4){
    CGSize s=slide.extent.size;
    CGRect rect=CGRectMake([box[0] doubleValue]*s.width,(1-[box[1] doubleValue]-[box[3] doubleValue])*s.height,[box[2] doubleValue]*s.width,[box[3] doubleValue]*s.height);
    pic=[[fit(frame,rect,@"Stretch",1,0,0,0) imageByCroppingToRect:rect] imageByCompositingOverImage:slide];
   }
  }
  if(pic){
   double zoom=[config[@"zoom"] doubleValue]?:1, y=[config[@"y"] doubleValue];
   if(cameraLive&&!secondCamera&&!cameraGrid)zoom*=cameraZoom;
   NSString *mode=config[@"fit"];
   if(slide){
    zoom*=pageZoom;
    if(scrollDuration>0){
     mode=@"Fit";
     double h=pic.extent.size.height*W/pic.extent.size.width;
     zoom*=MAX(1,h/H);
     double progress=fmin(1,fmax(0,((paused?scrollY:time)-entered)/scrollDuration));
     y+=MAX(0,h*pageZoom-H)*(.5-progress);
     ended=progress>=1;
    }else y+=scrollY;
   }
   if(cameraGrid){
    pic=bg;
    for(int i=0;i<CaptureCount;i++){
     HSVideoInput *input=inputs[i];
     if(!input||!input->inGrid||![input ready])continue;
     CGRect tile=CGRectMake((i%2)*W*.5,(1-i/2)*H*.5,W*.5,H*.5);
     CIImage *image=fit(input->cameraFrame,tile,mode,input->tileZoom,input->tileX*.5,input->tileY*.5,0);
     pic=[[image imageByCroppingToRect:tile] imageByCompositingOverImage:pic];
    }
   }else if(secondCamera){
    double k=splitCameras?.5:pipRatio;
    CGRect first=splitCameras?CGRectMake(0,H*.25,W*.5,H*.5):bounds;
    CGRect inset=splitCameras?CGRectMake(W*.5,H*.25,W*.5,H*.5):
     CGRectMake(W*((pipCorner&1)?.03:.97-k),H*((pipCorner&2)?.97-k:.03),W*k,H*k);
    double scale=splitCameras?.5:1;
    CIImage *base=fit(pic,first,mode,cameraZoom,cameraX*scale,cameraY*scale,0);
    CIImage *small=fit(secondCamera->cameraFrame,inset,mode,secondZoom,secondX*k,secondY*k,0);
    base=[[base imageByCroppingToRect:first] imageByCompositingOverImage:bg];
    small=[[small imageByCompositingOverImage:bg] imageByCroppingToRect:inset];
    pic=[small imageByCompositingOverImage:base];
   }
   BOOL single=cameraLive&&!secondCamera&&!cameraGrid;
   canvas=compose(pic,bounds,bg,config,mode,zoom,[config[@"x"] doubleValue]+(single?cameraX:0),y+(single?cameraY:0));
  }
 }
 // The transition clock starts with a drawable frame, after decode and seek.
 if(waitingForFrame){
  if(!canvas)return;
  waitingForFrame=NO;fadeStart=now();time=fadeStart;
  if(fadeDeadline>0)fadeLength=MIN(fadeLength,MAX(0,fadeDeadline-fadeStart));
 }
 CIImage *send=canvas?:bg;
 const double fadeTime=fadePausedAt?:time;
 if(hold&&fadeTime<fadeStart+fadeLength){
  double k=fmax(0,(fadeTime-fadeStart)/fadeLength);
  updateOutgoing(bounds,bg);
  if(pushDir){
   double x=[pushDir isEqual:@"r"]?W:[pushDir isEqual:@"l"]?-(double)W:0;
   double y=[pushDir isEqual:@"u"]?H:[pushDir isEqual:@"d"]?-(double)H:0;
   CIImage *outgoing=[hold imageByApplyingTransform:CGAffineTransformMakeTranslation(round(k*x),round(k*y))];
   CIImage *incoming=[send imageByApplyingTransform:CGAffineTransformMakeTranslation(round(k*x)-x,round(k*y)-y)];
   send=[[incoming imageByCompositingOverImage:outgoing] imageByCroppingToRect:bounds];
  }else send=[hold imageByApplyingFilter:@"CIDissolveTransition" withInputParameters:@{@"inputTargetImage":send,@"inputTime":@(k)}];
 }else if(hold){hold=nil;releaseOutgoing();}
 publish(send,bounds,time);
}
// Encode at most one monitor frame at a time, outside the Syphon/NDI render loop.
static NSString *monitorJPEG;
static BOOL encoding;
static unsigned monitorID;
static void encodeMonitor(void){
  if(!encoding&&monitorDirty&&monitorHz>0&&now()-lastEncode>=1.0/monitorHz-.001){
   lastEncode=now();monitorDirty=NO;
   encoding=YES;
   double scale=MIN(1.,MIN((monitorHz<=10?480.:800.)/W,540./H));
   CIImage *thumb=[monitorFrame imageByApplyingTransform:CGAffineTransformMakeScale(scale,scale)];
   unsigned seq=sequence;
   dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0),^{@autoreleasepool{
    NSData *data=[ci JPEGRepresentationOfImage:thumb colorSpace:space options:@{}];
    NSString *jpeg=[data base64EncodedStringWithOptions:0];
    dispatch_async(dispatch_get_main_queue(),^{
     if(seq==sequence&&monitorFrame&&jpeg){monitorJPEG=jpeg;monitorID++;}
     encoding=NO;
    });
   }});
  }
}
static NSDictionary *perform(NSDictionary *a,CIImage *prepared){
 NSString *op=a[@"op"];
 if([@[@"togglePlayback",@"play",@"pause",@"config",@"freeze"] containsObject:op]){
  if(a[@"seq"]&&[a[@"seq"] intValue]!=sequence)op=@"status";
  else if([op isEqual:@"togglePlayback"])op=paused||ended?@"play":@"pause";
 }
 if([@[@"take",@"seek",@"play",@"pause",@"config",@"adjust",@"freeze",@"black"] containsObject:op]){
  dirty=YES;if(timerRate<=2&&!wallLink)lastTick=0;pace(wallLink?2:MAX(30,F*2));
 }
 if([op isEqual:@"warm"]){
  NSString *path=a[@"path"];
  NSArray *key=imageKey(path);
  if(key&&![key isEqual:warmKey]){
   clearStandby();
   warmAsset=[AVURLAsset URLAssetWithURL:[NSURL fileURLWithPath:path] options:nil];warmKey=key;
   [warmAsset loadValuesAsynchronouslyForKeys:@[@"playable",@"tracks",@"duration"] completionHandler:^{}];
  }
  if(key&&[a[@"prime"] boolValue])prime(MAX(0,[a[@"in"] doubleValue]),[a[@"silent"] boolValue]);
  return @{@"queued":@(key!=nil)};
 }
 if([op isEqual:@"machineStats"])return machineStats();
 if([op isEqual:@"adjust"]&&surface&&[a[@"grade"] isKindOfClass:NSDictionary.class]&&[a[@"seq"] intValue]==sequence){
  NSMutableDictionary *next=[config mutableCopy];
  next[@"grade"]=a[@"grade"];
  config=next;
 }
 if([op isEqual:@"adjust"]&&a[@"transform"]&&(!a[@"seq"]||[a[@"seq"] intValue]==sequence)){
  NSMutableDictionary *next=[config mutableCopy];
  for(NSString *key in @[@"x",@"y",@"zoom",@"zoomX",@"zoomY",@"angle"]){
   NSNumber *v=a[@"transform"][key];
   if([v isKindOfClass:NSNumber.class]&&isfinite(v.doubleValue))next[key]=v;
  }
  NSString *fitMode=a[@"transform"][@"fit"];
  if([@[@"Fit",@"Fill",@"Stretch"] containsObject:fitMode])next[@"fit"]=fitMode;
  NSDictionary *clip=a[@"transform"][@"clip"];
  if([clip isKindOfClass:NSDictionary.class])next[@"clip"]=clip;
  config=next;
 }
 if([op hasPrefix:@"camera"])return cameraCommand(op,a);
 if([op isEqual:@"preload"]){
  NSString *path=a[@"slide"];
  if(!path.length)return @{@"error":@"Thiếu ảnh trang"};
  stageSlide(path);return @{@"queued":@YES};
 }
 if([op isEqual:@"screens"])return @{@"screens":screens()};
 if([op isEqual:@"devices"])return @{@"devices":devices()};
 if([op isEqual:@"scan"])scan();
 if([op isEqual:@"config"]){
  error=@"";
  NSDictionary *c=a[@"config"];BOOL changed=![config[@"uid"] isEqual:c[@"uid"]]||![config[@"pair"] isEqual:c[@"pair"]]||![config[@"delay"] isEqual:c[@"delay"]];
  if(c[@"uid"]&&[c[@"uid"] length]&&![ [devices() valueForKey:@"uid"] containsObject:c[@"uid"]])return @{@"error":@"Thiết bị âm thanh đã ngắt"};
  configure(c);if(error.length)return @{@"error":error};
  delay=[c[@"delay"] doubleValue]/1000;
  pace(wallLink?2:MAX(30,F*2));
  BOOL newSilent=[c[@"silent"] boolValue];
  if(newSilent!=silent&&player){
   silent=newSilent;changed=YES;
   for(AVPlayerItemTrack *t in player.currentItem.tracks)if([t.assetTrack.mediaType isEqual:AVMediaTypeAudio])t.enabled=!silent;
   if(!silent)attachMeters(player.currentItem);else player.currentItem.audioMix=nil;
  }
  if(changed&&player){
   linked=silent||sharedClock();player.audioOutputDeviceUniqueID=linked&&[config[@"uid"] length]?config[@"uid"]:nil;player.muted=silent||seeking||!linked;
   if(linked){stopSound();player.volume=vol;}else restartSound();
  }
 }
 if([op isEqual:@"take"]){
  NSString *p=a[@"path"]?:@"",*image=a[@"slide"]?:@"";
  SCWindow *chosen=nil;
  for(SCWindow *w in windows)if(w.windowID==[a[@"window"] intValue])chosen=w;
  if([a[@"window"] intValue]&&!chosen)return @{@"error":@"Không tìm thấy cửa sổ PowerPoint"};
  AVURLAsset *asset=p.length&&warmAsset&&[warmKey isEqual:imageKey(p)]?warmAsset:p.length?[AVURLAsset URLAssetWithURL:[NSURL fileURLWithPath:p] options:nil]:nil;
  BOOL reuse=asset&&asset==warmAsset&&standbyReady&&standby.status==AVPlayerStatusReadyToPlay&&
   standbySilent==([a[@"config"][@"silent"] boolValue]||[a[@"silent"] boolValue])&&
   fabs(standbyIn-MAX([a[@"in"] doubleValue],[a[@"time"] doubleValue]))<.0001;
  if(asset&&(!asset.playable||(!image.length&&![asset tracksWithMediaType:AVMediaTypeVideo].count)))return @{@"error":@"Không phát được video bằng AVFoundation",@"mediaFailed":@YES};
  CIImage *pic=prepared;
  BOOL cam=[a[@"camera"] length]>0;
  HSVideoInput *requestedInput=cam?cameraForUID(a[@"camera"]):nil;
  NSDictionary *extra=a[@"second"];
  NSArray *grid=a[@"cameraGrid"];
  if(grid){
   if(!cam||extra||grid.count!=CaptureCount)return @{@"error":@"Bố cục Capture không hợp lệ"};
   BOOL found=NO;
   for(int i=0;i<CaptureCount;i++){
    if(grid[i]==NSNull.null)continue;
    if(![inputs[i] ready]||![inputs[i]->cameraUID isEqual:grid[i][@"camera"]])
     return @{@"error":@"Tín hiệu Capture đã thay đổi, hãy TAKE lại"};
    if(inputs[i]==requestedInput)found=YES;
   }
   if(!found)return @{@"error":@"Cần ít nhất một nguồn Capture có tín hiệu"};
  }
  HSVideoInput *other=cam&&extra?cameraForUID(extra[@"camera"]):nil;
  if(extra&&(![other ready]||other==requestedInput))return @{@"error":@"Cần hai nguồn Capture có tín hiệu"};
  if(cam&&![requestedInput ready])return @{@"error":@"Capture chưa có hình"};
  if(!cam&&!pic&&!asset&&!chosen)return @{@"error":@"Thiếu nguồn"};
  if(image.length&&!pic)return @{@"error":@"Không đọc được ảnh trang",@"mediaFailed":@YES};
  if(asset&&[a[@"config"][@"uid"] length]&&![[devices() valueForKey:@"uid"] containsObject:a[@"config"][@"uid"]])return @{@"error":@"Thiết bị âm thanh đã ngắt"};
  error=@"";
  NSDictionary *requested=a[@"config"];
  NSDictionary *priorConfig=config;
  configure(requested);
  if(error.length&&[requested[@"route"] isEqual:@"Display"]){
   // Losing an external display must not block an otherwise valid TAKE.
   NSMutableDictionary *local=[requested mutableCopy];
   local[@"route"]=@"Program";local[@"name"]=@"Program";error=@"";configure(local);
  }
  if(error.length)return @{@"error":error};
  delay=[a[@"config"][@"delay"] doubleValue]/1000;
  silent=[a[@"config"][@"silent"] boolValue]||[a[@"silent"] boolValue];
  decoded=loops=0;mediaFailed=NO;monitorDirty=NO;monitorJPEG=nil;monitorUntil=0;lastEncode=0;
  pace(wallLink?2:MAX(30,F*2));
  NSDictionary *fx=[a[@"transition"] isKindOfClass:NSDictionary.class]?a[@"transition"]:nil;
  pushDir=[fx[@"kind"] isEqual:@"push"]?fx[@"dir"]:nil;
  ++seekID;seeking=NO;
  fadeLength=MAX(0,[a[@"fade"] doubleValue]);fadeDeadline=0;movingBlendFrames=0;
  if([a[@"overlap"] boolValue]&&player&&player.rate>0&&fadeLength>0){
   double end=seconds(player.currentItem.duration);
   if(finish>lower)end=end>0?MIN(finish,end):finish;
   if(end>0)fadeDeadline=now()+MAX(0,end-seconds(player.currentTime))/player.rate;
  }
  usedStandby=reuse;
  if(!reuse)clearStandby();
  warmAsset=nil;warmKey=nil;
  // A second TAKE during a fade starts from the last visible blend.
  CIImage *previous=ungradedFrame?:canvas;
  if(hold&&previous&&fadeLength>0)previous=gpuSnapshot(previous)?:previous;
  if(cam&&fadeLength>0&&(!previous||black))previous=[[CIImage imageWithColor:CIColor.blackColor] imageByCroppingToRect:CGRectMake(0,0,W,H)];
  releaseOutgoing();
  if(fadeLength>0&&previous&&!hold&&player&&frame&&!slide&&!paused&&!ended&&!freeze&&!black&&player.rate>0){
   outgoingPlayer=player;outgoingVideo=output;outgoingConfig=priorConfig;outgoingEnd=finish;
   outgoingPlayer.muted=YES;outgoingPlayer.currentItem.audioMix=nil;
  }
  hold=fadeLength>0?previous:nil;
  if(hold&&!CGRectEqualToRect(hold.extent,CGRectMake(0,0,W,H)))
   hold=fit(hold,CGRectMake(0,0,W,H),@"Stretch",1,0,0,0);
  waitingForFrame=YES;fadePausedAt=outgoingPausedRate=0;canvas=frozenFrame=nil;sequence++;
  player.muted=YES;if(player!=outgoingPlayer)[player pause];[player.currentItem cancelPendingSeeks];if(asset)clearAudioQueue();else stopSound();endCapture();player=nil;output=nil;frame=nil;slide=pic;box=a[@"box"];
  pageZoom=1;scrollDuration=[a[@"scroll"] doubleValue];scrollY=0;paused=NO;black=freeze=ended=NO;lower=[a[@"in"] doubleValue];finish=[a[@"out"] doubleValue];loop=[a[@"loop"] boolValue];
  speed=MIN(2,MAX(.25,[a[@"speed"] doubleValue]?:1));vol=[a[@"volume"] doubleValue];source=a[@"title"]?:p;entered=now();lastTick=0;elapsed=entered;frames=dropped=actual=0;
  cameraLive=cam;cameraZoom=cam?MAX(.25,MIN(4.5,[a[@"cameraZoom"] doubleValue]?:1)):1;
  cameraGrid=grid!=nil;
  if(cameraGrid)for(int i=0;i<CaptureCount;i++){
   if(!inputs[i])continue;
   inputs[i]->inGrid=grid[i]!=NSNull.null;
   if(inputs[i]->inGrid)updateTile(inputs[i],grid[i]);
  }
  activeCamera=requestedInput;secondCamera=other;
  secondZoom=MAX(.25,MIN(4.5,[extra[@"cameraZoom"] doubleValue]?:1));
  secondX=[extra[@"cameraX"] doubleValue];secondY=[extra[@"cameraY"] doubleValue];
  splitCameras=[extra[@"layout"] isEqual:@"split"];
  pipCorner=[extra[@"corner"] intValue];pipRatio=MAX(.15,MIN(.5,[extra[@"ratio"] doubleValue]));
  cameraX=[a[@"cameraX"] doubleValue];cameraY=[a[@"cameraY"] doubleValue];
  if(cam)captureFrame=requestedInput->cameraFrame;
  if(chosen)startCapture(chosen);
  if(asset){
   AVPlayerItem *item=reuse?standby.currentItem:[AVPlayerItem playerItemWithAsset:asset];
   output=reuse?standbyOutput:videoOutput();
   if(!silent)attachMeters(item);
   else for(AVPlayerItemTrack *t in item.tracks)if([t.assetTrack.mediaType isEqual:AVMediaTypeAudio])t.enabled=NO;
   linked=silent||sharedClock();if(linked)stopSound();
   if(reuse){player=standby;standby=nil;standbyOutput=nil;standbyReady=NO;}
   else{[item addOutput:output];player=[AVPlayer playerWithPlayerItem:item];}
   if(linked&&[config[@"uid"] length])player.audioOutputDeviceUniqueID=config[@"uid"];player.muted=silent||seeking||!linked;player.volume=vol;
   player.actionAtItemEnd=AVPlayerActionAtItemEndPause;
   paused=[a[@"startPaused"] boolValue];
   if(reuse){
    if(!paused){restartSound();[player playImmediatelyAtRate:speed];}
   }else seek(MAX(lower,[a[@"time"] doubleValue]));
  }
 }
 if([op isEqual:@"stop"]){clearStandby();warmAsset=nil;warmKey=nil;releaseOutgoing();++seekID;seeking=NO;[player pause];player=nil;stopSound();endCapture();cameraLive=NO;cameraGrid=NO;activeCamera=nil;secondCamera=nil;closeRoute();frame=slide=canvas=hold=monitorFrame=ungradedFrame=frozenFrame=nil;output=nil;source=@"";error=@"";ended=black=freeze=mediaFailed=NO;}
 if([op isEqual:@"adjust"]&&player&&a[@"trim"]&&[a[@"seq"] intValue]==sequence){
  double lo=[a[@"trim"][@"in"] doubleValue],hi=[a[@"trim"][@"out"] doubleValue];
  if([a[@"trim"][@"reset"] boolValue]){
   lower=finish=0;
   if(ended){paused=YES;seek(0);}
  }else if(lo>=0&&hi>lo){
   lower=lo;finish=hi;
   double pos=seeking?seekTarget:seconds(player.currentTime);
   if(pos<lo||pos>=hi){if(ended)paused=YES;seek(lo);}
  }
 }
 if([op isEqual:@"seek"]){
 if(scrollDuration){entered=now()-[a[@"time"] doubleValue];if(paused)scrollY=now();}
 else seek(MAX(lower,MIN([a[@"time"] doubleValue],finish>lower?MAX(lower,finish-.001):DBL_MAX)));
 }
 if(cameraGrid&&[op isEqual:@"adjust"]&&a[@"cameraZoom"]){
  HSVideoInput *input=cameraForUID(a[@"cameraId"]);
  if(input)updateTile(input,a);
 }
 if(cameraLive&&[op isEqual:@"adjust"]&&[activeCamera->cameraUID isEqual:a[@"cameraId"]]&&a[@"cameraZoom"]){cameraX=[a[@"cameraX"] doubleValue];cameraY=[a[@"cameraY"] doubleValue];cameraZoom=MAX(.25,MIN(4.5,[a[@"cameraZoom"] doubleValue]));}
 if(secondCamera&&[op isEqual:@"adjust"]&&[secondCamera->cameraUID isEqual:a[@"cameraId"]]&&a[@"cameraZoom"]){
  secondX=[a[@"cameraX"] doubleValue];secondY=[a[@"cameraY"] doubleValue];secondZoom=MAX(.25,MIN(4.5,[a[@"cameraZoom"] doubleValue]));
 }
 if(a[@"pageZoom"])pageZoom=MAX(1,MIN(4.5,[a[@"pageZoom"] doubleValue]));
 if(a[@"pan"]&&!scrollDuration)scrollY=[a[@"pan"] doubleValue];
 if([op isEqual:@"play"]){
  if(fadePausedAt){
   if(!waitingForFrame)fadeStart+=now()-MAX(fadePausedAt,fadeStart);
   fadePausedAt=0;
   if(outgoingPlayer)outgoingPlayer.rate=outgoingPausedRate;
  }
  if(paused&&slide&&!player&&!scrollDuration)entered+=now()-staticPauseAt;
  if(scrollDuration){
   if(ended)entered=now();
   else if(paused)entered+=now()-scrollY;
  }else if(ended||(player&&seconds(player.currentItem.duration)>0&&seconds(player.currentTime)>=seconds(player.currentItem.duration)-.008))seek(lower);
  paused=NO;
  if(!seeking){player.rate=speed;restartSound();}
 }
 if([op isEqual:@"pause"]){
  if(!paused){
   if(hold){
    fadePausedAt=now();
    outgoingPausedRate=outgoingPlayer.rate;
    [outgoingPlayer pause];
   }
   if(slide&&!player&&!scrollDuration)staticPauseAt=now();
   if(scrollDuration)scrollY=now();
  }
  paused=YES;[player pause];stopSound();
 }
 if(a[@"volume"]&&(!a[@"seq"]||[a[@"seq"] intValue]==sequence)){vol=[a[@"volume"] doubleValue];node.volume=vol;player.volume=vol;}
 if(a[@"speed"]){speed=MIN(2,MAX(.25,[a[@"speed"] doubleValue]));if(!paused&&!ended&&!seeking)player.rate=speed;varispeed.rate=speed;}
 if(a[@"loop"]&&(!a[@"seq"]||[a[@"seq"] intValue]==sequence))loop=[a[@"loop"] boolValue];
 if([op isEqual:@"black"])black=!black;
 if([op isEqual:@"freeze"]){
  freeze=!freeze;
  frozenFrame=freeze?ungradedFrame:nil;
  if(frozenFrame&&hold)frozenFrame=gpuSnapshot(frozenFrame)?:frozenFrame;
  monitorDirty=YES;
 }
 NSMutableArray *list=[NSMutableArray array];
 for(SCWindow *w in windows)[list addObject:@{@"id":@(w.windowID),@"name":w.title?:@"PowerPoint"}];
 NSMutableDictionary *result=[@{@"outputFPS":outputFPS(),@"outputLimit":@(F),@"skippedPresents":@(skippedPresents),@"primed":@(standbyReady),@"usedStandby":@(usedStandby),@"blendFrames":@(movingBlendFrames),@"fadeSeconds":@(fadeLength),@"speed":@(speed),@"decoded":@(decoded),@"loops":@(loops),@"silent":@(silent),@"mediaFailed":@(mediaFailed),@"seq":@(sequence),@"frameID":@(monitorID),@"rendered":@(frames),@"transitioning":@(hold!=nil),@"title":source,@"seeking":@(seeking),@"time":@(player?(seeking?seekTarget:seconds(player.currentTime)):source.length?(paused&&slide?(scrollDuration?scrollY:staticPauseAt):now())-entered:0),@"duration":@(player?seconds(player.currentItem.duration):scrollDuration),@"paused":@(paused),@"ended":@(ended),@"black":@(black),@"freeze":@(freeze),@"clients":@(wall?1:ndi?receivers(ndi,0):syphon.hasClients),@"route":route,@"error":error?:@"",@"fps":@(actual),@"drop":@(dropped),@"L":@(leftPeak),@"R":@(rightPeak),@"windows":list} mutableCopy];
 if([op isEqual:@"stop"]){monitorJPEG=nil;monitorID++;waitingForFrame=NO;monitorUntil=0;}
 if(a[@"monitorHz"])monitorHz=MAX(0,MIN(60,[a[@"monitorHz"] doubleValue]));
 if(a[@"monitorHz"]&&[a[@"monitorHz"] doubleValue]==0)monitorUntil=0;
 if(monitorFrame&&(!waitingForFrame||outgoingPlayer||frozenFrame)&&[a[@"monitor"] boolValue]){
  if(monitorJPEG&&[a[@"lastFrame"] unsignedIntValue]!=monitorID){
   result[@"thumb"]=monitorJPEG;result[@"frameID"]=@(monitorID);
  }
  monitorUntil=now()+.25;
  encodeMonitor();
 }
 return result;
}
int main(void){@autoreleasepool{
 if([NSBundle.mainBundle.bundleIdentifier isEqual:@"studio.hs.hsfile.player"]){[NSApplication sharedApplication];[NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];[NSApp setApplicationIconImage:[NSImage imageNamed:NSImageNameApplicationIcon]];[NSApp finishLaunching];}
 gpu=MTLCreateSystemDefaultDevice();queue=[gpu newCommandQueue];space=CGColorSpaceCreateDeviceRGB();
 ci=[CIContext contextWithMTLDevice:gpu options:@{kCIContextCacheIntermediates:@NO}];
 slideCache=[NSCache new];slideCache.countLimit=4;slideCache.totalCostLimit=160*1024*1024;
 staging=dispatch_queue_create("studio.hs.slides",DISPATCH_QUEUE_SERIAL);
 elapsed=now();
 timer=dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER,0,0,dispatch_get_main_queue());
 pace(2);
 dispatch_source_set_event_handler(timer,^{@autoreleasepool{if(!wallLink)tick();}});dispatch_resume(timer);
 dispatch_async(dispatch_get_global_queue(0,0),^{
  char *line=NULL;size_t cap=0;
  while(getline(&line,&cap,stdin)>0){@autoreleasepool{
   NSDictionary *a=[NSJSONSerialization JSONObjectWithData:[NSData dataWithBytes:line length:strlen(line)] options:0 error:nil];
   __block CIImage *prepared=nil;
   if([a[@"op"] isEqual:@"take"]&&[a[@"slide"] length]){
    dispatch_sync(staging,^{@autoreleasepool{
     @try{prepared=loadSlide(a[@"slide"]);}@catch(NSException *e){NSLog(@"Slide: %@",e.reason);}
    }});
   }
   dispatch_sync(dispatch_get_main_queue(),^{
    @try{NSData *d=[NSJSONSerialization dataWithJSONObject:perform(a,prepared) options:0 error:nil];fwrite(d.bytes,1,d.length,stdout);}
    @catch(NSException *ex){fprintf(stderr,"%s\n",ex.reason.UTF8String);printf("{\"error\":\"Lỗi thiết bị hoặc nguồn\"}");}
    putchar('\n');fflush(stdout);
   });
  }}
  dispatch_sync(dispatch_get_main_queue(),^{stopSound();endCapture();closeRoute();exit(0);});
 });
 if(NSApp){
  [NSNotificationCenter.defaultCenter addObserverForName:NSApplicationDidChangeScreenParametersNotification object:nil queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *n){displayChanged();}];
  [NSApp run];
 }else dispatch_main();
}}
