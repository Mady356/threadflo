"use client";
import {useEffect,useRef,useState} from 'react';
import {controlledScanner,conservativeCorners,pageGuidance,quadArea,StablePage,type Quad} from '@/lib/smart-capture/scanner';
import {visionButton} from './DocumentCapture';
export type CameraMethod='video_frame'|'camera_still';
type Capabilities=MediaTrackCapabilities&{torch?:boolean;focusMode?:string[]};
export function LivePageScanner({onCapture,onClose,busy=false}:{onCapture:(file:File,corners:Quad|null,method:CameraMethod)=>Promise<void>;onClose:()=>void;busy?:boolean}){
 const video=useRef<HTMLVideoElement>(null),callback=useRef(onCapture),capturing=useRef(false),blocked=useRef(busy),autoRef=useRef(true),stable=useRef(new StablePage());callback.current=onCapture;blocked.current=busy;
 const [quad,setQuad]=useState<Quad|null>(null),[error,setError]=useState(''),[auto,setAuto]=useState(true),[taking,setTaking]=useState(false),[torch,setTorch]=useState(false),[torchOn,setTorchOn]=useState(false),[restart,setRestart]=useState(0);
 const grab=useRef<()=>void>(()=>undefined),track=useRef<MediaStreamTrack|null>(null),preview=useRef<Quad|null>(null);
 useEffect(()=>{let closed=false,stream:MediaStream|null=null,timer:ReturnType<typeof setTimeout>|undefined;const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true})!;
  function sample(source:CanvasImageSource,w:number,h:number){const scale=Math.min(1,320/Math.max(w,h));canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));ctx.drawImage(source,0,0,canvas.width,canvas.height);return controlledScanner.detect(ctx.getImageData(0,0,canvas.width,canvas.height));}
  const stop=()=>{if(timer)clearTimeout(timer);stream?.getTracks().forEach(t=>t.stop());stream=null;track.current=null;};
  grab.current=()=>{if(closed||capturing.current||blocked.current||document.hidden)return;const v=video.current;if(!v?.videoWidth)return;capturing.current=true;setTaking(true);stable.current.latch(preview.current);
   void(async()=>{let blob:Blob|null=null,method:CameraMethod='video_frame';const TrackCapture=(window as unknown as {ImageCapture?:new(t:MediaStreamTrack)=>{takePhoto:()=>Promise<Blob>}}).ImageCapture;
    try{if(TrackCapture&&track.current){let timeout:ReturnType<typeof setTimeout>|undefined;try{blob=await Promise.race([new TrackCapture(track.current).takePhoto(),new Promise<never>((_,reject)=>{timeout=setTimeout(()=>reject(Error('Still capture timed out')),10000);})]);method='camera_still';}catch{/* Unsupported still capture falls back to actual video pixels. */}finally{clearTimeout(timeout);}}
     if(!blob){const full=document.createElement('canvas');full.width=v.videoWidth;full.height=v.videoHeight;full.getContext('2d')!.drawImage(v,0,0);blob=await new Promise<Blob|null>(r=>full.toBlob(r,'image/jpeg',.97));}
     if(!blob||closed)return;
     // Re-detect on acquired pixels; never reuse preview coordinates for a still.
     let corners:Quad|null=null;try{const bitmap=await createImageBitmap(blob);try{corners=sample(bitmap,bitmap.width,bitmap.height);}finally{bitmap.close();}}catch{/* Keep the source if this browser cannot decode a still for detection. */}
     if(closed||document.hidden)return;
     await callback.current(new File([blob],`invoice-${Date.now()}.${blob.type==='image/png'?'png':'jpg'}`,{type:blob.type||'image/jpeg'}),corners?conservativeCorners(corners):null,method);
    }catch{if(!closed)setError('Capture could not finish. Use the shutter again or upload a file.');}finally{capturing.current=false;if(!closed)setTaking(false);}
   })();
  };
  const tick=()=>{if(closed||document.hidden)return;const v=video.current;if(v?.videoWidth&&!capturing.current&&!blocked.current){const q=sample(v,v.videoWidth,v.videoHeight);preview.current=q;setQuad(q);if(stable.current.sample(q&&quadArea(q)>=.38?q:null)&&autoRef.current)grab.current();}timer=setTimeout(tick,300);};
  async function start(){try{if(!navigator.mediaDevices?.getUserMedia)throw Error('No camera');const media=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:2560},height:{ideal:1920}},audio:false});if(closed||document.hidden){media.getTracks().forEach(t=>t.stop());return;}stream=media;track.current=media.getVideoTracks()[0];const caps=track.current.getCapabilities?.() as Capabilities|undefined;setTorch(Boolean(caps?.torch));setTorchOn(false);
    if(caps?.focusMode?.includes('continuous'))void track.current.applyConstraints({advanced:[{focusMode:'continuous'} as MediaTrackConstraintSet]}).catch(()=>undefined);
    track.current.onended=()=>{if(!closed){stop();setError('Camera stopped. Reopen camera or upload a file.');}};video.current!.srcObject=media;await video.current!.play();setError('');tick();
   }catch(e){if(!closed)setError(e instanceof DOMException&&e.name==='NotAllowedError'?'Camera permission denied. Allow camera access or upload a photo/PDF.':'Camera unavailable or in use. Upload a file or reopen the camera.');}}
  const visibility=()=>{if(document.hidden){stop();setQuad(null);}else if(!closed)void start();};document.addEventListener('visibilitychange',visibility);void start();
  return()=>{closed=true;stop();document.removeEventListener('visibilitychange',visibility);};
 },[restart]);
 return <div className="grid min-w-0 gap-3" aria-label="Live invoice scanner"><div className="relative overflow-hidden rounded-xl bg-black"><video ref={video} autoPlay playsInline muted className="h-auto w-full"/>{quad?<svg aria-label="Detected page boundary" viewBox="0 0 1 1" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full"><polygon points={quad.map(p=>`${p.x},${p.y}`).join(' ')} fill="none" stroke="#72e2a6" strokeWidth=".006"/></svg>:null}</div>
  <p role="status">{error||(taking||busy?'Captured locally · uploading — keep this screen open.':pageGuidance(quad))}</p>
  <div className="flex flex-wrap gap-2"><button type="button" className={visionButton} aria-pressed={auto} onClick={()=>{autoRef.current=!auto;setAuto(!auto);stable.current.rearm();}}>{auto?'Auto capture on':'Manual capture'}</button><button type="button" className={visionButton} disabled={taking||busy} onClick={()=>grab.current()}>Capture page</button>{torch?<button type="button" className={visionButton} onClick={()=>void track.current?.applyConstraints({advanced:[{torch:!torchOn} as MediaTrackConstraintSet]}).then(()=>setTorchOn(!torchOn)).catch(()=>setError('Torch is unavailable on this camera.'))}>Light {torchOn?'off':'on'}</button>:null}</div>
  <button type="button" className={visionButton} disabled={taking||busy} onClick={()=>stable.current.rearm()}>Capture another page automatically</button>
  {error?<button type="button" className={visionButton} onClick={()=>setRestart(n=>n+1)}>Reopen camera</button>:null}<button type="button" className={visionButton} disabled={taking||busy} onClick={onClose}>Done scanning</button>
  <p className="text-xs">Best with a flat light page on a contrasting surface. Move the page out of view between pages, or choose “Capture another page”. Similar layouts are never discarded. Manual shutter stays available.</p>
 </div>;
}
