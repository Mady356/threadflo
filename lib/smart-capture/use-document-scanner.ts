"use client";
import {useEffect,useRef,useState,type RefObject} from 'react';
import {controlledScanner,conservativeCorners,quadArea,StablePage,type PageInspection,type Quad,type ScannerAdapter} from './scanner';
export type CameraMethod='video_frame'|'camera_still';
/** One acquired page. `file` holds actual camera pixels; corners were re-detected on them. */
export type ScannedPage={file:File;corners:Quad|null;method:CameraMethod;width:number|null;height:number|null;automatic:boolean};
export type ScannerError=''|'denied'|'busy'|'unsupported'|'stopped'|'capture';
export type ScannerMetrics={openedAt:number;autoCaptures:number;manualCaptures:number;suppressed:number;manualAfterSuppressed:number;cornerMisses:number;failures:number};
type Capabilities=MediaTrackCapabilities&{torch?:boolean;focusMode?:string[]};
type StillCapture=new(t:MediaStreamTrack)=>{takePhoto:()=>Promise<Blob>};
/** Headless camera + page detector shared by every document camera surface. It owns the
 * stream, bounded 320px detection, stability, auto capture and re-arming; callers render. */
export function useDocumentScanner({enabled,video,auto,blocked=false,onCapture,adapter=controlledScanner,minArea=.38}:{enabled:boolean;video:RefObject<HTMLVideoElement|null>;auto:boolean;blocked?:boolean;onCapture:(page:ScannedPage)=>Promise<void>;adapter?:ScannerAdapter;minArea?:number}){
 const callback=useRef(onCapture),held=useRef(blocked),autoRef=useRef(auto),capturing=useRef(false),stable=useRef(new StablePage()),track=useRef<MediaStreamTrack|null>(null),preview=useRef<PageInspection|null>(null),duplicateRef=useRef(false);
 callback.current=onCapture;held.current=blocked;autoRef.current=auto;
 const grab=useRef<(automatic:boolean)=>void>(()=>undefined);
 const metrics=useRef<ScannerMetrics>({openedAt:Date.now(),autoCaptures:0,manualCaptures:0,suppressed:0,manualAfterSuppressed:0,cornerMisses:0,failures:0});
 const [inspection,setInspection]=useState<PageInspection|null>(null),[ready,setReady]=useState(false),[error,setError]=useState<ScannerError>(''),[taking,setTaking]=useState(false),[torch,setTorch]=useState(false),[torchOn,setTorchOn]=useState(false),[restart,setRestart]=useState(0),[duplicate,setDuplicate]=useState(false);
 const flagDuplicate=(value:boolean)=>{duplicateRef.current=value;setDuplicate(value);};
 useEffect(()=>{if(!enabled)return;let closed=false,generation=0,stream:MediaStream|null=null,timer:ReturnType<typeof setTimeout>|undefined;
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true})!;
  const inspect=(image:ImageData):PageInspection=>adapter.inspect?adapter.inspect(image):{quad:adapter.detect(image),miss:null,signature:null,brightness:0};
  // Detection and stability only ever see this bounded frame, never the stored original.
  function sample(source:CanvasImageSource,w:number,h:number){const scale=Math.min(1,320/Math.max(w,h));canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));ctx.drawImage(source,0,0,canvas.width,canvas.height);return inspect(ctx.getImageData(0,0,canvas.width,canvas.height));}
  const stop=()=>{if(timer)clearTimeout(timer);timer=undefined;stream?.getTracks().forEach(t=>t.stop());stream=null;track.current=null;if(video.current)video.current.srcObject=null;setReady(false);setTorch(false);setTorchOn(false);};
  grab.current=automatic=>{if(closed||capturing.current||held.current||document.hidden)return;const v=video.current;if(!v?.videoWidth)return;capturing.current=true;setTaking(true);
   const seen=preview.current;stable.current.latch(seen?.quad||null,seen?.signature);
   if(automatic)metrics.current.autoCaptures++;else{metrics.current.manualCaptures++;if(duplicateRef.current)metrics.current.manualAfterSuppressed++;}
   flagDuplicate(false);
   void(async()=>{let blob:Blob|null=null,method:CameraMethod='video_frame',width:number|null=null,height:number|null=null;const TrackCapture=(window as unknown as {ImageCapture?:StillCapture}).ImageCapture;
    try{if(TrackCapture&&track.current){let timeout:ReturnType<typeof setTimeout>|undefined;try{blob=await Promise.race([new TrackCapture(track.current).takePhoto(),new Promise<never>((_,reject)=>{timeout=setTimeout(()=>reject(Error('Still capture timed out')),10000);})]);method='camera_still';}catch{/* Unsupported still capture falls back to actual video pixels. */}finally{clearTimeout(timeout);}}
     if(!blob){const full=document.createElement('canvas');full.width=width=v.videoWidth;full.height=height=v.videoHeight;full.getContext('2d')!.drawImage(v,0,0);blob=await new Promise<Blob|null>(r=>full.toBlob(r,'image/jpeg',.97));}
     if(!blob||closed)return;
     // Re-detect on acquired pixels; a still may differ from the preview in size, crop or field of view.
     let corners:Quad|null=null;try{const bitmap=await createImageBitmap(blob);try{width=bitmap.width;height=bitmap.height;corners=sample(bitmap,bitmap.width,bitmap.height).quad;}finally{bitmap.close();}}catch{/* Keep the source if this browser cannot decode a still for detection. */}
     if(!corners)metrics.current.cornerMisses++;
     if(closed)return;
     await callback.current({file:new File([blob],`invoice-${Date.now()}.${blob.type==='image/png'?'png':'jpg'}`,{type:blob.type||'image/jpeg'}),corners:corners?conservativeCorners(corners):null,method,width,height,automatic});
    }catch{metrics.current.failures++;if(!closed)setError('capture');}finally{capturing.current=false;if(!closed)setTaking(false);}
   })();
  };
  const tick=()=>{if(closed||document.hidden)return;const v=video.current;
   if(v?.videoWidth&&!capturing.current&&!held.current){const result=sample(v,v.videoWidth,v.videoHeight);preview.current=result;setInspection(result);
    if(autoRef.current){const before=stable.current.suppressed,usable=result.quad&&quadArea(result.quad)>=minArea?result.quad:null,fire=stable.current.sample(usable,usable?result.signature:null);
     if(stable.current.suppressed!==before){metrics.current.suppressed++;flagDuplicate(true);}else if(!result.quad&&duplicateRef.current)flagDuplicate(false);
     if(fire)grab.current(true);}}
   timer=setTimeout(tick,300);};
  async function start(){const mine=++generation;try{if(!navigator.mediaDevices?.getUserMedia)throw Error('unsupported');const media=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:2560},height:{ideal:1920}},audio:false});
    // A newer start (visibility flip, restart) or a closed screen owns the camera now.
    if(closed||document.hidden||mine!==generation){media.getTracks().forEach(t=>t.stop());return;}
    stop();stream=media;track.current=media.getVideoTracks()[0];const caps=track.current.getCapabilities?.() as Capabilities|undefined;setTorch(Boolean(caps?.torch));
    if(caps?.focusMode?.includes('continuous'))void track.current.applyConstraints({advanced:[{focusMode:'continuous'} as MediaTrackConstraintSet]}).catch(()=>undefined);
    track.current.onended=()=>{if(!closed&&stream===media){stop();setError('stopped');}};
    if(!video.current){stop();return;}video.current.srcObject=media;await video.current.play().catch(()=>undefined);if(closed||mine!==generation)return;setError('');setReady(true);tick();
   }catch(e){if(!closed&&mine===generation)setError(e instanceof Error&&e.message==='unsupported'?'unsupported':e instanceof DOMException&&e.name==='NotAllowedError'?'denied':'busy');}}
  const visibility=()=>{if(document.hidden){generation++;stop();setInspection(null);}else if(!closed)void start();};document.addEventListener('visibilitychange',visibility);void start();
  return()=>{closed=true;generation++;stop();document.removeEventListener('visibilitychange',visibility);};
 },[enabled,restart,adapter,video,minArea]);
 return {quad:inspection?.quad||null,inspection,ready,error,taking,duplicate,torch,torchOn,metrics:metrics.current,
  capture:()=>grab.current(false),
  /** Explicit next-page control for a sheet that looks like the one just captured. */
  rearm:()=>{stable.current.rearm();flagDuplicate(false);},
  restart:()=>{setError('');setRestart(n=>n+1);},
  toggleTorch:()=>track.current?.applyConstraints({advanced:[{torch:!torchOn} as MediaTrackConstraintSet]}).then(()=>setTorchOn(!torchOn)),
 };
}
