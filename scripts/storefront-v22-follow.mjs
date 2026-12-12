// Supplement only the original V2 fixture records, using links already observed by V2.
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { tasks,hash } from './storefront-v22-plan.mjs'
import { investigate } from './storefront-v22-tools.mjs'

const root='scripts/fixtures/storefront-v2-final-holdout/public'
export function destination(task) {
  if(!/^F\d\d$/.test(task.id))return null
  const {reason}=investigate(task)
  if(!['identify_product','missing_policy'].includes(reason))return null
  const bytes=fs.readFileSync('docs/intelligence/storefront-v2/evidence/final-holdout-captures/final-candidate-typed-v2/'+task.id+'.raw.json')
  if(hash(bytes)!==task.sha)throw Error('Changed source')
  const {target,knowledge}=JSON.parse(bytes)
  const paths=new Set()
  for(const link of knowledge.pages.flatMap(p=>p.links)){
    const u=new URL(link.url)
    if(u.origin!==target.origin || u.search || u.hash ||
      !/^\/storefront-lab\/[a-z0-9-]+\/(products|pages)\/[a-z0-9-]+$/.test(u.pathname) ||
      !target.allowedPathPrefixes.some(p=>u.pathname.startsWith(p)))continue
    const relevant=reason==='missing_policy' ? /\/pages\/returns$/.test(u.pathname)
      : u.pathname.includes('/products/') && link.text.trim() && task.question.toLowerCase().includes(link.text.toLowerCase())
    if(relevant)paths.add(u.pathname)
  }
  return paths.size===1?[...paths][0]:null
}
export function fixture(task) {
  const url=destination(task)
  if(!url)return null
  const html=fs.readFileSync(root+url+'.html','utf8')
  return {url,html,source:hash(html)}
}
async function run(){
  const { chromium }=await import('playwright')
  const browser=await chromium.launch(process.env.PROBE_CHROMIUM?{executablePath:process.env.PROBE_CHROMIUM}:{channel:'chrome'})
  const pages={}
  try {
    for(const t of tasks()){
      const page=fixture(t)
      if(!page)continue
      const ctx=await browser.newContext({javaScriptEnabled:false,serviceWorkers:'block'})
      try{
        await ctx.route('**/*',route=>route.abort())
        const tab=await ctx.newPage()
        await tab.setContent(page.html)
        const title=await tab.locator('main h1').innerText()
        const text=await tab.locator('main').innerText()
        pages[t.id]={url:page.url,source:page.source,title,text}
      }finally{await ctx.close()}
    }
  }finally{await browser.close()}
  fs.writeFileSync(process.argv[2],JSON.stringify(pages,null,2)+'\n',{flag:'wx'})
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)await run()
