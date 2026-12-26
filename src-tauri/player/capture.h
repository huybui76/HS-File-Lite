static CIImage *captureFrame;
static SCStream *stream;
static int captureEpoch;
@interface WindowCapture:NSObject<SCStreamOutput,SCStreamDelegate>
@end
@implementation WindowCapture
-(void)stream:(SCStream*)sender didOutputSampleBuffer:(CMSampleBufferRef)sample ofType:(SCStreamOutputType)type{
 CVPixelBufferRef b=CMSampleBufferGetImageBuffer(sample);
 if(sender==stream&&b)captureFrame=[CIImage imageWithCVPixelBuffer:b];
}
-(void)stream:(SCStream*)sender didStopWithError:(NSError*)err{if(sender==stream)error=err.localizedDescription;}
@end
static WindowCapture *sink;
static NSArray *windows=@[];
static void scan(void){
 [SCShareableContent getShareableContentExcludingDesktopWindows:YES onScreenWindowsOnly:YES completionHandler:^(SCShareableContent *s,NSError *err){
  dispatch_async(dispatch_get_main_queue(),^{
   if(err)error=err.localizedDescription;
   NSMutableArray *list=[NSMutableArray array];
   for(SCWindow *w in s.windows)if([w.owningApplication.bundleIdentifier.lowercaseString isEqual:@"com.microsoft.powerpoint"]&&w.frame.size.width>180)
    [list addObject:w];
   windows=list;
  });
 }];
}
static void endCapture(void){
 captureEpoch++;[stream stopCaptureWithCompletionHandler:nil];stream=nil;captureFrame=nil;
}
static void startCapture(SCWindow *window){
 SCContentFilter *filter=[[SCContentFilter alloc]initWithDesktopIndependentWindow:window];
 SCStreamConfiguration *settings=[SCStreamConfiguration new];settings.showsCursor=NO;
 settings.width=window.frame.size.width*2; settings.height=window.frame.size.height*2;
 settings.minimumFrameInterval=CMTimeMake(1,F);settings.queueDepth=4;
 sink=[WindowCapture new];stream=[[SCStream alloc]initWithFilter:filter configuration:settings delegate:sink];
 NSError *err=nil;int epoch=captureEpoch;
 if(![stream addStreamOutput:sink type:SCStreamOutputTypeScreen sampleHandlerQueue:dispatch_get_main_queue() error:&err]){error=err.localizedDescription;return;}
 [stream startCaptureWithCompletionHandler:^(NSError *e){if(e)dispatch_async(dispatch_get_main_queue(),^{if(epoch==captureEpoch)error=e.localizedDescription;});}];
}
