// Program output lives in the accessory process. Never choose another screen on disconnect.
#import <QuartzCore/CAMetalLayer.h>
static NSWindow *wall;
static CAMetalLayer *surface;
static NSString *wallID;
// Count only drawables that the compositor actually presented.
// Use a rolling second of display timestamps, independent of decoder callbacks.
static double presents[180],displayStart;
static unsigned presentIndex,wallGeneration;
static unsigned long long skippedPresents;
static void resetOutputStats(void){
 wallGeneration++;presentIndex=0;skippedPresents=0;displayStart=CACurrentMediaTime();
 memset(presents,0,sizeof(presents));
}
static id outputFPS(void){
 double at=CACurrentMediaTime();
 if(!surface||at-displayStart<1)return NSNull.null;
 int n=0;
 for(int i=0;i<180;i++)if(presents[i]>at-1&&presents[i]<=at)n++;
 return @(n);
}
static CVDisplayLinkRef wallLink;
static dispatch_source_t pulse;
static void tick(void);
static CVReturn displayPulse(CVDisplayLinkRef link,const CVTimeStamp *nowStamp,const CVTimeStamp *out,CVOptionFlags flags,CVOptionFlags *result,void *context){
 dispatch_source_merge_data((__bridge dispatch_source_t)context,1);return kCVReturnSuccess;
}
static void stopPulse(void){
 if(wallLink){CVDisplayLinkStop(wallLink);CVDisplayLinkRelease(wallLink);wallLink=NULL;}
 if(pulse){dispatch_source_cancel(pulse);pulse=nil;}
}
static void startPulse(NSScreen *screen){
 CGDirectDisplayID did=[screen.deviceDescription[@"NSScreenNumber"] unsignedIntValue];
 if(CVDisplayLinkCreateWithCGDisplay(did,&wallLink)!=kCVReturnSuccess)return;
 pulse=dispatch_source_create(DISPATCH_SOURCE_TYPE_DATA_ADD,0,0,dispatch_get_main_queue());
 dispatch_source_set_event_handler(pulse,^{@autoreleasepool{if(wallLink&&surface)tick();}});
 dispatch_resume(pulse);
 if(CVDisplayLinkSetOutputCallback(wallLink,displayPulse,(__bridge void*)pulse)!=kCVReturnSuccess||CVDisplayLinkStart(wallLink)!=kCVReturnSuccess)stopPulse();
}
static NSString *screenKey(NSScreen *s){
 CGDirectDisplayID did=[s.deviceDescription[@"NSScreenNumber"] unsignedIntValue];
 CFUUIDRef uuid=CGDisplayCreateUUIDFromDisplayID(did);
 if(!uuid)return nil;
 NSString *key=CFBridgingRelease(CFUUIDCreateString(NULL,uuid));CFRelease(uuid);return key;
}
static NSArray *screens(void){
 NSMutableArray *list=[NSMutableArray array];
 for(NSScreen *s in NSScreen.screens){
  CGDirectDisplayID did=[s.deviceDescription[@"NSScreenNumber"] unsignedIntValue];
  if(CGDisplayIsMain(did)||CGDisplayIsInMirrorSet(did))continue;
  NSString *key=screenKey(s);if(!key)continue;
  NSSize size=[s convertRectToBacking:s.frame].size;
  CGDisplayModeRef m=CGDisplayCopyDisplayMode(did);
  double hz=m?CGDisplayModeGetRefreshRate(m):0;
  if(m)CGDisplayModeRelease(m);
  [list addObject:@{@"id":key,@"name":s.localizedName,@"main":@(CGDisplayIsMain(did)),@"w":@(lround(size.width)),@"h":@(lround(size.height)),@"hz":@(hz>0?round(hz*100)/100:0),@"fps":@(hz>0?MAX(1,MIN(60,lround(hz))):60)}];
 }
 return list;
}
static NSScreen *lookupScreen(NSString *key){
 for(NSScreen *s in NSScreen.screens)if([screenKey(s) isEqual:key]&&!CGDisplayIsMain([s.deviceDescription[@"NSScreenNumber"] unsignedIntValue])&&!CGDisplayIsInMirrorSet([s.deviceDescription[@"NSScreenNumber"] unsignedIntValue]))return s;
 return nil;
}
static void hideWall(void){
 stopPulse();resetOutputStats();[wall orderOut:nil];[wall close];wall=nil;surface=nil;wallID=nil;
}
static void displayChanged(void){
 if(!wall)return;
 NSScreen *s=lookupScreen(wallID);
 if(!s||!NSEqualRects(s.frame,wall.frame)||!NSEqualSizes([s convertRectToBacking:s.frame].size,surface.drawableSize)){
  hideWall();pace(MAX(30,F*2));lastTick=0;route=@"Program";label=@"Program";
 }
}
static void openWall(NSScreen *s,NSString *key,int w,int h){
 wall=[[NSWindow alloc] initWithContentRect:s.frame styleMask:NSWindowStyleMaskBorderless backing:NSBackingStoreBuffered defer:NO];
 wall.releasedWhenClosed=NO;wall.opaque=YES;wall.backgroundColor=NSColor.blackColor;
 wall.hasShadow=NO;wall.ignoresMouseEvents=YES;wall.hidesOnDeactivate=NO;
 wall.collectionBehavior=NSWindowCollectionBehaviorCanJoinAllSpaces|NSWindowCollectionBehaviorFullScreenAuxiliary|NSWindowCollectionBehaviorIgnoresCycle;
 wall.level=NSMainMenuWindowLevel+1;
 surface=[CAMetalLayer layer];surface.device=gpu;surface.framebufferOnly=NO;
 surface.pixelFormat=MTLPixelFormatBGRA8Unorm;surface.contentsScale=s.backingScaleFactor;
 wall.contentView.layer=surface;wall.contentView.wantsLayer=YES;
 [wall setFrame:s.frame display:YES];surface.drawableSize=CGSizeMake(w,h);
 wallID=key;[wall orderFrontRegardless];resetOutputStats();startPulse(s);
}
static void showFrame(CIImage *image,CGRect bounds){
 id<CAMetalDrawable> draw=[surface nextDrawable];if(!draw)return;
 id<MTLCommandBuffer> cmd=[queue commandBuffer];
 CIRenderDestination *dest=[[CIRenderDestination alloc] initWithMTLTexture:draw.texture commandBuffer:cmd];
 dest.flipped=YES;dest.colorSpace=space;
 NSError *err=nil;
 if(![ci startTaskToRender:image fromRect:bounds toDestination:dest atPoint:CGPointZero error:&err]){error=err.localizedDescription;return;}
 unsigned generation=wallGeneration;
 [draw addPresentedHandler:^(id<MTLDrawable> completed){
  const double t=completed.presentedTime;
  dispatch_async(dispatch_get_main_queue(),^{
   if(generation!=wallGeneration)return;
   if(t>0)presents[presentIndex++%180]=t;else skippedPresents++;
  });
 }];
 [cmd presentDrawable:draw];[cmd commit];
}
