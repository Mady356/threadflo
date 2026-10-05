import {readFileSync} from 'node:fs';
import {validatePublicImport} from '../lib/intelligence/improvement/public-data';
import {buildDataset,type Label} from '../lib/intelligence/improvement/dataset';
import {freezeTrainingDataset,freezeArtifact} from '../lib/intelligence/improvement/registry';
async function main(){
 const [file,version,purpose]=process.argv.slice(2);if(!file||!version||!['production','research'].includes(purpose))throw Error('Usage: import-training-dataset.ts MANIFEST.json VERSION production|research');
 const rows=validatePublicImport(JSON.parse(readFileSync(file,'utf8')) as Label[]);
 const d=buildDataset(rows,version,purpose as 'production'|'research');
 await freezeArtifact('.data/model-improvement','public-import-audits',version,rows.map(r=>({id:r.id,source:r.publicSource})));
 await freezeTrainingDataset('.data/model-improvement',d);
 console.log(JSON.stringify({counts:d.counts,excluded:d.excluded}));
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
