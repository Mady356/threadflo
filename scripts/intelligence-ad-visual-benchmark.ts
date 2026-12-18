import { readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { blindDataset, exactPixelBaseline, type BlindDataset } from "../lib/intelligence/creative/pilot-visual";

async function main() {
  const [manifest,output]=process.argv.slice(2);
  if (!manifest||!output) throw Error("Provide a private visual benchmark manifest and report path.");
  const path=await realpath(manifest),root=dirname(path);
  const dataset=JSON.parse(await readFile(path,"utf8")) as BlindDataset;
  const decoded=new Map<string,string>();
  for (const sample of dataset.cases) {
    for (const name of [sample.reference,sample.candidate]) {
      if (isAbsolute(name)) throw Error("Use paths inside the private benchmark directory.");
      const asset=await realpath(resolve(root,name));
      if (relative(root,asset).startsWith("..")) throw Error("Asset escaped its benchmark directory.");
      decoded.set(name,asset);
    }
  }
  const report=await blindDataset(dataset,name=>decoded.get(name)!,exactPixelBaseline);
  await writeFile(output,JSON.stringify(report,null,2)+"\n",{mode:0o600});
  console.log(`Evaluated ${report.assessed} ${report.dataset} cases with the deterministic baseline.`);
}
main().catch(error=>{console.error(error instanceof Error?error.message:"Visual benchmark failed.");process.exitCode=1;});
