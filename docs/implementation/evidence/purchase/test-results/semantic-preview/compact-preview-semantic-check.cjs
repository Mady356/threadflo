const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {execFileSync}=require('node:child_process');
const esbuild=require('esbuild');
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const root=process.cwd();
async function component(source){
 const built=await esbuild.build({stdin:{contents:source,resolveDir:root+'/components/threadflo',sourcefile:'PurchaseInvoiceDocument.tsx',loader:'tsx'},bundle:true,platform:'node',format:'cjs',packages:'external',write:false,alias:{'@':root},loader:{'.css':'empty'},jsx:'automatic',logLevel:'silent'});
 const loaded={exports:{}};
 new Function('require','module','exports',built.outputFiles[0].text)(require,loaded,loaded.exports);
 return loaded.exports.PurchaseInvoiceDocument;
}
(async()=>{
 const current=await component(readFileSync('components/threadflo/PurchaseInvoiceDocument.tsx','utf8'));
 const baseline=await component(execFileSync('git',['show','a5fd7d52de15c5fcafe9874f5bdaad5b3b84c307:components/threadflo/PurchaseInvoiceDocument.tsx'],{encoding:'utf8'}));
 const doc={id:'actual-draft',form:'pe',h:{party:'supplier',bill_no:'REAL-123',supplier_name:'Actual supplier',date:'2026-11-02',entry_date:'2026-11-03',tax_treatment:'cgst_sgst',transporter:'Actual carrier',lr_no:'LR-ACTUAL',lr_date:'2026-11-04',vehicle:'REAL-VEHICLE',eway:'REAL-EWAY',parcels:'7',weight:'15.5',tcs:1,tds:1},lines:[{id:'line1',name:'Real item',supplierCode:'ACTUAL-CODE',qty:3,unit:'pcs',rate:123.45,gst:5,hsn:'6205'},{id:'line2',name:'Real fabric',supplierCode:'ACTUAL-CODE-2',qty:1.25,unit:'m',rate:70,gst:5,hsn:'6206'}],conf:{},history:[]};
 const render=(Component,props)=>renderToStaticMarkup(React.createElement(Component,{doc,...props}));
 assert.equal(render(current,{}),render(baseline,{}),'Regular invoice output unchanged');
 assert.equal(render(current,{preview:true}),render(baseline,{preview:true}),'Existing print preview output unchanged');
 const html=render(current,{preview:true,compactPreview:true,singlePagePreview:true});
 for(const value of ['BILL TO / BUYING BUSINESS','REAL-123','Actual carrier','LR-ACTUAL','04 Nov 2026','REAL-VEHICLE','REAL-EWAY','Packages: 7','Weight: 15.5 kg','02 Nov 2026','03 Nov 2026','₹123.45','3 pcs / 1.25 m','No product photographs attached','Threadflo-generated purchase entry summary.','No supplier invoice attached.','Page 1 of 1.','TCS','TDS'])assert(html.includes(value),value);
 assert(!html.includes('Added product photographs'));
 assert(!html.includes('Intra-state supply'));
 assert(!html.includes('Sample data'));
 assert(!html.includes('>Draft<'));
 const long=render(current,{preview:true,compactPreview:true,singlePagePreview:false});
 assert(long.includes('Full document preview.')&&!long.includes('Page 1 of 1.'),'Long continuous HTML does not invent pagination');
 assert.equal(doc.lines[0].qty,3);
 console.log('PASS compact preview retains actual monetary/date/transport/unit values, truthful absence and measured-page text; regular invoice and existing print markup byte-identical to HEAD.');
})().catch(error=>{console.error(error);process.exitCode=1});
