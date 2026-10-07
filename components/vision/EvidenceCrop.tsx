"use client";
import {useState} from 'react';
type Box={x:number;y:number;width:number;height:number};
/** Original upright pixels, enlarged only for inspection; never a generated view. */
export function EvidenceCrop({assetId,box}:{assetId:string;box:Box}){
 const [ratio,setRatio]=useState<number|null>(null);
 const valid=box.width>0&&box.height>0;
 if(!valid)return null;
 return <figure className="mt-2"><figcaption className="text-xs">Source region crop · unverified</figcaption><div className="relative overflow-hidden rounded border" style={{aspectRatio:ratio?ratio*box.width/box.height:1}}>
  <img alt="Original evidence region" src={`/api/capture/assets/${assetId}?view=oriented_source`} onLoad={e=>setRatio(e.currentTarget.naturalWidth/e.currentTarget.naturalHeight)} style={{position:'absolute',maxWidth:'none',width:`${100/box.width}%`,left:`${-100*box.x/box.width}%`,top:`${-100*box.y/box.height}%`}}/>
 </div></figure>;
}
