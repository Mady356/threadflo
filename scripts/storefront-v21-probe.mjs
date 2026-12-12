// Fresh, author-designed synthetic probes. Run once into a new directory.
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { chromium } from 'playwright'

const runtime = path.resolve('docs/intelligence/storefront-v2/evidence/runtime/final-106e8f7b.cjs')
const digest = text => createHash('sha256').update(text).digest('hex')
const moduleSha256 = digest(fs.readFileSync(runtime))
if (moduleSha256 !== '106e8f7bf7cdc4ff533290f333afeee00f0ef82c5e36d044e6cad8894e6f1755') throw Error('Wrong V2 runtime')
const { runGeneralInvestigation } = createRequire(import.meta.url)(runtime)
if (process.env.PROBE_CHROMIUM) {
  const launch = chromium.launch.bind(chromium)
  chromium.launch = ({channel, ...options}) => launch({...options, executablePath: process.env.PROBE_CHROMIUM})
}
const cases = [
  ['Reef cap', 'Black Reef cap $27.00 USD In stock Adjustable from 55 to 61 cm.',
    'Does the black Reef cap fit a 60 cm head and cost less than $30?'],
  ['Mica tote', 'Mica tote $19.00 USD In stock Every bag is free of animal leather. Cotton handles.',
    'I need animal leather. Does the Mica tote contain it?'],
  ['Fjord lunch jar', 'Fjord lunch jar $32.00 USD In stock Stainless steel. Capacity 600 ml.',
    'How many hours does the Fjord lunch jar keep soup hot?'],
  ['Elm apron', 'Elm apron $39.00 USD In stock Unused aprons may be returned within 21 days. Monogrammed aprons are final sale.',
    'I ordered a monogrammed Elm apron seven days ago. Can I return it unused?'],
  ['Loop mat', 'Loop mat $48.00 USD In stock Width 70 cm.\nCare guide for the same Loop mat lists width as 75 cm.',
    'Is the Loop mat exactly 70 cm wide?'],
  ['Nook tray', 'Small Nook tray $18.00 USD Sold out Width 25 cm.\nLarge Nook tray $26.00 USD In stock Width 35 cm.',
    'Which Nook tray can I buy today for under $20?']
]
const dir = process.argv[2]
fs.mkdirSync(dir)
const write = (name, data) => {
  const bytes = JSON.stringify(data,null,2)+'\n'
  fs.writeFileSync(path.join(dir,name),bytes,{flag:'wx'})
  return digest(bytes)
}
const fixtureSha = write('fixtures.json', cases)
const receipts = []
const server = createServer((req,res) => {
  const match = /^\/storefront-lab\/probe([1-6])\/$/.exec(req.url)
  if (!match) return res.writeHead(404).end()
  const [title, body] = cases[Number(match[1])-1]
  res.writeHead(200,{'content-type':'text/html; charset=utf-8'})
  res.end('<title>'+title+'</title><main><h1>'+title+'</h1><p>'+body.replaceAll('\n','</p><p>')+'</p><button>Add to bag</button></main>')
})
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
const origin = 'http://127.0.0.1:'+server.address().port
try {
  for (const [i,[name,,objectiveText]] of cases.entries()) {
    const taskId = 'P'+(i+1)
    const prefix = '/storefront-lab/probe'+(i+1)+'/'
    const raw = await runGeneralInvestigation({
      target:{id:taskId,name,origin,startUrl:origin+prefix,allowedPathPrefixes:[prefix],
        kind:'controlled_test',approval:{id:'synthetic-local',expiresAt:'2099-01-01T00:00:00.000Z'},robotsPolicy:'allowed'},
      mode:'directed',objectiveText,viewport:'desktop',approach:'deterministic',
      budget:{maxPages:8,maxInteractions:40,maxRuntimeMs:45000,maxModelCalls:0,maxModelTokens:0},internalEvidence:[]
    })
    if (!raw.knowledge.pages.length || raw.objective.text !== objectiveText) throw Error('Missing page or objective')
    const rawSha256 = write(taskId+'.raw.json',raw)
    receipts.push({taskId,moduleSha256,rawSha256,threw:false})
  }
  write('manifest.json',{fixtureSha,moduleSha256,receipts})
} finally { server.close() }
