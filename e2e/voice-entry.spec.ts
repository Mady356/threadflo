import {test,expect,type Page} from '@playwright/test';

// Voice entry (docs/voice-entry.md). Needs the local server started with THREADFLO_VOICE=on. Speech and the model are faked.
test.skip(process.env.THREADFLO_LOCAL_E2E!=='1','Isolated local server only; cloud responses are mocked.');
test.setTimeout(90000);
const WORDS='Sharma Textiles se bees cotton kurta saade char sau ke aur das dupatta';
const entity='11111111-1111-4111-8111-111111111111';
type Voice=(sent:{form:string;words:string;draft:string})=>{status?:number;json:unknown};
async function setup(page:Page,baseURL:string,voice:Voice){
 expect(new URL(baseURL).hostname).toMatch(/^(localhost|127\.0\.0\.1)$/);
 await page.context().addCookies([{name:'satvaseekr_dev_auth',value:'1',url:baseURL}]);
 await page.addInitScript(words=>{
  localStorage.setItem('satvaseekr-dev-auth-user',JSON.stringify({id:'dev-voice@example.test',email:'voice@example.test',name:'Voice tester',businessId:'dev-business',businessName:'Development Store',role:'owner',source:'development'}));
  localStorage.setItem('threadflo:purchase-source','server');
  // A recogniser that "hears" the test sentence in two parts, the way a phone does.
  class Fake{lang='';continuous=false;interimResults=false;onresult:any=null;onerror:any=null;onend:any=null;
   start(){const [a,b]=[words.slice(0,30),words.slice(30)];setTimeout(()=>this.onresult?.({resultIndex:0,results:[{isFinal:false,0:{transcript:a}}]}),150);setTimeout(()=>this.onresult?.({resultIndex:0,results:[{isFinal:true,0:{transcript:a+b}}]}),400);}
   stop(){this.onend?.();}abort(){this.onend?.();}}
  (window as any).SpeechRecognition=Fake;(window as any).webkitSpeechRecognition=Fake;
 },WORDS);
 const sent:{form:string;words:string;draft:string}[]=[];
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.hostname!==new URL(baseURL).hostname)return route.abort();
  if(!url.pathname.startsWith('/api/'))return route.continue();
  const path=url.pathname;
  if(path==='/api/voice/draft'){sent.push(req.postDataJSON());return route.fulfill(voice(sent[sent.length-1]));}
  if(path==='/api/workspace/bootstrap')return route.fulfill({json:{business:{id:'dev-business',name:'Test business'},user:{id:'dev-voice@example.test',role:'owner'},activeEntityId:entity,entities:[{id:entity,name:'Test branch'}],locations:[{id:'local-location',name:'Test stockroom',company_entity_id:entity}]}});
  if(path==='/api/purchase-invoices/source')return route.fulfill({json:{suppliers:[],codes:[]}});
  if(path==='/api/purchase-invoices/worklist')return route.fulfill({json:{drafts:[],receipts:[],discarded:[],cleanup:[]}});
  if(path==='/api/purchase-invoices/lifecycle')return route.fulfill({json:{document:null}});
  if(path==='/api/purchase-invoices/match')return route.fulfill({json:{matches:[],supplier:null}});
  if(path==='/api/visual-decomposition/draft')return route.fulfill({json:req.method()==='PUT'?{stored:'cloud'}:{doc:null}});
  if(path==='/api/visual-decomposition/session'||path==='/api/visual-decomposition/catalog')return route.fulfill({json:{masters:[]}});
  return route.fulfill({status:503,json:{error:'Isolated test: service unavailable'}});
 });
 return sent;
}
const heardPurchase:Voice=sent=>({json:{form:'pe',summary:'Sharma Textiles · 2 items',heard:{party_name:'Sharma Textiles',reference:null,date:null,not_understood:null,items:[]},
 reading:{voice:true,status:'extracted',document_reference:`voice:${sent.draft}`,confidence:.6,voice_words:sent.words,supplier_name:'Sharma Textiles',invoice_number:'',invoice_date:'',
  line_items:[{raw_description:'Cotton kurta',supplier_code:'',quantity:20,unit:'pcs',rate:450,voice_unclear:false},{raw_description:'Dupatta',supplier_code:'',quantity:10,unit:'pcs',rate:null,voice_unclear:false}]}}});
