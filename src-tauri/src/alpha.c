// Stream RGBA and PCM from FFmpeg. DXV3 raw texture packets carry
// premultiplied BC3 blocks, padded by replicating border pixels.
#include <libavformat/avformat.h>
#include <libavutil/intreadwrite.h>
#include <string.h>
#define STB_DXT_IMPLEMENTATION
#include "stb_dxt.h"
#define CHECK(x) do { if ((x)<0) return 1; } while(0)
int main(int argc,char**argv){
 if(argc!=2)return 1;
 AVFormatContext *in=NULL,*out=NULL;
 CHECK(avformat_open_input(&in,"pipe:0",av_find_input_format("nut"),NULL));
 CHECK(avformat_find_stream_info(in,NULL));
 CHECK(avformat_alloc_output_context2(&out,NULL,"mov",argv[1]));
 for(unsigned i=0;i<in->nb_streams;i++){
  AVStream *s=in->streams[i], *d=avformat_new_stream(out,NULL);
  if(!d)return 1;
  CHECK(avcodec_parameters_copy(d->codecpar,s->codecpar));
  d->time_base=s->time_base;d->avg_frame_rate=s->avg_frame_rate;
  AVCodecParameters *p=d->codecpar;
  p->codec_tag=0;
  if(p->codec_type==AVMEDIA_TYPE_VIDEO){
   if(p->codec_id!=AV_CODEC_ID_RAWVIDEO || p->format!=AV_PIX_FMT_RGBA)return 2;
   p->codec_id=AV_CODEC_ID_DXV;p->bits_per_coded_sample=32;
  }
 }
 CHECK(avio_open(&out->pb,argv[1],AVIO_FLAG_WRITE));
 CHECK(avformat_write_header(out,NULL));
 AVPacket *pkt=av_packet_alloc(),*v=av_packet_alloc();
 int ret;
 while((ret=av_read_frame(in,pkt))>=0){
  int i=pkt->stream_index;
  AVCodecParameters *p=in->streams[i]->codecpar;
  AVPacket *send=pkt;
  if(p->codec_type==AVMEDIA_TYPE_VIDEO){
   int w=p->width,h=p->height;
   if(w<1||h<1||(int64_t)w*h*4!=pkt->size)return 3;
   int n=((w+3)&~3)*((h+3)&~3);
   CHECK(av_new_packet(v,n+12));
   CHECK(av_packet_copy_props(v,pkt));v->stream_index=i;v->flags|=AV_PKT_FLAG_KEY;
   memcpy(v->data,"5TXD\4\0\1\0",8);AV_WL32(v->data+8,n);
   uint8_t *dst=v->data+12;
   for(int y=0;y<h;y+=4)for(int x=0;x<w;x+=4){
    uint8_t block[64];
    for(int k=0;k<16;k++){
     uint8_t *src=pkt->data+4*(FFMIN(h-1,y+k/4)*w+FFMIN(w-1,x+k%4));
     for(int c=0;c<3;c++)block[4*k+c]=(src[c]*src[3]+127)/255;
     block[4*k+3]=src[3];
    }
    stb_compress_dxt_block(dst,block,1,STB_DXT_NORMAL);dst+=16;
   }
   send=v;
  }
  av_packet_rescale_ts(send,in->streams[i]->time_base,out->streams[i]->time_base);
  CHECK(av_interleaved_write_frame(out,send));
  av_packet_unref(pkt);
 }
 if(ret!=AVERROR_EOF)return 4;
 CHECK(av_write_trailer(out));CHECK(avio_closep(&out->pb));
 avformat_close_input(&in);avformat_free_context(out);av_packet_free(&pkt);av_packet_free(&v);
 return 0;
}
