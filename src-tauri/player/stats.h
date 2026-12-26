#import <mach/mach.h>
#import <IOKit/IOKitLib.h>

// Sample system counters in the player process, without launching shell tools.
static NSDictionary *machineStats(void){
 NSMutableDictionary *values=[NSMutableDictionary dictionary];
 static host_cpu_load_info_data_t previous;
 static BOOL primed;
 host_t host=mach_host_self();
 host_cpu_load_info_data_t cpu;
 mach_msg_type_number_t count=HOST_CPU_LOAD_INFO_COUNT;
 if(host_statistics(host,HOST_CPU_LOAD_INFO,(host_info_t)&cpu,&count)==KERN_SUCCESS){
  uint64_t total=0,idle=0;
  for(int i=0;i<CPU_STATE_MAX;i++){
   uint32_t delta=cpu.cpu_ticks[i]-previous.cpu_ticks[i];
   total+=delta;if(i==CPU_STATE_IDLE)idle=delta;
  }
  if(primed&&total)values[@"cpu"]=@(round(100.*(total-idle)/total));
  previous=cpu;primed=YES;
 }
 vm_statistics64_data_t vm;
 count=HOST_VM_INFO64_COUNT;
 if(host_statistics64(host,HOST_VM_INFO64,(host_info64_t)&vm,&count)==KERN_SUCCESS){
  double used=(double)vm.internal_page_count+vm.wire_count+vm.compressor_page_count-vm.purgeable_count;
  double percent=100.*used*vm_kernel_page_size/NSProcessInfo.processInfo.physicalMemory;
  values[@"ram"]=@(round(MAX(0,MIN(100,percent))));
 }
 mach_port_deallocate(mach_task_self(),host);
 io_iterator_t it;
 if(IOServiceGetMatchingServices(kIOMainPortDefault,IOServiceMatching("IOAccelerator"),&it)==KERN_SUCCESS){
  io_service_t service;
  while((service=IOIteratorNext(it))){
   NSDictionary *stats=CFBridgingRelease(IORegistryEntryCreateCFProperty(service,CFSTR("PerformanceStatistics"),kCFAllocatorDefault,0));
   NSNumber *usage=stats[@"Device Utilization %"];
   if([usage isKindOfClass:NSNumber.class]&&usage.doubleValue>=0&&usage.doubleValue<=100)
    values[@"gpu"]=@(round(MAX([values[@"gpu"] doubleValue],usage.doubleValue)));
   IOObjectRelease(service);
  }
  IOObjectRelease(it);
 }
 return values;
}
