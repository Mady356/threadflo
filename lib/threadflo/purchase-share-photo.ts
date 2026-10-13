/** Stamp only a sharing copy. The retained source and its evidence hash never change. */
export async function stampPurchasePhoto(source: File, code: string): Promise<File> {
  const bitmap = await createImageBitmap(source);
  try {
    const canvas = document.createElement('canvas'), scale = Math.min(1600 / bitmap.width, 1);
    canvas.width = Math.max(1,Math.round(bitmap.width * scale));
    canvas.height = Math.max(1,Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if(!ctx)throw Error('Photo sharing is unavailable in this browser.');
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    const margin = Math.min(24,canvas.width*.04), padding = Math.min(10,canvas.width*.025), size = Math.max(14,canvas.width*.022);
    ctx.font=`600 ${size}px monospace`; ctx.textBaseline='top';
    const rows:string[]=[];let row='';
    for(const char of code){if(row&&ctx.measureText(row+char).width>canvas.width-2*margin-2*padding){rows.push(row);row='';}row+=char;}if(row)rows.push(row);
    const lineHeight=size*1.3,height=rows.length*lineHeight+2*padding,width=Math.min(canvas.width-2*margin,Math.max(0,...rows.map(r=>ctx.measureText(r).width))+2*padding);
    const top=Math.max(margin,canvas.height-margin-height);
    ctx.fillStyle='rgba(14,14,28,0.78)';ctx.beginPath();ctx.roundRect(margin,top,width,height,Math.min(8,padding));ctx.fill();
    ctx.fillStyle='white';rows.forEach((text,i)=>ctx.fillText(text,margin+padding,top+padding+i*lineHeight));
    const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Could not prepare the photo for sharing.')),'image/jpeg',.92));
    return new File([blob],source.name.replace(/\.[^.]+$/,'.jpg'),{type:'image/jpeg'});
  }finally{bitmap.close();}
}
