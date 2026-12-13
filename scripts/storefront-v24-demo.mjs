// Build the offline walkthrough exclusively from the approved V1 fixture and renderer.
import fs from 'node:fs'
import {preview,scenarios} from './storefront-v24-preview.mjs'
import {renderStorefront} from '../lib/intelligence/storefront/render.ts'
const pair=preview(scenarios().find(x=>x.id==='fit-measured'))
const escape=s=>s.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const frame=(label,doc)=>'<iframe title="'+label+'" sandbox="allow-scripts" srcdoc="'+escape(renderStorefront(doc))+'"></iframe>'
const html=`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Threadflo • Fit investigation</title>
<style>
*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui;color:#1a302a;background:#f5f5ee}
header,main{max-width:1210px;padding:20px 4vw;margin:auto}header{padding-bottom:0}
small{letter-spacing:2px;font-size:11px;font-weight:700;color:#49645e}h1{font:normal clamp(26px,4vw,42px)/1.12 Georgia;margin:10px 0}
p{max-width:760px;margin:10px 0;color:#42554e}nav{display:flex;gap:6px;margin-bottom:14px}
button{border:1px solid #c3ccc4;background:transparent;color:inherit;padding:9px 18px;border-radius:24px;font:inherit;cursor:pointer}
button[aria-pressed=true]{background:#183c32;color:white}iframe{display:block;width:100%;height:75vh;min-height:600px;border:1px solid #c3ccc4;border-radius:12px;background:white}
[hidden]{display:none}details{margin:16px 0;overflow-wrap:anywhere}summary{cursor:pointer}code{font-size:13px}
</style>
<header><small>THREADFLO &nbsp; / &nbsp; STOREFRONT LAB</small>
<h1>Will this cap fit a 60 cm head?</h1>
<p>Compare the original page with a proposed fit section for Slate. Switch to Clay to see how the page handles a colourway without a verified measurement.</p>
</header>
<main><nav aria-label="Storefront version"><button aria-pressed="false">Original</button><button aria-pressed="true">Proposed</button></nav>
<section hidden>${frame('Original store',pair.original)}</section>
<section>${frame('Proposed store',pair.proposed)}</section>
<details><summary>Review the measurement source</summary>
<p>The fictional merchant confirmed a 56–62 cm range for Slate. The two pages use separate test carts. No orders or payments are possible.</p>
<code>${escape(pair.fit.refs[0].reference)}</code></details></main>
<script>
const buttons=[...document.querySelectorAll('button')]
const views=[...document.querySelectorAll('section')]
buttons.forEach((b,index)=>b.onclick=()=>buttons.forEach((item,i)=>{
 item.setAttribute('aria-pressed',String(index===i))
 views[i].hidden=index!==i
}))
</script></html>\n`
fs.writeFileSync(process.argv[2],html,{flag:'wx'})
