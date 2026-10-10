import { strict as assert } from "node:assert";
import { assessProductPhotoPixels } from "../lib/smart-capture/photo-quality";

function solid(r:number,g:number,b:number,width=100,height=100) {
  const data=new Uint8ClampedArray(width*height*4);
  for(let p=0;p<data.length;p+=4){data[p]=r;data[p+1]=g;data[p+2]=b;data[p+3]=255;}
  return {data,width,height};
}
assert.equal(assessProductPhotoPixels(solid(8,8,8),"overview").reason,"low_light");
assert.equal(assessProductPhotoPixels(solid(255,255,255),"overview").reason,"glare");
assert.equal(assessProductPhotoPixels(solid(125,125,125),"overview").reason,"none");
assert.equal(assessProductPhotoPixels(solid(125,125,125),"detail",400,400).reason,"low_resolution");
assert.equal(assessProductPhotoPixels(solid(125,125,125),"detail",2000,1400).reason,"none");
console.log("Smart Capture local quality tests passed.");
