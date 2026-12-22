// Module hooks for steward-run.mjs only. The checks in lib/living-map/agents/ are
// TypeScript with extension-less relative imports and one JSON import. A Mac has
// Node but not the repository's node_modules, so these two hooks do what is
// needed and nothing more (plain functions, so they work with either hook API): resolve "./x" to "./x.ts" or "./x/index.ts", strip the
// types with Node's own stripper, and read a .json file as a module.
import {readFileSync,statSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
const isFile=path=>{try{return statSync(path).isFile()}catch{return false}};
export function resolve(specifier,context,next){
 if(/^\.{1,2}\//.test(specifier)&&context.parentURL?.startsWith('file:')){
  const base=fileURLToPath(new URL(specifier,context.parentURL));
  const hit=[base,base+'.ts',base+'/index.ts'].find(isFile);
  if(hit)return {url:pathToFileURL(hit).href,shortCircuit:true};
 }
 return next(specifier,context);
}
export function load(url,context,next){
 if(url.startsWith('file:')&&url.endsWith('.ts'))return {format:'module',shortCircuit:true,source:stripTypeScriptTypes(readFileSync(fileURLToPath(url),'utf8'))};
 if(url.startsWith('file:')&&url.endsWith('.json'))return {format:'module',shortCircuit:true,source:'export default '+readFileSync(fileURLToPath(url),'utf8')};
 return next(url,context);
}
