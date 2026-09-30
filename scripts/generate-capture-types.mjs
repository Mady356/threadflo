import {readFile} from 'node:fs/promises';
import {compile} from 'json-schema-to-typescript';
// Output an apply_patch-compatible patch; --check detects contract/type drift.
const contracts=[['capture-asset','CaptureAsset'],['clothing-profile','ClothingProfile'],['visual-proposal','VisualProposal']];
const check=process.argv.includes('--check');
if(!check)console.log('*** Begin Patch');
for(const [file,name] of contracts){
 const schema=JSON.parse(await readFile(`lib/smart-capture/contracts/${file}.schema.json`,'utf8'));
 const content=(await compile({...schema,title:name},name,{bannerComment:'/* Generated from canonical Smart Capture v1 JSON Schema. Do not edit. */',unreachableDefinitions:true,unknownAny:true})).trimEnd()+'\n';
 const target=`lib/smart-capture/generated/${file}.ts`;
 const existing=await readFile(target,'utf8').catch(()=>null);
 if(existing===content)continue;
 if(check){console.error(`Generated type drift: ${target}`);process.exitCode=1;continue;}
 console.log(`*** ${existing===null?'Add':'Update'} File: ${target}`);
 if(existing!==null){console.log('@@');console.log(existing.trimEnd().split('\n').map(line=>'-'+line).join('\n'));}
 console.log(content.trimEnd().split('\n').map(line=>'+'+line).join('\n'));
}
if(!check)console.log('*** End Patch');
