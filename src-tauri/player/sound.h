// Decode bounded chunks. Use the picture clock to restart audio after a seek.
static AVAudioEngine *engine;
static AVAudioPlayerNode *node;
static AVAudioUnitVarispeed *varispeed;
static AVAssetReader *reader;
static AVAssetReaderTrackOutput *trackOut;
static AVAudioFormat *pcm;
static double delay,origin;
static int queued,generation;
static float leftPeak,rightPeak;
static BOOL audioPending;
static NSString *runningUID;
static int runningPair;
static void clearAudioQueue(void){
 generation++;[node stop];[reader cancelReading];reader=nil;trackOut=nil;
 queued=0;audioPending=NO;leftPeak=rightPeak=0;
}
static void stopSound(void){
 clearAudioQueue();[engine stop];engine=nil;node=nil;varispeed=nil;runningUID=nil;
}
static void restartSound(void){
 clearAudioQueue();audioPending=player!=nil&&!paused;
}
static void startSound(double t){
 AVAsset *asset=player.currentItem.asset;
 AVAssetTrack *track=[asset tracksWithMediaType:AVMediaTypeAudio].firstObject;
 if(!track){stopSound();return;}
 NSString *uid=config[@"uid"];
 int first=[config[@"pair"] intValue];
 NSError *e=nil;
 if(!engine.running||![runningUID isEqual:uid]||first!=runningPair){
 stopSound();
 engine=[AVAudioEngine new];
 AudioUnit au=engine.outputNode.audioUnit;
 if(uid.length){
  NSDictionary *dest=nil;
  for(NSDictionary *d in devices())if([d[@"uid"] isEqual:uid])dest=d;
  AudioDeviceID device=[dest[@"id"] unsignedIntValue];
  if(!dest||AudioUnitSetProperty(au,kAudioOutputUnitProperty_CurrentDevice,kAudioUnitScope_Global,0,&device,sizeof(device))){
   error=@"Mất kết nối sound card";stopSound();return;
  }
 }
 node=[AVAudioPlayerNode new];varispeed=[AVAudioUnitVarispeed new];
 [engine attachNode:node];[engine attachNode:varispeed];
 pcm=[[AVAudioFormat alloc] initStandardFormatWithSampleRate:48000 channels:2];
 [engine connect:node to:varispeed format:pcm];
 [engine connect:varispeed to:engine.mainMixerNode format:pcm];
 if(first){
  UInt32 count=[engine.outputNode outputFormatForBus:0].channelCount;
  int32_t *map=malloc(sizeof(int32_t)*count);for(int i=0;i<count;i++)map[i]=i==first?0:i==first+1?1:-1;
  BOOL failed=first+1>=count||AudioUnitSetProperty(au,kAudioOutputUnitProperty_ChannelMap,kAudioUnitScope_Output,0,map,sizeof(int32_t)*count);
  free(map);if(failed){error=@"Không mở được cặp kênh";stopSound();return;}
 }
 if(![engine startAndReturnError:&e]){error=e.localizedDescription?:@"Lỗi đầu ra âm thanh";stopSound();return;}
 runningUID=[uid copy];runningPair=first;
 }
 reader=[[AVAssetReader alloc] initWithAsset:asset error:&e];
 trackOut=[[AVAssetReaderTrackOutput alloc] initWithTrack:track outputSettings:@{AVFormatIDKey:@(kAudioFormatLinearPCM),AVSampleRateKey:@48000,AVNumberOfChannelsKey:@2,AVLinearPCMIsFloatKey:@YES,AVLinearPCMBitDepthKey:@32,AVLinearPCMIsNonInterleaved:@NO}];
 if(![reader canAddOutput:trackOut]){error=@"Không giải mã được nhạc";stopSound();return;}
 [reader addOutput:trackOut];
 // Device setup can take multiple frames. Sample the clock after setup.
 t=MAX(0,seconds(player.currentTime)-delay*speed);
 origin=t;reader.timeRange=CMTimeRangeMake(CMTimeMakeWithSeconds(t,48000),kCMTimePositiveInfinity);
 if(![reader startReading]){error=e.localizedDescription?:@"Lỗi đầu ra âm thanh";stopSound();return;}
 audioPending=NO;varispeed.rate=speed;node.volume=vol;
}
static void pumpSound(void){
 if(paused||ended||!player||player.timeControlStatus!=AVPlayerTimeControlStatusPlaying){
  if(node.playing)restartSound();return;
 }
 double t=seconds(player.currentTime)-delay*speed;
 if(audioPending&&t>=0)startSound(t);
 if(!node||!reader)return;
 AVAudioTime *stamp=[node playerTimeForNodeTime:node.lastRenderTime];
 if(stamp&&fabs(t-origin-stamp.sampleTime/stamp.sampleRate)>.15){restartSound();return;}
 int epoch=generation;
 for(int i=0;i<40&&queued<36000&&reader.status==AVAssetReaderStatusReading;i++){
  CMSampleBufferRef b=[trackOut copyNextSampleBuffer];if(!b)break;
  int n=(int)CMSampleBufferGetNumSamples(b);
  CMBlockBufferRef block=CMSampleBufferGetDataBuffer(b);
  if(n>0&&n<960000&&block&&CMBlockBufferGetDataLength(block)==n*8){
   NSMutableData *data=[NSMutableData dataWithLength:n*8];
   CMBlockBufferCopyDataBytes(block,0,n*8,data.mutableBytes);
   float *p=data.mutableBytes;
   AVAudioPCMBuffer *buf=[[AVAudioPCMBuffer alloc] initWithPCMFormat:pcm frameCapacity:n];
   buf.frameLength=n;float l=0,r=0;
   for(int j=0;j<n;j++){buf.floatChannelData[0][j]=p[2*j];buf.floatChannelData[1][j]=p[2*j+1];l=fmax(l,fabs(p[j*2]));r=fmax(r,fabs(p[j*2+1]));}
   queued+=n;
   [node scheduleBuffer:buf completionCallbackType:AVAudioPlayerNodeCompletionDataRendered completionHandler:^(AVAudioPlayerNodeCompletionCallbackType type){
    dispatch_async(dispatch_get_main_queue(),^{if(epoch==generation){queued-=n;leftPeak=l*vol;rightPeak=r*vol;}});
   }];
  }
  CFRelease(b);
 }
 if(reader.status==AVAssetReaderStatusFailed){error=reader.error.localizedDescription;stopSound();return;}
 if(!node.playing&&queued)[node play];
}
