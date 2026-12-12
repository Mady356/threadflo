(async()=>{
 const pid=fixture.sample[0].product_id;
 const prod=(await db.query("select id,title,parent_product_id,current_entity_id from products where id=$1",[pid])).rows[0];
 const target=prod.parent_product_id||prod.id;
 // Photo on the design card and on the colourway, both through the legacy product_media path.
 for(const id of [target,prod.id]) await db.query("insert into product_media(id,product_id,media_type,media_url,purpose,uploaded_at) values (gen_random_uuid(),$1,'image','/icon.svg','product_photo',now())",[id]);
 const r=await page.evaluate(async([b,l,ids])=>{const x=await fetch(`/api/sales/catalogue?entity=${b}&location=${l}&ids=${ids.join(',')}`);return x.json();},[branch,location,[target,prod.id]]);
 for(const it of r.items) console.log("P lookup",it.product.id===target?"design":"colourway",it.line.photo||"NO PHOTO");
 const q=encodeURIComponent((await db.query("select title c from products where id=$1",[target])).rows[0].c||prod.title);
 const page1=await page.evaluate(async([b,l,q])=>{const x=await fetch(`/api/sales/catalogue?entity=${b}&location=${l}&q=${q}`);return x.json();},[branch,location,q]);
 console.log("P query",decodeURIComponent(q),"target in page",page1.items.some(i=>i.product.id===target),"first",page1.items.slice(0,3).map(i=>i.line.code).join(","));console.log("P page",page1.items.length,"items;",page1.items.filter(i=>i.line.photo).length,"with photo");
 const photo=r.items.find(i=>i.line.photo)?.line.photo;
 if(photo){const st=await page.evaluate(async u=>{const x=await fetch(u,{redirect:"manual"});return [x.status,x.type];},photo);console.log("P photo route",JSON.stringify(st));}
 await page.goto(base+"/sales"); await page.getByRole("textbox",{name:"Search sales inventory"}).fill(decodeURIComponent(q)); await page.waitForTimeout(4000);
 const imgs=await page.locator("img[src*='legacy-photo']").count(); console.log("P cards rendering legacy photo",imgs);
 await page.screenshot({path:"/tmp/probe/photo.png"});
})()
