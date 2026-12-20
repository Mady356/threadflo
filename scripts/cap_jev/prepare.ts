import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { buildJevRequest } from '../../lib/vision/jev-experiment/client';
import { prepareImage } from '../../lib/vision/jev-experiment/prepare';
import { MODEL_ID, PROMPT_VERSION } from '../../lib/vision/jev-experiment/prompts';
import { ACCEPTED, canonical, digest, ORIGINAL_BASE, ORIGINAL_PROTOCOL, type ImageRef, type PairTask, type Protocol } from './contract';

const [sourceRoot, output] = process.argv.slice(2);
if (!sourceRoot || !output) throw Error('prepare.ts FROZEN_STUDY_ROOT NEW_OUTPUT');

async function main() {
  await mkdir(output, { recursive: true });
  const originalBytes = await readFile(path.join(sourceRoot, 'results/protocol.json'));
  const original = JSON.parse(originalBytes.toString());
  const { protocol_sha256, ...originalBody } = original;
  // The original Python canonical encoding uses sorted keys without whitespace.
  if (protocol_sha256 !== ORIGINAL_PROTOCOL || original.base_sha !== ORIGINAL_BASE ||
      digest(canonical(originalBody)) !== ORIGINAL_PROTOCOL || original.gallery_ids.length !== 31) throw Error('Original cohort identity mismatch');
  const sourceManifest = JSON.parse(await readFile(path.join(sourceRoot, 'pack/manifest.json'), 'utf8'));
  for (const row of sourceManifest) {
    if (digest(await readFile(path.join(sourceRoot, 'pack', row.file))) !== row.sha256) throw Error('Source image changed');
  }
  const rankBytes = await readFile(path.join(sourceRoot, 'results/ranked-results.json'));
  const rankings = JSON.parse(rankBytes.toString());
  const reviewBytes = await readFile(path.join(sourceRoot, 'results/blind-review/review.html'));
  const data = JSON.parse(reviewBytes.toString().split('<script id="review-data" type="application/json">')[1].split('</script>')[0]);
  if (data.packet !== ORIGINAL_PROTOCOL || data.pairs.length !== 12) throw Error('Anonymous packet identity mismatch');
  const reviewKey = JSON.parse(await readFile(path.join(sourceRoot, 'results/blind-review/review-key.json'), 'utf8'));
  await mkdir(path.join(output, 'images'), { recursive: true });
  await mkdir(path.join(output, 'requests'), { recursive: true });
  const prepare = async (sourceFile: string, expectedHash: string): Promise<ImageRef> => {
    const bytes = await readFile(sourceFile);
    if (digest(bytes) !== expectedHash) throw Error('Image provenance mismatch');
    const prepared = await prepareImage(bytes);
    const preparedHash = digest(prepared.bytes), name = 'images/' + preparedHash + '.jpg';
    await writeFile(path.join(output, name), prepared.bytes, { flag: 'wx' }).catch(async error => {
      if (error.code !== 'EEXIST' || digest(await readFile(path.join(output, name))) !== preparedHash) throw error;
    });
    return { file: sourceFile, sha256: expectedHash, preparedFile: name, preparedSha256: preparedHash,
      width: prepared.width, height: prepared.height };
  };
  const tasks: PairTask[] = [];
  const request = async (task: Omit<PairTask, 'requestFile' | 'requestSha256'>) => {
    const left = await readFile(path.join(output, task.left.preparedFile));
    const right = await readFile(path.join(output, task.right.preparedFile));
    const body = buildJevRequest({ left: { bytes: left, format: 'jpg' }, right: { bytes: right, format: 'jpg' },
      requestedChange: null, businessId: 'public-cap-development', authorizedExternalProcessing: false });
    const requestFile = 'requests/' + digest(canonical(body)) + '.json';
    const bytes = JSON.stringify(body);
    await writeFile(path.join(output, requestFile), bytes, { flag: 'wx' });
    tasks.push({ ...task, requestFile, requestSha256: digest(bytes) });
  };
  for (const query of ['C18', 'C08', 'C29']) {
    const row = rankings.find((r: any) => r.query === query && r.method === 'fingerprint_whole');
    if (row?.top5.length !== 5) throw Error('Original top-five ranking unavailable');
    const image = sourceManifest.find((r: any) => r.id === query);
    for (const [index, candidate] of row.top5.entries()) {
      const other = sourceManifest.find((r: any) => r.id === candidate.id);
      await request({ id: 'R' + String(tasks.length + 1).padStart(3, '0'), group: 'retrieval', query,
        candidate: candidate.id, originalRank: index + 1, dinoScore: candidate.score,
        left: await prepare(path.join(sourceRoot, 'pack', image.file), image.sha256),
        right: await prepare(path.join(sourceRoot, 'pack', other.file), other.sha256) });
    }
  }
  for (const pair of data.pairs) {
    await request({ id: pair.id, group: 'anonymous_pair', anonymousPair: pair.id,
      left: await prepare(path.join(sourceRoot, 'results/blind-review', pair.left.file), reviewKey.assets[pair.left.file].file_sha256),
      right: await prepare(path.join(sourceRoot, 'results/blind-review', pair.right.file), reviewKey.assets[pair.right.file].file_sha256) });
  }
  const adapterFiles: Record<string, string> = {};
  for (const file of ['client.ts', 'prompts.ts', 'prepare.ts', 'hybrid.ts', 'metrics.ts']) {
    adapterFiles[file] = digest(await readFile(path.join('lib/vision/jev-experiment', file)));
  }
  const sample = JSON.parse(await readFile(path.join(output, tasks[0].requestFile), 'utf8'));
  const body = { schema: 'cap-jev-frozen-v1', sourceBase: ORIGINAL_BASE, sourceProtocol: ORIGINAL_PROTOCOL,
    sourceArtifacts: { protocol: digest(originalBytes), rankings: digest(rankBytes), anonymousReview: digest(reviewBytes),
      anonymousPacketZip: digest(await readFile(path.join(sourceRoot, 'results/blind-review-packet.zip'))) },
    adapterFiles, promptVersion: PROMPT_VERSION, model: MODEL_ID, questions: sample.questions,
    rule: { minChoiceConfidence: .5, minEnoughEvidence: .5, accepted: ACCEPTED,
      order: 'first accepted in frozen DINO order; never sort by Jev probability', maxUsd: 1, timeoutMs: 30000 },
    tasks };
  const protocol: Protocol = { ...body, hash: digest(canonical(body)) };
  await writeFile(path.join(output, 'protocol.json'), JSON.stringify(protocol, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ tasks: tasks.length, protocol: protocol.hash, model: MODEL_ID,
    promptVersion: PROMPT_VERSION, inference: false }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
