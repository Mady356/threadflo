import sharp from 'sharp';
import {createHash} from 'node:crypto';
import {AuthError} from './auth';
import type {OperationalActor} from './operational/authz';
import {captureCheck,captureDB,deriveCapture,sourceBytes} from './smart-capture';
import {EVIDENCE_BUCKET} from './vision-storage';
import {homography,mapPoint,type Quad} from '@/lib/smart-capture/scanner';
import {validateCapture,type CaptureAsset} from '@/lib/smart-capture/validation';
/** Deterministic bilinear warp. Input is always the retained full upright source. */
export async function correctPerspective(a:OperationalActor,id:string,corners:Quad){
 const matrix=homography(corners),row=await deriveCapture(a,id);
 if(row.mode!=='invoice'||row.expected_mime==='application/pdf')throw new AuthError('Paper correction is only available for invoice photos.',400);
 const meta=row.metadata as CaptureAsset;
 const bytes=await sourceBytes(a,row);
 const {data,info}=await sharp(bytes,{limitInputPixels:60_000_000}).rotate().resize({width:2800,height:2800,fit:'inside',withoutEnlargement:true}).removeAlpha().toColourspace('srgb').raw().toBuffer({resolveWithObject:true});
 const distance=(i:number,j:number)=>Math.hypot((corners[i].x-corners[j].x)*info.width,(corners[i].y-corners[j].y)*info.height);
 const width=Math.max(1,Math.round(Math.max(distance(0,1),distance(3,2)))),height=Math.max(1,Math.round(Math.max(distance(0,3),distance(1,2))));
 if(width*height>8_000_000)throw new AuthError('Crop is too large to process safely.',400);
 const out=Buffer.alloc(width*height*3);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const p=mapPoint(matrix,(x+.5)/width,(y+.5)/height);const sx=Math.min(info.width-1,Math.max(0,p.x*(info.width-1))),sy=Math.min(info.height-1,Math.max(0,p.y*(info.height-1))),ix=Math.floor(sx),iy=Math.floor(sy),jx=Math.min(ix+1,info.width-1),jy=Math.min(iy+1,info.height-1),fx=sx-ix,fy=sy-iy;
  for(let c=0;c<3;c++)out[(y*width+x)*3+c]=Math.round(data[(iy*info.width+ix)*3+c]*(1-fx)*(1-fy)+data[(iy*info.width+jx)*3+c]*fx*(1-fy)+data[(jy*info.width+ix)*3+c]*(1-fx)*fy+data[(jy*info.width+jx)*3+c]*fx*fy);
 }
 const encoded=await sharp(out,{raw:{width,height,channels:3}}).jpeg({quality:96}).toBuffer(),hash=createHash('sha256').update(encoded).digest('hex'),path=`business/${a.businessId}/capture/${id}/scan-${hash}`;
 const stored=await captureDB().storage.from(EVIDENCE_BUCKET).upload(path,encoded,{contentType:'image/jpeg',upsert:false});if(stored.error&&!/already exists|duplicate/i.test(stored.error.message))throw Error('Could not store correction');
 const derivative:CaptureAsset['derivatives'][number]={derivative_id:`scan-${hash}`,purpose:'document_scan',file:{storage_key:path,sha256:hash,byte_size:encoded.length,mime_type:'image/jpeg',width_px:width,height_px:height},operations:['perspective'],pipeline_version:'capture-v2.1',map_to_oriented_source:{kind:'homography',matrix3x3:matrix as [number,number,number,number,number,number,number,number,number],map_storage_key:null,source_page_number:null,note:'Bilinear perspective correction; no contrast or colour alteration. Maps normalised derivative to full upright acquired image.'}};
 const next=validateCapture({...meta,derivatives:[...meta.derivatives.filter(d=>d.derivative_id!==derivative.derivative_id),derivative]});
 // Compare snapshot so two open crop editors cannot silently replace each other.
 const result=captureCheck(await captureDB().from('capture_assets').update({metadata:next}).eq('id',id).eq('metadata',JSON.stringify(meta)).select('id').maybeSingle());if(!result)throw new AuthError('Page changed; reopen the correction editor.',409);
 return {id,url:`/api/capture/assets/${id}?view=document_scan`,metadata:next};
}
