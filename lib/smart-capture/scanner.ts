/** Replaceable, offline browser detector. Deliberately conservative: one bright
 * sheet on a contrasting background. No claim of glare or text readability. */
export type Point={x:number;y:number};
export type Quad=[Point,Point,Point,Point];
export interface ScannerAdapter{detect(image:ImageData):Quad|null;}
export const controlledScanner:ScannerAdapter={detect({data,width,height}){
 const light=(x:number,y:number)=>{const i=(y*width+x)*4;return .2126*data[i]+.7152*data[i+1]+.0722*data[i+2];};
 let min=255,max=0;for(let y=0;y<height;y+=3)for(let x=0;x<width;x+=3){const l=light(x,y);min=Math.min(min,l);max=Math.max(max,l);}
 if(max-min<65)return null;
 const threshold=min+(max-min)*.7;let count=0;
 let tl={x:width,y:height},tr={x:0,y:height},br={x:0,y:0},bl={x:width,y:0};
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){if(light(x,y)<threshold)continue;count++;if(x+y<tl.x+tl.y)tl={x,y};if(x-y>tr.x-tr.y)tr={x,y};if(x+y>br.x+br.y)br={x,y};if(y-x>bl.y-bl.x)bl={x,y};}
 const q=[tl,tr,br,bl].map(p=>({x:p.x/width,y:p.y/height})) as Quad;
 const area=quadArea(q);if(area<.22||area>.9||count/(width*height)<area*.62||q.some(p=>p.x<.015||p.y<.015||p.x>.985||p.y>.985))return null;
 // Reject degenerate/non-convex boundaries rather than display a fixed guide.
 try{validateQuad(q);}catch{return null;}return q;
}};
export function quadArea(q:Quad){return Math.abs(q.reduce((s,p,i)=>{const n=q[(i+1)%4];return s+p.x*n.y-n.x*p.y;},0))/2;}
export function validateQuad(q:Quad){if(!Array.isArray(q)||q.length!==4||q.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.y)||p.x<0||p.y<0||p.x>1||p.y>1)||quadArea(q)<.02)throw Error('Choose four corners inside the image.');for(let i=0;i<4;i++){const a=q[i],b=q[(i+1)%4],c=q[(i+2)%4];if((b.x-a.x)*(c.y-b.y)-(b.y-a.y)*(c.x-b.x)<=.0001)throw Error('Corners must follow the page clockwise.');}}
/** Normalised output rectangle → full upright input. */
export function homography(q:Quad):number[]{validateQuad(q);const [a,b,c,d]=q;const dx1=b.x-c.x,dx2=d.x-c.x,dx3=a.x-b.x+c.x-d.x,dy1=b.y-c.y,dy2=d.y-c.y,dy3=a.y-b.y+c.y-d.y;const det=dx1*dy2-dx2*dy1;if(Math.abs(det)<1e-10)throw Error('Degenerate page');const g=(dx3*dy2-dx2*dy3)/det,h=(dx1*dy3-dx3*dy1)/det;return [b.x-a.x+g*b.x,d.x-a.x+h*d.x,a.x,b.y-a.y+g*b.y,d.y-a.y+h*d.y,a.y,g,h,1];}
export function mapPoint(m:number[],x:number,y:number):Point{const w=m[6]*x+m[7]*y+m[8];return {x:(m[0]*x+m[1]*y+m[2])/w,y:(m[3]*x+m[4]*y+m[5])/w};}
export class StablePage{
 private previous:Quad|null=null;private frames=0;private latched=false;private absent=0;private captured:Quad|null=null;
 rearm(){this.latched=false;this.frames=0;}
 latch(q:Quad|null){this.latched=true;this.captured=q;this.frames=0;}
 sample(q:Quad|null){if(!q){this.previous=null;this.frames=0;if(++this.absent>=3)this.rearm();return false;}this.absent=0;const delta=this.previous?Math.max(...q.map((p,i)=>Math.hypot(p.x-this.previous![i].x,p.y-this.previous![i].y))):1;
  if(this.latched&&this.captured&&Math.max(...q.map((p,i)=>Math.hypot(p.x-this.captured![i].x,p.y-this.captured![i].y)))>.09)this.rearm();
  this.frames=delta<.012?this.frames+1:0;this.previous=q;if(this.frames>=5&&!this.latched){this.latch(q);return true;}return false;}
}
export function conservativeCorners(q:Quad):Quad {const center={x:q.reduce((n,p)=>n+p.x,0)/4,y:q.reduce((n,p)=>n+p.y,0)/4};return q.map(p=>({x:Math.max(0,Math.min(1,p.x+(p.x<center.x?-.008:.008))),y:Math.max(0,Math.min(1,p.y+(p.y<center.y?-.008:.008)))})) as Quad;}
export function pageGuidance(q:Quad|null){return !q?'Keep the whole page in view against a contrasting background.':quadArea(q)<.38?'Move closer.':'Hold steady.';}
