import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { baselineRelationship, DEFAULT_RULE } from '../../lib/vision/jev-experiment/baseline';
import { digest, validateProtocol, type Protocol } from './contract';

async function main() {
  const [sourceRoot, output] = process.argv.slice(2);
  if (!sourceRoot || !output) throw Error('baseline.ts SOURCE_STUDY VERIFIER_OUTPUT');
  const protocol = JSON.parse(await readFile(path.join(output, 'protocol.json'), 'utf8')) as Protocol;
  validateProtocol(protocol);
  const bytes = await readFile(path.join(sourceRoot, 'results/ranked-results.json'));
  if (digest(bytes) !== protocol.sourceArtifacts.rankings) throw Error('DINO artifact changed');
  const rankings = JSON.parse(bytes.toString());
  const rows = protocol.tasks.filter(t => t.group === 'retrieval').map(task => {
    const entry = rankings.find((r: any) => r.query === task.query && r.method === 'fingerprint_whole')
      .top5.find((r: any) => r.id === task.candidate);
    if (entry.score !== task.dinoScore) throw Error('DINO score changed');
    const scores = entry.evidence.scores;
    const evidence = { whole: scores.whole_image_similarity.value, structure: scores.motif_structure_similarity.value,
      palette: scores.palette_similarity.value, comparable: scores.whole_image_similarity.comparable };
    return { taskId: task.id, query: task.query, candidate: task.candidate, evidence,
      relationship: baselineRelationship(evidence), provenance: 'existing_baseline_rule', liveJev: false };
  });
  await writeFile(path.join(output, 'baseline.json'), JSON.stringify({ rule: DEFAULT_RULE, rows }, null, 2));
  console.log('Replayed existing baseline rule on', rows.length, 'unchanged retrieved candidates.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
