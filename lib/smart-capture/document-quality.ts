import {quadArea,quadPixels,quadSkew,type PageInspection,type Quad} from './scanner';
/** Invoice-only guidance. Signals are boundary, framing, exposure and native size; none
 * claims OCR legibility, and bright white paper is never reported as glare. */
export function documentGuidance(inspection:PageInspection|null,frame:{width:number;height:number}|null){
 if(!inspection)return 'Fit the whole page in the frame';
 if(inspection.brightness<45)return 'More light needed';
 const q=inspection.quad;
 if(!q)return inspection.miss==='edge'||inspection.miss==='large'?'Keep all four corners visible':inspection.miss==='small'?'Move closer':inspection.miss==='contrast'?'Place the page on a darker surface':'Fit the whole page in the frame';
 if(quadArea(q)<.38)return 'Move closer';
 if(frame&&quadSkew(quadPixels(q,frame.width,frame.height))>30)return 'Hold the phone flatter over the page';
 return 'Hold steady';
}
/** One restrained line after a page is safely retained. */
export function documentCaptureNote(page:{corners:Quad|null;width:number|null;height:number|null},number:number){
 if(!page.corners)return `Page ${number} saved · adjust corners if needed`;
 if(page.width&&page.height&&Math.min(page.width,page.height)<1000)return `Page ${number} saved · low camera resolution, move closer`;
 return `Page ${number} saved`;
}
/** Uploaded invoice image check: native size and severe darkness only. */
export async function inspectDocumentFile(file:File){
 if(!file.type.startsWith('image/'))return null;
 const bitmap=await createImageBitmap(file);
 try{
  if(Math.min(bitmap.width,bitmap.height)<800)return 'This photo is low resolution. Small print may not be readable; retake closer if you can.';
  const canvas=document.createElement('canvas'),scale=Math.min(1,160/Math.max(bitmap.width,bitmap.height));canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
  const ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx)return null;ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
  const {data}=ctx.getImageData(0,0,canvas.width,canvas.height);let sum=0;for(let i=0;i<data.length;i+=4)sum+=.2126*data[i]+.7152*data[i+1]+.0722*data[i+2];
  return sum/(data.length/4)<45?'This photo is very dark. Retake with more light if you can.':null;
 }finally{bitmap.close();}
}
