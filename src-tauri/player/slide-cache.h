// Staging runs off the playback queue. Textures stay immutable while a slide
// is displayed, fading out or being encoded for the Program monitor.
static NSCache<NSArray *,CIImage *> *slideCache;
static dispatch_queue_t staging;
static NSArray *imageKey(NSString *path){
 NSDictionary *attrs=[[NSFileManager defaultManager] attributesOfItemAtPath:path error:nil];
 return attrs?@[path,attrs.fileModificationDate,@(attrs.fileSize),@(attrs.fileSystemFileNumber)]:nil;
}
static CIImage *gpuSnapshot(CIImage *pic){
 if(!pic||CGRectIsEmpty(pic.extent)||CGRectIsInfinite(pic.extent))return nil;
 size_t w=ceil(pic.extent.size.width),h=ceil(pic.extent.size.height);
 if(w>8192||h>8192||w*h>34000000)return nil;
 MTLTextureDescriptor *desc=[MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatBGRA8Unorm width:w height:h mipmapped:NO];
 desc.usage=MTLTextureUsageShaderRead|MTLTextureUsageShaderWrite|MTLTextureUsageRenderTarget;
 desc.storageMode=MTLStorageModePrivate;
 id<MTLTexture> tex=[gpu newTextureWithDescriptor:desc];
 if(!tex)return nil;
 id<MTLCommandBuffer> cmd=[queue commandBuffer];
 [ci render:pic toMTLTexture:tex commandBuffer:cmd bounds:pic.extent colorSpace:space];
 [cmd commit];[cmd waitUntilCompleted];
 if(cmd.status!=MTLCommandBufferStatusCompleted)return nil;
 return [CIImage imageWithMTLTexture:tex options:@{kCIImageColorSpace:(__bridge id)space}];
}
static CIImage *loadSlide(NSString *path){
 NSArray *key=imageKey(path);
 if(!key)return nil;
 CIImage *cached=[slideCache objectForKey:key];
 if(cached)return cached;
 CIImage *raw=[CIImage imageWithContentsOfURL:[NSURL fileURLWithPath:path]];
 CIImage *ready=gpuSnapshot(raw);
 if(ready)[slideCache setObject:ready forKey:key cost:4*ready.extent.size.width*ready.extent.size.height];
 return ready?:raw;
}
static void stageSlide(NSString *path){
 dispatch_async(staging,^{@autoreleasepool{
  @try{loadSlide(path);}@catch(NSException *e){NSLog(@"Slide preload: %@",e.reason);}
 }});
}