test('speak a purchase: the mic opens the speaking screen and a draft to check appears',async({page,baseURL})=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 const all=await setup(page,baseURL!,heardPurchase);
 await page.setViewportSize({width:390,height:844});
 await page.goto('/purchase');
 await expect(page.getByRole('button',{name:'Speak a purchase',exact:true})).toBeVisible();
 if(process.env.VOICE_QA_SCREENSHOTS)await page.screenshot({path:`${process.env.VOICE_QA_SCREENSHOTS}/voice-home.png`,animations:'disabled'});
 await page.getByRole('button',{name:'Speak a purchase',exact:true}).click();
 const screen=page.getByRole('dialog',{name:'Speak a purchase'});
 await expect(screen.getByLabel('What you said')).toHaveValue(WORDS);
 if(process.env.VOICE_QA_SCREENSHOTS)await page.screenshot({path:`${process.env.VOICE_QA_SCREENSHOTS}/voice-speaking.png`,animations:'disabled'});
 await screen.getByRole('button',{name:'Create draft',exact:true}).click();
 await expect(page).toHaveURL(/\/purchase\/purchase-entry\?source=manual&draft=/,{timeout:60000});
 const sent=all[0];expect(all).toHaveLength(1);expect(sent.form).toBe('pe');expect(sent.words).toBe(WORDS);expect(page.url()).toContain(sent.draft);
 await expect.poll(()=>page.evaluate(()=>{const key=Object.keys(localStorage).find(k=>k.startsWith('threadflo:draft:v1:')&&k.includes(':pe:'));const doc=key?JSON.parse(localStorage.getItem(key)!).doc:null;return doc?.lines?.length||0;})).toBe(2);
 const doc=await page.evaluate(()=>{const key=Object.keys(localStorage).find(k=>k.startsWith('threadflo:draft:v1:')&&k.includes(':pe:'))!;return JSON.parse(localStorage.getItem(key)!).doc;});
 expect(doc.h.supplier_name).toBe('Sharma Textiles');expect(doc.h.purchase_voice_entry).toBe(true);expect(doc.h.voice_words).toBe(WORDS);expect(doc.h.purchase_manual_entry).toBe(true);
 expect(doc.lines.map((l:any)=>[l.name,l.qty,l.rate,Boolean(l.ocrUnresolved)])).toEqual([['Cotton kurta',20,450,false],['Dupatta',10,0,true]]);
 expect(await page.evaluate(()=>Object.keys(sessionStorage).some(k=>k.startsWith('threadflo:voice:'))),'the hand-off is used once').toBe(false);
 await expect(page.getByText('Sharma Textiles',{exact:true})).toBeVisible();await expect(page.getByText(/· spoken/)).toBeVisible();
 await page.getByText('What you said',{exact:true}).click();await expect(page.getByText(WORDS,{exact:true})).toBeVisible();
 if(process.env.VOICE_QA_SCREENSHOTS)await page.screenshot({path:`${process.env.VOICE_QA_SCREENSHOTS}/voice-draft.png`,animations:'disabled'});
 expect(errors).toEqual([]);
});
test('search instead puts the words in the search bar and makes no draft',async({page,baseURL})=>{
 const all=await setup(page,baseURL!,()=>({status:500,json:{}}));
 await page.goto('/purchase');
 await page.getByRole('button',{name:'Speak a purchase',exact:true}).click();
 await expect(page.getByLabel('What you said')).toHaveValue(WORDS);
 await page.getByRole('button',{name:'Search instead',exact:true}).click();
 await expect(page.getByRole('dialog',{name:'Speak a purchase'})).toHaveCount(0);
 await expect(page.getByPlaceholder('Search supplier or invoice')).toHaveValue(WORDS);
 expect(all).toHaveLength(0);
});
test('a failed draft keeps the words on screen',async({page,baseURL})=>{
 await setup(page,baseURL!,()=>({status:503,json:{error:'Voice entry is not set up yet. Enter this by hand.'}}));
 await page.goto('/purchase');
 await page.getByRole('button',{name:'Speak a purchase',exact:true}).click();
 await expect(page.getByLabel('What you said')).toHaveValue(WORDS);
 await page.getByRole('button',{name:'Create draft',exact:true}).click();
 await expect(page.getByRole('alert').filter({hasText:'not set up yet'})).toBeVisible();
 await expect(page.getByLabel('What you said')).toHaveValue(WORDS);
 await expect(page).toHaveURL(/\/purchase$/);
});
