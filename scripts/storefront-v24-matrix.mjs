import assert from 'node:assert/strict'
import {review,validate} from './storefront-v24-claims.mjs'
export const at='2026-12-12T10:00:00Z'
export const scope={businessId:'synthetic',entityId:'online',storeId:'shop',productId:'sample',variantId:'selected',termsId:'standard'}
export function fact(field,value,id=field){
  const kind={headRange:'merchant_measurement',stock:'inventory',selling:'inventory',mandatoryShipping:'delivery',returnable:'reviewed_policy'}[field]
  return {...scope,sourceId:id,revision:'r1',reference:'synthetic://'+id,kind,field,value,
    currency:['selling','mandatoryShipping'].includes(field)?'INR':undefined,verified:true,
    recordedAt:'2026-12-11T10:00:00Z',retrievedAt:at,validUntil:'2026-12-14T10:00:00Z'}
}
export const orders=[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]]
// Twelve explicit boundary conditions, ten values each. Expected states are
// declared here independently of the reader. No natural-language scores.
export function matrix(){
  const totals={scenarios:0,orders:0,verified:0,tamperingRejected:0}
  for(let i=0;i<10;i++){
    const price=194900+i*175,fee=8000+i*50,size=55+i
    const budget=(limit,operator='lt')=>({budget:{currency:'INR',paise:limit,includeShipping:true,operator}})
    const selling=fact('selling',price),shipping=fact('mandatoryShipping',fee)
    const range=fact('headRange',[size,size+3])
    const missing={...range,variantId:'unrelated'}
    const entries=[
      [budget(price+fee),[selling,shipping,missing],'no'],
      [budget(price+fee,'lte'),[selling,shipping,missing],'yes'],
      [budget(price+fee+1),[selling,{...shipping,termsId:'other'},range],'unknown'],
      [budget(price+fee+1),[selling,shipping,fact('selling',price-1,'different')],'conflict'],
      [{headCm:size},[range,shipping,missing],'yes'],
      [{headCm:size+3.1},[range,selling,missing],'no'],
      [{headCm:size+2},[range,fact('headRange',[size,size+1],'second'),shipping],'conflict'],
      [{headCm:size},[{...range,validUntil:at},missing,shipping],'unknown'],
      [{inStock:true},[fact('stock',0),{...fact('stock',7),businessId:'elsewhere'},range],'no'],
      [{returnable:true},[fact('returnable',false),{...fact('returnable',true),termsId:'other'},range],'no'],
      [{returnable:true},[{...fact('returnable',true),verified:false},selling,shipping],'unknown'],
      [{headCm:size,inStock:true,returnable:true},[range,fact('stock',1),fact('returnable',true)],'yes']
    ]
    for(const [request,rows,want] of entries){
      totals.scenarios++
      const base=review(scope,rows,request,at)
      assert.equal(base.verdict,want)
      for(const order of orders){
        const shuffled=order.map(n=>rows[n])
        totals.orders++
        assert.ok(validate(base,scope,shuffled,request,at))
        totals.verified++
        const altered=structuredClone(base)
        const ref=altered.claims.flatMap(c=>c.refs)[0]
        if(ref)ref.quote+=' changed'
        else altered.claims[0].state='yes'
        assert.equal(validate(altered,scope,shuffled,request,at),false)
        totals.tamperingRejected++
      }
    }
  }
  return totals
}
