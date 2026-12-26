use std::fs::File;
use std::io;
use std::path::{Path, PathBuf};

use serde::Serialize;
use zip::ZipArchive;

use super::{convert_office, problem, Document, Result};

#[derive(Clone, Serialize)]
pub struct MediaItem {
    pub name: String,
    pub bytes: u64,
    pub kind: &'static str,
    #[serde(skip)]
    index: usize,
    #[serde(skip)]
    extension: String,
}

pub(super) struct MediaArchive {
    path: PathBuf,
    pub items: Vec<MediaItem>,
}

impl MediaArchive {
    pub fn write(
        &self,
        target: impl Fn(usize, &str) -> PathBuf,
        mut progress: impl FnMut(usize, usize) -> Result<()>,
    ) -> Result<()> {
        let mut archive = open_archive(&self.path)?;
        for (offset, item) in self.items.iter().enumerate() {
            let mut source = archive.by_index(item.index).map_err(problem)?;
            let mut output = File::create(target(offset + 1, &item.extension)).map_err(problem)?;
            let written = io::copy(&mut source, &mut output).map_err(problem)?;
            if written != item.bytes {
                return Err(format!("Tệp nhúng {} không đọc được đầy đủ.", item.name));
            }
            progress(offset + 1, self.items.len())?;
        }
        Ok(())
    }
}

fn open_archive(path: &Path) -> Result<ZipArchive<File>> {
    ZipArchive::new(File::open(path).map_err(problem)?).map_err(problem)
}

fn classify(extension: &str) -> Option<&'static str> {
    match extension {
        "mp4" | "m4v" | "mov" | "avi" | "wmv" | "asf" | "mpg" | "mpeg" | "mpe" | "mkv" | "webm"
        | "3gp" | "3g2" | "ogv" | "mts" | "m2ts" | "flv" | "ts" => Some("video"),
        "mp3" | "wav" | "wave" | "m4a" | "aac" | "aif" | "aiff" | "aifc" | "wma" | "flac"
        | "ogg" | "oga" | "opus" | "mid" | "midi" | "au" | "snd" | "ac3" | "amr" => Some("audio"),
        _ => None,
    }
}

pub(super) fn collect(document: &Document) -> Result<MediaArchive> {
    let path = match document.extension.as_str() {
        "pptx" => document.source.clone(),
        "ppt" => {
            let path = document.work.path().join("source.pptx");
            if !path.is_file(){convert_office(
                &document.source,
                document.work.path(),
                "pptx:Impress MS PowerPoint 2007 XML",
            )?;}
            if !path.is_file() {
                return Err("Không chuyển được PPT cũ để đọc media. Hãy thử lưu lại dưới dạng PPTX trong PowerPoint.".into());
            }
            path
        }
        _ => {
            return Err("Chọn tệp PowerPoint (.ppt hoặc .pptx) để lấy video hoặc âm thanh.".into())
        }
    };

    let mut archive = open_archive(&path)?;
    let mut items = Vec::new();
    for index in 0..archive.len() {
        let entry = archive.by_index(index).map_err(problem)?;
        let Some(name) = entry.name().strip_prefix("ppt/media/") else {
            continue;
        };
        if !entry.is_file() || name.contains(['/', '\\']) || entry.size() == 0 {
            continue;
        }
        let Some((_, extension)) = name.rsplit_once('.') else {
            continue;
        };
        let extension = extension.to_ascii_lowercase();
        let Some(kind) = classify(&extension) else {
            continue;
        };
        items.push(MediaItem {
            name: name.to_owned(),
            bytes: entry.size(),
            kind,
            index,
            extension,
        });
    }
    Ok(MediaArchive { path, items })
}

