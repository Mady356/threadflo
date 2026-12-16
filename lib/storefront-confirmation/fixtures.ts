/** Independent confirmation fixture transport. No investigator or V1 renderer dependency. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const fixtureRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../scripts/fixtures/storefront-v2-confirmation');
export const confirmationStores=[
 {slug:'morrow-proof',name:'Morrow Proof'},
 {slug:'marsh-hive',name:'Marsh Hive'},
 {slug:'silver-grains',name:'Silver Grains'},
];
export function confirmationResponse(pathname:string):{status:number;html:string}{
 const pages=JSON.parse(readFileSync(path.join(fixtureRoot,'pages.json'),'utf8')) as {path:string;file:string}[];
 const page=pages.find(p=>p.path===pathname);
 if(!page)return {status:404,html:'<!doctype html><html lang="en"><head><title>Not found</title></head><body><h1>Page not found</h1></body></html>'};
 return {status:200,html:readFileSync(path.join(fixtureRoot,page.file),'utf8')};
}
