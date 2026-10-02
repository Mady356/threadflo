import { Worker } from "node:worker_threads";
import { PDFDocument } from "pdf-lib";
/** Parse structure only in a bounded worker. Never render or execute PDF scripts. */
export async function inspectCapturePDF(bytes: Buffer): Promise<number> {
  if (bytes.length > 25 * 1024 * 1024) throw Error("PDF exceeds 25 MB.");
  // Keep the dependency traced, but resolve its filesystem path outside webpack.
  // A bundled require.resolve becomes a numeric module ID, unusable in a worker.
  if (typeof PDFDocument.load !== "function")
    throw Error("PDF parser unavailable.");
  return new Promise((resolve, reject) => {
    const worker = new Worker(
      `const {parentPort,workerData}=require('node:worker_threads');const {createRequire}=require('node:module');const {join}=require('node:path');const {PDFDocument}=createRequire(join(workerData.root,'package.json'))('pdf-lib');PDFDocument.load(workerData.bytes,{ignoreEncryption:false,updateMetadata:false,throwOnInvalidObject:true}).then(pdf=>parentPort.postMessage({pages:pdf.getPageCount()})).catch(()=>parentPort.postMessage({error:true}));`,
      {
        eval: true,
        workerData: { bytes, root: process.cwd() },
        resourceLimits: {
          maxOldGenerationSizeMb: 128,
          maxYoungGenerationSizeMb: 16,
        },
      },
    );
    let done = false;
    const finish = (pages?: number) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      void worker.terminate();
      if (!Number.isInteger(pages) || pages! < 1 || pages! > 30)
        reject(
          Error(
            "PDF retained. Use an unlocked, valid PDF of 1–30 pages; encrypted, malformed or overly complex PDFs cannot be analysed.",
          ),
        );
      else resolve(pages!);
    };
    const timer = setTimeout(() => finish(), 5000);
    worker.once("message", (m) => finish(m.pages));
    worker.once("error", () => finish());
    worker.once("exit", () => finish());
  });
}
