// Verify published results without loading native bindings or making model calls.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { captures } from './storefront-v21.mjs'
import { audit } from './storefront-v21-audit.mjs'

for (const name of ['probes','development']) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'storefront-replay-'))
  try {
    const bundle = JSON.parse(fs.readFileSync('docs/intelligence/storefront-v21/'+name+'.json'))
    const write = (file, obj) => {
      if (!/^[a-zA-Z0-9_-]+(\.raw)?\.json$/.test(file)) throw Error('Invalid artifact name')
      fs.writeFileSync(path.join(dir,file),JSON.stringify(obj,null,2)+'\n',{flag:'wx'})
    }
    if (name === 'probes') {
      for (const [file, obj] of Object.entries(bundle.captures)) write(file,obj)
      delete bundle.captures
    }
    write('run.json',bundle.run)
    for (const r of bundle.rows) write(r.id+'.json',r)
    const tasks = captures(name === 'probes' ? dir : undefined)
    assert.equal(tasks.length,name === 'probes' ? 6 : 24)
    assert.deepEqual(audit(tasks,dir),bundle)
    console.log(name,bundle.summary)
  } finally {
    fs.rmSync(dir,{recursive:true,force:true})
  }
}
