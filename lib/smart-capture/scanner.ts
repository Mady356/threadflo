/** Replaceable, offline browser detector. Deliberately conservative: one bright
 * sheet on a contrasting background. No claim of glare or text readability. */
export type Point={x:number;y:number};
export type Quad=[Point,Point,Point,Point];
/** Why no boundary was proposed; drives restrained guidance, never a fake outline. */
export type PageMiss='contrast'|'small'|'large'|'edge'|'sparse'|'invalid'|'unsupported';
export type PageInspection={quad:Quad|null;miss:PageMiss|null;signature:Float32Array|null;brightness:number};
export interface ScannerAdapter{detect(image:ImageData):Quad|null;inspect?(image:ImageData):PageInspection;}
const lightness=({data,width}:ImageData)=>(x:number,y:number)=>{const i=(y*width+x)*4;return .2126*data[i]+.7152*data[i+1]+.0722*data[i+2];};
export function inspectPage(image:ImageData):PageInspection{
 const {width,height}=image,light=lightness(image);
 let min=255,max=0,sum=0,n=0;for(let y=0;y<height;y+=3)for(let x=0;x<width;x+=3){const l=light(x,y);min=Math.min(min,l);max=Math.max(max,l);sum+=l;n++;}
 const brightness=n?sum/n:0,miss=(m:PageMiss):PageInspection=>({quad:null,miss:m,signature:null,brightness});
 if(max-min<65)return miss('contrast');
 const threshold=min+(max-min)*.7;let count=0;
 let tl={x:width,y:height},tr={x:0,y:height},br={x:0,y:0},bl={x:width,y:0};
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){if(light(x,y)<threshold)continue;count++;if(x+y<tl.x+tl.y)tl={x,y};if(x-y>tr.x-tr.y)tr={x,y};if(x+y>br.x+br.y)br={x,y};if(y-x>bl.y-bl.x)bl={x,y};}
 const q=[tl,tr,br,bl].map(p=>({x:p.x/width,y:p.y/height})) as Quad;
 const area=quadArea(q);
 // Pale page on a pale surface: everything clears the threshold. Not an edge problem.
 if(count/(width*height)>.9)return miss('contrast');
 if(q.some(p=>p.x<.015||p.y<.015||p.x>.985||p.y>.985))return miss('edge');
 if(area<.22)return miss('small');if(area>.9)return miss('large');
 if(count/(width*height)<area*.62)return miss('sparse');
 // Reject degenerate/non-convex boundaries rather than display a fixed guide.
 try{validateQuad(q);}catch{return miss('invalid');}
 // Every side must be a real bright→dark transition. A shadowed or folded corner
 // otherwise pulls a corner inward and the crop would silently clip content.
 if(edgeSupport(image,q,(max-min)*.25)<.75)return miss('sparse');
 return {quad:q,miss:null,signature:pageSignature(image,q),brightness};
}
export const controlledScanner:ScannerAdapter={detect:image=>inspectPage(image).quad,inspect:inspectPage};
/** Smallest fraction, over the four sides, of samples darker just outside than just inside. */
export function edgeSupport(image:ImageData,q:Quad,contrast:number){
 const {width,height}=image,light=lightness(image),at=(x:number,y:number)=>light(Math.max(0,Math.min(width-1,Math.round(x))),Math.max(0,Math.min(height-1,Math.round(y))));
 const offset=Math.max(2,Math.round(Math.min(width,height)*.012));let worst=1;
 for(let i=0;i<4;i++){const a={x:q[i].x*width,y:q[i].y*height},b={x:q[(i+1)%4].x*width,y:q[(i+1)%4].y*height},len=Math.hypot(b.x-a.x,b.y-a.y)||1;
  // Clockwise in screen space, so (dy,-dx) points away from the page.
  const nx=(b.y-a.y)/len,ny=-(b.x-a.x)/len;let ok=0,total=0;
  for(let t=.08;t<=.92;t+=.04){const x=a.x+(b.x-a.x)*t,y=a.y+(b.y-a.y)*t;total++;if(at(x-nx*offset,y-ny*offset)-at(x+nx*offset,y+ny*offset)>=contrast)ok++;}
  worst=Math.min(worst,ok/total);}
 return worst;
}
/** Lighting-normalised luminance grid of the page interior. Used only to tell a
 * different sheet from the same one when both occupy an identical rectangle. */
