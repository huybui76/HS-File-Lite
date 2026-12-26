@class HSVideoInput;
enum { CaptureCount=4 };
static BOOL cameraGrid;
static HSVideoInput *inputs[CaptureCount], *activeCamera, *secondCamera;
static double secondZoom, secondX, secondY, pipRatio;
static int pipCorner;
static BOOL splitCameras;
static BOOL cameraLive;
static double cameraX,cameraY;
@interface HSVideoInput:NSObject<AVCaptureVideoDataOutputSampleBufferDelegate>
{
@public
BOOL cameraEncoding;
AVCaptureSession *cameraSession;
AVCaptureVideoDataOutput *cameraOutput;
NSString *cameraUID, *cameraError, *cameraJPEG;
CIImage *cameraFrame;
BOOL inGrid;
double tileZoom,tileX,tileY;
double cameraAt, cameraStart, cameraFPS, cameraDemand;
int cameraCount, cameraGeneration, cameraID;
dispatch_queue_t cameraQueue;
}
@end
@implementation HSVideoInput
-(void)captureOutput:(AVCaptureOutput*)out didOutputSampleBuffer:(CMSampleBufferRef)sample fromConnection:(AVCaptureConnection*)connection{
 CVPixelBufferRef b=CMSampleBufferGetImageBuffer(sample);
 if(out!=cameraOutput||!b)return;
 cameraFrame=[CIImage imageWithCVPixelBuffer:b];
 if(self==activeCamera)captureFrame=cameraFrame;
 cameraAt=now();
 if(!cameraStart)cameraStart=cameraAt;
 cameraCount++;
 if(cameraAt-cameraStart>=1){cameraFPS=round((cameraCount-1)/(cameraAt-cameraStart));cameraCount=1;cameraStart=cameraAt;}
 if(cameraDemand&&!cameraEncoding){
  cameraEncoding=YES;
  double scale=MIN(1.,cameraDemand/cameraFrame.extent.size.width);cameraDemand=0;
  CIImage *image=[cameraFrame imageByApplyingTransform:CGAffineTransformMakeScale(scale,scale)];
  int gen=cameraGeneration;
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0),^{@autoreleasepool{
   NSString *jpeg=[[ci JPEGRepresentationOfImage:image colorSpace:space options:@{}] base64EncodedStringWithOptions:0];
   dispatch_async(dispatch_get_main_queue(),^{
    cameraEncoding=NO;
    if(gen==cameraGeneration&&jpeg){cameraJPEG=jpeg;cameraID++;}
   });
  }});
 }
}
-(void)closeCamera{
 cameraGeneration++;cameraUID=@"";cameraError=@"";cameraOutput=nil;cameraFrame=nil;
 cameraAt=cameraStart=cameraCount=cameraFPS=0;cameraJPEG=nil;
 AVCaptureSession *old=cameraSession;cameraSession=nil;
 if(old)dispatch_async(cameraQueue,^{[old stopRunning];});
}
-(void)connectCamera:(NSString*)uid generation:(int)gen{
 dispatch_async(cameraQueue,^{@autoreleasepool{
  AVCaptureDevice *dev=[AVCaptureDevice deviceWithUniqueID:uid];
  NSError *err=nil;
  AVCaptureDeviceInput *in=dev?[AVCaptureDeviceInput deviceInputWithDevice:dev error:&err]:nil;
  AVCaptureSession *s=[AVCaptureSession new];
  AVCaptureVideoDataOutput *out=[AVCaptureVideoDataOutput new];
  out.alwaysDiscardsLateVideoFrames=YES;
  out.videoSettings=@{(id)kCVPixelBufferPixelFormatTypeKey:@(kCVPixelFormatType_32BGRA)};
  if(in&&[s canAddInput:in])[s addInput:in];
  if(!s.inputs.count||![s canAddOutput:out]){
   dispatch_async(dispatch_get_main_queue(),^{if(gen==cameraGeneration)cameraError=err.localizedDescription?:@"Không mở được nguồn Capture";});return;
  }
  [s addOutput:out];
  if([s canSetSessionPreset:AVCaptureSessionPreset1920x1080])s.sessionPreset=AVCaptureSessionPreset1920x1080;
  [out setSampleBufferDelegate:self queue:dispatch_get_main_queue()];
  dispatch_async(dispatch_get_main_queue(),^{
   if(gen==cameraGeneration){cameraOutput=out;cameraSession=s;}
   else dispatch_async(cameraQueue,^{[s stopRunning];});
  });
  [s startRunning];
  if(!s.running)dispatch_async(dispatch_get_main_queue(),^{if(gen==cameraGeneration)cameraError=@"Không nhận được tín hiệu";});
 }});
}
-(BOOL)ready{return cameraFrame&&now()-cameraAt<1.5;}
-(NSDictionary*)command:(NSString*)op args:(NSDictionary*)a{
 if([op isEqual:@"cameraList"]){
  NSMutableArray *list=[NSMutableArray array];
  for(AVCaptureDevice *dev in [AVCaptureDevice devicesWithMediaType:AVMediaTypeVideo])
   [list addObject:@{@"uid":dev.uniqueID,@"name":dev.localizedName}];
  return @{@"devices":list};
 }
 if([op isEqual:@"cameraOpen"]||[op isEqual:@"cameraClose"]){
  if((cameraGrid&&inGrid)||self==activeCamera||self==secondCamera)return @{@"error":@"Hãy chuyển Program sang nguồn khác trước"};
  [self closeCamera];
  if([op isEqual:@"cameraClose"])return @{};
  if(!cameraQueue)cameraQueue=dispatch_queue_create("studio.hs.video-input",DISPATCH_QUEUE_SERIAL);

  NSString *uid=a[@"uid"];cameraUID=uid;int gen=cameraGeneration;
  [AVCaptureDevice requestAccessForMediaType:AVMediaTypeVideo completionHandler:^(BOOL granted){
   dispatch_async(dispatch_get_main_queue(),^{
    if(gen!=cameraGeneration)return;
    if(granted)[self connectCamera:uid generation:gen];
    else cameraError=@"Cho phép HS File dùng Camera trong Quyền riêng tư & Bảo mật";
   });
  }];
 }
 cameraDemand=[a[@"compact"] boolValue]?240:([a[@"grid"] boolValue]?448:800);
 CGSize size=cameraFrame.extent.size;
 NSMutableDictionary *r=[@{@"uid":cameraUID,@"error":cameraError,@"ready":@([self ready]),@"w":@(size.width),@"h":@(size.height),@"fps":@(cameraFPS),@"id":@(cameraID)} mutableCopy];
 if(cameraJPEG&&cameraID!=[a[@"last"] intValue])r[@"thumb"]=cameraJPEG;
 return r;
}

@end
static HSVideoInput *cameraForUID(NSString *uid){
 for(int i=0;i<CaptureCount;i++)if(inputs[i]&&[inputs[i]->cameraUID isEqual:uid])return inputs[i];
 return nil;
}
static NSDictionary *cameraCommand(NSString *op,NSDictionary *a){
 int i=[a[@"slot"] intValue];
 if(i<0||i>=CaptureCount)return @{@"error":@"Ô Capture không hợp lệ"};
 if(!inputs[i]){inputs[i]=[HSVideoInput new];[inputs[i] closeCamera];}
 if([op isEqual:@"cameraOpen"]){
  HSVideoInput *other=cameraForUID(a[@"uid"]);
  if(other&&other!=inputs[i])return @{@"error":@"Nguồn này đang dùng ở ô khác"};
 }
 return [inputs[i] command:op args:a];
}

static void updateTile(HSVideoInput *input,NSDictionary *a){
 input->tileZoom=MAX(.25,MIN(4,[a[@"cameraZoom"] doubleValue]?:1));
 input->tileX=[a[@"cameraX"] doubleValue];input->tileY=[a[@"cameraY"] doubleValue];
}
