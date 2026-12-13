import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { demoInput,scan,prepare } from './storefront-v25-scan.mjs'
import { renderStorefront } from '../lib/intelligence/storefront/render.ts'

export function build(){
  const {bundle,scope,at,signals}=demoInput()
  const initial=scan(bundle,scope,at,signals)
  const drafts=initial.findings.filter(f=>f.state==='preview')
  if(drafts.length!==2)throw Error('Update the demo combinations for the current fixture')
  const combos={}
  for(let mask=0;mask<4;mask++){
    const selected=drafts.filter((f,i)=>mask&(1<<i))
    const doc=selected.length?prepare(bundle,scope,at,signals,selected):bundle.original
    const after=scan({...bundle,original:doc},scope,at,signals)
    combos[mask]={remaining:after.findings.map(f=>f.id),version:doc.version}
  }
  const findings=initial.findings.map(f=>{
    const {target,operations,...rest}=f
    const item={...rest,target,bit: f.state==='preview'?1<<drafts.indexOf(f):0}
    const view=d=>renderStorefront({...d,landingPageId:target.pageId})
    if(item.bit){
      item.before=view(bundle.original)
      item.after=view(prepare(bundle,scope,at,signals,[f]))
    }
    return item
  })
  const json=JSON.stringify({summary:initial.summary,at,findings,combos})
    .replaceAll('<','\\u003c').replaceAll('>','\\u003e').replaceAll('&','\\u0026')
  return fs.readFileSync(new URL('./storefront-v25-template.html',import.meta.url),'utf8').replace('/*DATA*/null',()=>json)
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  fs.writeFileSync(process.argv[2],build(),{flag:'wx'})
