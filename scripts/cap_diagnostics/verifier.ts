import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { baselineRelationship, DEFAULT_RULE } from '../../lib/vision/jev-experiment/baseline';
import { hybridMatch } from '../../lib/vision/jev-experiment/hybrid';

async function main() {
  const root = process.argv[2];
  if (!root) throw Error('Supply an offline study root');
  const rankings = JSON.parse(await readFile(path.join(root, 'results/ranked-results.json'), 'utf8'));
  const result = rankings.filter((r: any) => r.method === 'fingerprint_whole').map((row: any) => {
    const candidates = row.top5.map((candidate: any) => {
      const scores = candidate.evidence.scores;
      const evidence = {
        whole: scores.whole_image_similarity.value,
        structure: scores.motif_structure_similarity.value,
        palette: scores.palette_similarity.value,
        comparable: scores.whole_image_similarity.comparable,
      };
      return { id: candidate.id, designFamilyId: 'unreviewed', evidence, baseline: baselineRelationship(evidence) };
    });
    return {
      query: row.query, candidates,
      hybridWithNoProviderJudgments: hybridMatch(candidates, {}),
      evaluation: 'offline baseline rules and missing-judgment contract only',
    };
  });
  await writeFile(path.join(root, 'results/verifier-diagnostics.json'), JSON.stringify({
    rule: DEFAULT_RULE, providerCalls: 0, realVerifierAccuracy: null, rows: result,
  }, null, 2));
  console.log('Evaluated existing baseline rules and empty verifier judgments on', result.length, 'query pools.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
