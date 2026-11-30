import { Worker } from "node:worker_threads";

export type PdfTextPage = { page: number; text: string; meaningful: number; bad: number; images: number; native: boolean };
export type PdfText = { mode: "text" | "visual"; reason: "all_pages_native" | "no_text_layer" | "mixed_pages" | "inadequate_text"; pages: PdfTextPage[] };

// A page is read from its text layer only when the layer is plainly the document: enough letters/digits, almost no
// undecodable glyphs, and not an image page with a thin typed header (a scanned table with a printed letterhead).
const MIN_MEANINGFUL = 40, MAX_BAD_RATIO = 0.02, IMAGE_PAGE_MIN_MEANINGFUL = 300;

export function classifyPage(page: number, text: string, images: number): PdfTextPage {
  const meaningful = (text.match(/[\p{L}\p{N}]/gu) || []).length;
  const bad = (text.match(/[�-\u0000-\u0008\u000E-\u001F]|\(cid:\d+\)/g) || []).length;
  const native = meaningful >= MIN_MEANINGFUL && bad / Math.max(1, meaningful + bad) < MAX_BAD_RATIO && /\d/.test(text)
    && !(images > 0 && meaningful < IMAGE_PAGE_MIN_MEANINGFUL);
  return { page, text, meaningful, bad, images, native };
}

export function decide(pages: PdfTextPage[]): PdfText {
  const native = pages.filter(p => p.native).length;
  if (pages.length && native === pages.length) return { mode: "text", reason: "all_pages_native", pages };
  const reason = pages.every(p => p.meaningful === 0) ? "no_text_layer" : native > 0 ? "mixed_pages" : "inadequate_text";
  return { mode: "visual", reason, pages };
}

/** One marked, layout-preserved text document for the existing structured invoice extraction. */
export function invoiceText(result: PdfText) {
  return result.pages.map(p => `=== Page ${p.page} of ${result.pages.length} ===\n${p.text}`).join("\n\n");
}

// Runs in the worker. Rows by baseline, columns kept apart by spaces proportional to the printed gap.
const WORKER = `
const {parentPort,workerData}=require('node:worker_threads');const {createRequire}=require('node:module');const {join}=require('node:path');const {pathToFileURL}=require('node:url');
(async()=>{try{
 const req=createRequire(join(workerData.root,'package.json'));
 const pdfjs=await import(pathToFileURL(req.resolve('pdfjs-dist/legacy/build/pdf.mjs')).href);
 const doc=await pdfjs.getDocument({data:workerData.bytes,isEvalSupported:false,disableFontFace:true,useSystemFonts:false,enableXfa:false,stopAtErrors:false,verbosity:0}).promise;
 const pages=[];
 for(let n=1;n<=doc.numPages;n++){
  const page=await doc.getPage(n);const content=await page.getTextContent();
  const ops=await page.getOperatorList();let images=0;for(const fn of ops.fnArray)if(fn===pdfjs.OPS.paintImageXObject||fn===pdfjs.OPS.paintInlineImageXObject||fn===pdfjs.OPS.paintImageMaskXObject)images++;
  const items=content.items.filter(i=>typeof i.str==='string'&&i.str.trim().length).map(i=>({s:i.str,x:i.transform[4],y:i.transform[5],w:i.width,h:Math.abs(i.transform[3])||10}));
  items.sort((a,b)=>b.y-a.y||a.x-b.x);const rows=[];
  for(const it of items){const row=rows.find(r=>Math.abs(r.y-it.y)<=Math.max(2,it.h*0.4));if(row)row.items.push(it);else rows.push({y:it.y,items:[it]});}
  rows.sort((a,b)=>b.y-a.y);
  const text=rows.map(r=>{r.items.sort((a,b)=>a.x-b.x);let line='',end=null;for(const it of r.items){const cw=it.s.length?Math.max(1,it.w/it.s.length):it.h/2;if(end!==null){const gap=it.x-end;if(gap>cw*0.3)line+=' '.repeat(Math.min(12,Math.max(1,Math.round(gap/cw))));}line+=it.s;end=it.x+it.w;}return line.trimEnd();}).join('\\n');
  pages.push({page:n,text,images});page.cleanup();
 }
 await doc.destroy();parentPort.postMessage({pages});
}catch(e){parentPort.postMessage({error:String(e&&e.name||'error')});}})();`;

/** Never throws for a bad text layer: the caller falls back to the existing visual path. */
export async function readPdfText(bytes: Buffer, timeoutMs = 15000): Promise<PdfText | null> {
  return new Promise(resolve => {
    const worker = new Worker(WORKER, {
      eval: true, workerData: { bytes: new Uint8Array(bytes), root: process.cwd() },
      resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32 },
    });
    let done = false;
    const finish = (value: PdfText | null) => { if (done) return; done = true; clearTimeout(timer); void worker.terminate(); resolve(value); };
    const timer = setTimeout(() => finish(null), timeoutMs);
    worker.once("message", (m: { pages?: { page: number; text: string; images: number }[] }) =>
      finish(Array.isArray(m.pages) ? decide(m.pages.map(p => classifyPage(p.page, p.text, p.images))) : null));
    worker.once("error", () => finish(null));
    worker.once("exit", () => finish(null));
  });
}