export function pageSignature(image:ImageData,q:Quad,cols=12,rows=16){
 const {width,height}=image,light=lightness(image),m=homography(q),out=new Float32Array(cols*rows);
 for(let r=0;r<rows;r++)for(let c=0;c<cols;c++){let s=0;for(let j=0;j<2;j++)for(let i=0;i<2;i++){const p=mapPoint(m,.04+.92*(c+(i+.5)/2)/cols,.04+.92*(r+(j+.5)/2)/rows);s+=light(Math.max(0,Math.min(width-1,Math.round(p.x*(width-1)))),Math.max(0,Math.min(height-1,Math.round(p.y*(height-1)))));}out[r*cols+c]=s/4;}
 const mean=out.reduce((n,v)=>n+v,0)/out.length,sd=Math.sqrt(out.reduce((n,v)=>n+(v-mean)**2,0)/out.length);
 // A blank sheet has no texture; keep it flat rather than amplifying sensor noise.
 for(let i=0;i<out.length;i++)out[i]=sd<2?0:(out[i]-mean)/sd;
 return out;
}
export const signatureDistance=(a:Float32Array,b:Float32Array)=>a.length!==b.length?Infinity:a.reduce((n,v,i)=>n+Math.abs(v-b[i]),0)/a.length;
/** Above this, the sheet in view is treated as a different page (see capture-v2 tests). */
export const PAGE_CHANGE=.18;
export function quadArea(q:Quad){return Math.abs(q.reduce((s,p,i)=>{const n=q[(i+1)%4];return s+p.x*n.y-n.x*p.y;},0))/2;}
export function validateQuad(q:Quad){if(!Array.isArray(q)||q.length!==4||q.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.y)||p.x<0||p.y<0||p.x>1||p.y>1)||quadArea(q)<.02)throw Error('Choose four corners inside the image.');for(let i=0;i<4;i++){const a=q[i],b=q[(i+1)%4],c=q[(i+2)%4];if((b.x-a.x)*(c.y-b.y)-(b.y-a.y)*(c.x-b.x)<=.0001)throw Error('Corners must follow the page clockwise.');}}
/** Normalised output rectangle → full upright input. */
export function homography(q:Quad):number[]{validateQuad(q);const [a,b,c,d]=q;const dx1=b.x-c.x,dx2=d.x-c.x,dx3=a.x-b.x+c.x-d.x,dy1=b.y-c.y,dy2=d.y-c.y,dy3=a.y-b.y+c.y-d.y;const det=dx1*dy2-dx2*dy1;if(Math.abs(det)<1e-10)throw Error('Degenerate page');const g=(dx3*dy2-dx2*dy3)/det,h=(dx1*dy3-dx3*dy1)/det;return [b.x-a.x+g*b.x,d.x-a.x+h*d.x,a.x,b.y-a.y+g*b.y,d.y-a.y+h*d.y,a.y,g,h,1];}
export function mapPoint(m:number[],x:number,y:number):Point{const w=m[6]*x+m[7]*y+m[8];return {x:(m[0]*x+m[1]*y+m[2])/w,y:(m[3]*x+m[4]*y+m[5])/w};}
/** Normalised corners → pixel corners of the image they were detected on. */
export const quadPixels=(q:Quad,width:number,height:number)=>q.map(p=>({x:p.x*width,y:p.y*height})) as Quad;
/** Where a video's pixels actually land inside its element (object-fit contain/cover). */
export function previewRect(boxWidth:number,boxHeight:number,sourceWidth:number,sourceHeight:number,fit:string){
 if(!sourceWidth||!sourceHeight)return {left:0,top:0,width:boxWidth,height:boxHeight};
 const scale=(fit==='cover'?Math.max:Math.min)(boxWidth/sourceWidth,boxHeight/sourceHeight),width=sourceWidth*scale,height=sourceHeight*scale;
 return fit==='fill'?{left:0,top:0,width:boxWidth,height:boxHeight}:{left:(boxWidth-width)/2,top:(boxHeight-height)/2,width,height};
}
export class StablePage{
 private previous:Quad|null=null;private frames=0;private latched=false;private absent=0;private captured:Quad|null=null;private content:Float32Array|null=null;
 /** Auto captures declined because the stable sheet matched the last captured one. */
 suppressed=0;
 /** Explicit re-arm: the next stable sheet may be captured even if it looks the same. */
 rearm(){this.unlatch();this.content=null;}
 private unlatch(){this.latched=false;this.frames=0;}
 latch(q:Quad|null,signature?:Float32Array|null){this.latched=true;this.captured=q;this.frames=0;if(signature)this.content=signature;}
 sample(q:Quad|null,signature?:Float32Array|null){if(!q){this.previous=null;this.frames=0;if(++this.absent>=3)this.unlatch();return false;}this.absent=0;const delta=this.previous?Math.max(...q.map((p,i)=>Math.hypot(p.x-this.previous![i].x,p.y-this.previous![i].y))):1;
  // Moved sheet or different visible content → next page may arrive in the same rectangle.
  if(this.latched&&this.captured&&(Math.max(...q.map((p,i)=>Math.hypot(p.x-this.captured![i].x,p.y-this.captured![i].y)))>.09||signature&&this.content&&signatureDistance(signature,this.content)>PAGE_CHANGE))this.unlatch();
  this.frames=delta<.012?this.frames+1:0;this.previous=q;
  if(this.frames>=5&&!this.latched){
   // A hand passing over, or a nudged sheet, must not capture the same page again.
   if(signature&&this.content&&signatureDistance(signature,this.content)<=PAGE_CHANGE){this.suppressed++;this.latch(q);return false;}
   this.latch(q,signature);return true;}
  return false;}
}
export function conservativeCorners(q:Quad):Quad {const center={x:q.reduce((n,p)=>n+p.x,0)/4,y:q.reduce((n,p)=>n+p.y,0)/4};return q.map(p=>({x:Math.max(0,Math.min(1,p.x+(p.x<center.x?-.008:.008))),y:Math.max(0,Math.min(1,p.y+(p.y<center.y?-.008:.008)))})) as Quad;}
export function pageGuidance(q:Quad|null){return !q?'Keep the whole page in view against a contrasting background.':quadArea(q)<.38?'Move closer.':'Hold steady.';}
/** Largest corner-angle deviation from 90°, in degrees. */
export function quadSkew(q:Quad){return Math.max(...q.map((p,i)=>{const a=q[(i+3)%4],b=q[(i+1)%4],u={x:a.x-p.x,y:a.y-p.y},v={x:b.x-p.x,y:b.y-p.y};return Math.abs(Math.acos(Math.max(-1,Math.min(1,(u.x*v.x+u.y*v.y)/(Math.hypot(u.x,u.y)*Math.hypot(v.x,v.y)||1))))*180/Math.PI-90);}));}
