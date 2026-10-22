"use client";
import {useRef,useState} from 'react';
import {pageGuidance,type Quad} from '@/lib/smart-capture/scanner';
import {useDocumentScanner,type CameraMethod,type ScannerError} from '@/lib/smart-capture/use-document-scanner';
import {visionButton} from './DocumentCapture';
export type {CameraMethod};
const problems:Record<Exclude<ScannerError,''>,string>={denied:'Camera permission denied. Allow camera access or upload a photo/PDF.',busy:'Camera unavailable or in use. Upload a file or reopen the camera.',unsupported:'Camera unavailable or in use. Upload a file or reopen the camera.',stopped:'Camera stopped. Reopen camera or upload a file.',capture:'Capture could not finish. Use the shutter again or upload a file.'};
export function LivePageScanner({onCapture,onClose,busy=false}:{onCapture:(file:File,corners:Quad|null,method:CameraMethod)=>Promise<void>;onClose:()=>void;busy?:boolean}){
 const video=useRef<HTMLVideoElement>(null),[auto,setAuto]=useState(true),[torchError,setTorchError]=useState('');
 const scanner=useDocumentScanner({enabled:true,video,auto,blocked:busy,onCapture:page=>onCapture(page.file,page.corners,page.method)});
 const {quad,taking}=scanner,error=torchError||(scanner.error?problems[scanner.error]:'');
 return <div className="grid min-w-0 gap-3" aria-label="Live invoice scanner"><div className="relative overflow-hidden rounded-xl bg-black"><video ref={video} autoPlay playsInline muted className="h-auto w-full"/>{quad?<svg aria-label="Detected page boundary" viewBox="0 0 1 1" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full"><polygon points={quad.map(p=>`${p.x},${p.y}`).join(' ')} fill="none" stroke="#72e2a6" strokeWidth=".006"/></svg>:null}</div>
  <p role="status">{error||(taking||busy?'Captured locally · uploading — keep this screen open.':pageGuidance(quad))}</p>
  <div className="flex flex-wrap gap-2"><button type="button" className={visionButton} aria-pressed={auto} onClick={()=>{setAuto(!auto);scanner.rearm();}}>{auto?'Auto capture on':'Manual capture'}</button><button type="button" className={visionButton} disabled={taking||busy} onClick={scanner.capture}>Capture page</button>{scanner.torch?<button type="button" className={visionButton} onClick={()=>void scanner.toggleTorch()?.then(()=>setTorchError('')).catch(()=>setTorchError('Torch is unavailable on this camera.'))}>Light {scanner.torchOn?'off':'on'}</button>:null}</div>
  <button type="button" className={visionButton} disabled={taking||busy} onClick={scanner.rearm}>Capture another page automatically</button>
  {scanner.error?<button type="button" className={visionButton} onClick={scanner.restart}>Reopen camera</button>:null}<button type="button" className={visionButton} disabled={taking||busy} onClick={onClose}>Done scanning</button>
  <p className="text-xs">Best with a flat light page on a contrasting surface. Move the page out of view between pages, or choose “Capture another page”. Similar layouts are never discarded. Manual shutter stays available.</p>
 </div>;
}
