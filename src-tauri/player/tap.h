#import <MediaToolbox/MediaToolbox.h>
#import <stdatomic.h>
static _Atomic float peakA,peakB;
static BOOL linked;
static void tapPrepare(MTAudioProcessingTapRef tap,CMItemCount n,const AudioStreamBasicDescription *f){}
static void tapDone(MTAudioProcessingTapRef tap){}
static void tapProcess(MTAudioProcessingTapRef tap,CMItemCount n,MTAudioProcessingTapFlags flags,AudioBufferList *buffers,CMItemCount *count,MTAudioProcessingTapFlags *outFlags){
 if(MTAudioProcessingTapGetSourceAudio(tap,n,buffers,outFlags,NULL,count)){*count=0;return;}
 float peaks[2]={0,0};
 for(int i=0;i<2;i++){
  if(!buffers->mNumberBuffers)return;
  AudioBuffer b=buffers->mBuffers[MIN(i,buffers->mNumberBuffers-1)];
  if(!b.mData||!b.mNumberChannels||b.mDataByteSize!=*count*b.mNumberChannels*4)continue;
  float *p=b.mData;
  for(int j=MIN(i,b.mNumberChannels-1);j<*count*b.mNumberChannels;j+=b.mNumberChannels)peaks[i]=fmaxf(peaks[i],fabsf(p[j]));
 }
 peakA=peaks[0];peakB=peaks[1];
}
static void attachMeters(AVPlayerItem *item){
 AVAssetTrack *track=[item.asset tracksWithMediaType:AVMediaTypeAudio].firstObject;
 peakA=0;peakB=0;if(!track)return;
 MTAudioProcessingTapCallbacks cb={0};cb.prepare=tapPrepare;cb.unprepare=tapDone;cb.process=tapProcess;
 MTAudioProcessingTapRef tap;
 if(MTAudioProcessingTapCreate(NULL,&cb,kMTAudioProcessingTapCreationFlag_PostEffects,&tap))return;
 AVMutableAudioMixInputParameters *param=[AVMutableAudioMixInputParameters audioMixInputParametersWithTrack:track];
 param.audioTapProcessor=tap;CFRelease(tap);
 AVMutableAudioMix *mix=[AVMutableAudioMix audioMix];mix.inputParameters=@[param];item.audioMix=mix;
}
static BOOL sharedClock(void){return ![config[@"pair"] intValue]&&delay==0;}
