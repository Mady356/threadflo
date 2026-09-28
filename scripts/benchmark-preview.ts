import { readFile } from 'node:fs/promises';
import { decomposeImage } from '../lib/visual-decomposition/engine';
async function main(){for(const name of ['kurta_front.png','garment_patchwork.jpg']){const bytes=await readFile(`fixtures/visual-decomposition/${name}`);const start=performance.now();const result=await decomposeImage(bytes,{name,mime:name.endsWith('png')?'image/png':'image/jpeg'});console.log(JSON.stringify({name,previewMs:Math.round(performance.now()-start),regions:result.regions.length}));}}
void main();