fn tags(a:&mut ZipArchive<File>,path:&str)->Result<Vec<(String,std::collections::HashMap<String,String>)>>{
 use quick_xml::events::Event;
 use std::io::Read;
 let mut bytes=Vec::new();
 a.by_name(path).map_err(problem)?.take(16*1024*1024).read_to_end(&mut bytes).map_err(problem)?;
 let mut reader=quick_xml::Reader::from_reader(bytes.as_slice());
 let mut out=vec![];
 loop{
  match reader.read_event().map_err(problem)?{
   Event::Start(e)|Event::Empty(e)=>{
    let name=e.local_name().as_ref().to_string();
    if !matches!(name.as_str(),"sldId"|"sldSz"|"Relationship"|"pic"|"off"|"ext"|"videoFile"|"audioFile"|"media"|"hlinkClick"|"push"|"fade"|"transition"|"timing"){continue}
    let mut attrs=std::collections::HashMap::new();
    for attr in e.attributes().flatten(){attrs.insert(attr.key.as_ref().to_string(),attr.value.into_owned());}
    out.push((name,attrs))
   }
   Event::End(e) if e.local_name().as_ref()=="transition"=>out.push(("/transition".into(),Default::default())),
   Event::End(e) if e.local_name().as_ref()=="pic"=>out.push(("/pic".into(),Default::default())),
   Event::Eof=>break,_=>{}
  }
 }
 Ok(out)
}
fn links(a:&mut ZipArchive<File>,p:&str)->Result<std::collections::HashMap<String,String>>{
 Ok(tags(a,p)?.into_iter().filter_map(|(_,t)|Some((t.get("Id")?.clone(),t.get("Target")?.clone()))).collect())
}
impl MediaArchive{
 pub(super) fn layout(&self)->Result<serde_json::Value>{
  let mut a=open_archive(&self.path)?;
  let rel=links(&mut a,"ppt/_rels/presentation.xml.rels")?;
  let root=tags(&mut a,"ppt/presentation.xml")?;
  let size=&root.iter().find(|(n,_)|n=="sldSz").ok_or("Thiếu canvas")?.1;
  let val=|m:&std::collections::HashMap<String,String>,k:&str|m.get(k).and_then(|v|v.parse::<f64>().ok()).unwrap_or_default();
  let (w,h)=(val(size,"cx").max(1.),val(size,"cy").max(1.));
  let mut pages=vec![];
  for (_,r) in root.iter().filter(|(n,_)|n=="sldId"){
   let file=rel.get(r.get("r:id").ok_or("Thiếu slide")?).and_then(|s|s.split('/').next_back()).ok_or("Thiếu slide")?;
   let targets=links(&mut a,&format!("ppt/slides/_rels/{file}.rels")).unwrap_or_default();
   let mut media=vec![];let mut path=None;let mut rect=[0.,0.,1.,1.];let mut pic=false;let mut complex=false;let mut fx=None;let mut duration=0.;let mut inside=false;
   for (n,t) in tags(&mut a,&format!("ppt/slides/{file}"))?{
    match n.as_str(){
     "pic"=>{pic=true;rect=[0.,0.,1.,1.];path=None},
     "off" if pic=>{rect[0]=val(&t,"x")/w;rect[1]=val(&t,"y")/h},
     "ext" if pic&&t.contains_key("cx")=>{rect[2]=val(&t,"cx")/w;rect[3]=val(&t,"cy")/h},
     "videoFile"|"audioFile"|"media" if pic=>if let Some(target)=t.get("r:embed").or(t.get("r:link")).and_then(|k|targets.get(k)){path=Some(target.clone())},
     "/pic"=>{pic=false;if let Some(ref s)=path{
       let index=self.items.iter().position(|x|Some(x.name.as_str())==s.split('/').next_back());
       media.push(serde_json::json!({"index":index,"rect":rect,"name":s}));
     }},
     "transition"=>{inside=true;complex=true;duration=match t.get("spd").map(String::as_str){Some("slow")=>1.5,Some("med")=>1.,_=>0.5};
      if let Some(ms)=t.get("p14:dur").and_then(|v|v.parse::<u32>().ok()){duration=ms.min(10000) as f64/1000.;}},
     "/transition"=>inside=false,
     "push"|"fade" if inside=>fx=Some(serde_json::json!({"kind":n,"dir":t.get("dir").map(String::as_str).unwrap_or("l"),"seconds":duration})),
     "timing"=>complex=true,_=>{}
    }
   }
   pages.push(serde_json::json!({"media":media,"effects":complex,"transition":fx}));
  }
  Ok(serde_json::json!(pages))
 }
 pub(super) fn track(&self,index:usize,dir:&Path)->Result<PathBuf>{
  let entry=self.items.get(index).ok_or("Không có video nhúng")?;
  let dest=dir.join(format!("embed-{index}.{}",entry.extension));
  if dest.is_file(){return Ok(dest)}
  let mut zip=open_archive(&self.path)?;
  let mut file=zip.by_index(entry.index).map_err(problem)?;
  if entry.bytes>16*1024*1024*1024{return Err("Media nhúng vượt 16 GB".into())}
  let mut temp=tempfile::NamedTempFile::new_in(dir).map_err(problem)?;
  if io::copy(&mut file,&mut temp).map_err(problem)?!=entry.bytes{return Err("Media nhúng chưa đầy đủ".into())}
  temp.persist(&dest).map_err(problem)?;Ok(dest)
 }
}
