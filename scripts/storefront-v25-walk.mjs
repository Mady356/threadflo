import {chromium} from 'playwright'
import {pathToFileURL} from 'node:url'
import fs from 'node:fs'
import assert from 'node:assert/strict'

const b=await chromium.launch(process.env.PROBE_CHROMIUM?{executablePath:process.env.PROBE_CHROMIUM}:{channel:'chrome'})
try{
  for(const width of [1440,390]){
    const p=await b.newPage({viewport:{width,height:915}})
    p.setDefaultTimeout(5000)
    const errors=[]
    p.on('pageerror',e=>errors.push(e.message))
    await p.route(/^https?:/,r=>{errors.push(r.request().url());return r.abort()})
    const download=async selector=>{
      const [d]=await Promise.all([p.waitForEvent('download'),p.click(selector)])
      return fs.readFileSync(await d.path(),'utf8')
    }
    await p.goto(pathToFileURL('docs/intelligence/storefront-v25/review.html').href)
    const f=p.frameLocator('iframe')
    const fit=f.locator('[data-fit-information]')
    const cart=f.locator('[data-cart-line]')
    const add=f.locator('[data-add-cart]')
    const checkCart=async()=>{
      await add.click()
      assert.match(await cart.innerText(),/Slate/)
      assert.equal(await cart.getAttribute('data-price-minor'),'180000')
    }
    assert.equal(await p.locator('.item').count(),4)
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width)
    await fit.waitFor()
    assert.equal(await fit.getAttribute('data-min-cm'),'56')
    assert.equal(await fit.getAttribute('data-max-cm'),'62')
    if(width>530){
      await p.click('#phone')
      assert.ok((await p.locator('iframe').boundingBox()).width<=420)
      await p.click('#wide')
    }
    const change=async selector=>{
      const loaded=p.waitForEvent('framenavigated',frame=>frame.url()==='about:srcdoc')
      await p.click(selector)
      await loaded
    }
    await change('#before')
    await add.waitFor()
    assert.equal(await fit.count(),0)
    await change('#after')
    await fit.waitFor()
    const select=f.locator('[data-variant-select]')
    await select.selectOption({label:'Clay'})
    assert.equal(await fit.count(),0)
    assert.ok(await add.isDisabled())
    await select.selectOption({label:'Slate'})
    await checkCart()
    await p.click('#toggle')
    await p.click('#toggle')
    assert.equal(await p.locator('.saved').count(),0)
    await p.click('#toggle')
    await p.click('[data-id="1"]')
    const control=f.locator('[data-closure-filter]')
    await control.waitFor()
    await change('#before')
    const cards=f.locator('[data-product-card]')
    await cards.first().waitFor()
    assert.equal(await cards.count(),5)
    assert.equal(await control.count(),0)
    await change('#after')
    await f.locator('[data-available-only]').check()
    await control.selectOption('adjustable')
    assert.equal(await cards.count(),1)
    assert.match(await cards.innerText(),/Slate/)
    await f.locator('[data-open-product]').click()
    await checkCart()
    await p.click('#toggle')
    await p.click('#review')
    assert.match(await p.innerText('#contents .result'),/2 of 4/)
    const report=await download('#export')
    for(const term of ['Slate','Everyday caps','Ink','Sand','No publication'])assert.ok(report.includes(term))
    await p.click('#reset')
    await p.keyboard.press('Escape')
    assert.equal(await p.locator('.saved').count(),0)
    for(const i of [2,3]){
      await p.click('[data-id="'+i+'"]')
      assert.equal(await p.locator('#toggle,iframe').count(),0)
      assert.ok((await download('#download')).includes(i===2?'Ink':'Sand'))
    }
    assert.deepEqual(errors,[])
    console.log(width+'px passed fit, discovery, cart, comparison, draft, reset and downloads with zero external requests')
    await p.close()
  }
}finally{await b.close()}
