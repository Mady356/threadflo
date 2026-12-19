import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import sharp from 'sharp';
import { runPersistentModel, stopModelProcesses } from '../../lib/server/model-process';

const root = process.argv[2];
if (!root || process.env.HF_HUB_OFFLINE !== '1' || process.env.TRANSFORMERS_OFFLINE !== '1') {
  throw Error('Usage with explicit offline flags. runtime.ts /absolute/study/root');
}
const runName = process.argv[3] || 'runtime';
if (!/^[a-zA-Z0-9_-]+$/.test(runName)) throw Error('Invalid runtime run name');
const folder = path.join(root, runName);
const sequence = ['C03', 'C08', 'C28', 'C03'];
const python = process.env.THREADFLO_VISION_PYTHON || path.join(process.cwd(), '.venv-vision/bin/python');

async function cold(args: string[]) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(python, ['scripts/vision_pretrained.py', ...args], {
      stdio: ['ignore', 'pipe', 'pipe'], signal: AbortSignal.timeout(180000),
    });
    let output = '', error = '';
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { error = (error + data).slice(-1000); });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve(output) : reject(Error(error)));
  });
}

async function main() {
  await mkdir(folder, { recursive: true });
  const rows: Record<string, unknown>[] = [];
  const references = new Map<string, any>();
  for (const mode of ['cold', 'persistent']) {
    process.env.THREADFLO_PERSISTENT_MODELS = mode === 'persistent' ? '1' : '0';
    for (const [index, id] of sequence.entries()) {
      const prepStart = performance.now();
      const original = await readFile(path.join(root, 'pack/images', id + '.jpg'));
      const bytes = await sharp(original).rotate().resize({ width: 512, height: 512, fit: 'inside' }).png().toBuffer();
      const inputHash = createHash('sha256').update(bytes).digest('hex');
      const imagePath = path.join(folder, inputHash + '.png');
      await writeFile(imagePath, bytes);
      const { width: w = 0, height: h = 0 } = await sharp(bytes).metadata();
      const requestPath = path.join(folder, 'request.json');
      const outputPath = path.join(folder, mode + '-' + index + '.json');
      await writeFile(requestPath, JSON.stringify({
        image: imagePath, prompts: [
          { id: 'anonymous-whole', label: null, level: 'whole', dino: true, sam: false, box: { x: 0, y: 0, width: w, height: h } },
          { id: 'anonymous-region', label: null, level: 'surface', dino: true, sam: true,
            box: { x: w * .05, y: h * .05, width: w * .9, height: h * .9 } },
        ],
      }));
      const prepareMs = performance.now() - prepStart;
      const start = performance.now();
      try {
        const args = ['--request', requestPath, '--output', outputPath];
        if (mode === 'persistent') await runPersistentModel('pretrained', args);
        else await cold(args);
        const wallMs = performance.now() - start;
        const value = JSON.parse(await readFile(outputPath, 'utf8'));
        const previous = references.get(id);
        const vectors = value.dino?.embeddings || [];
        const drift = previous?.dino?.embeddings.length === vectors.length
          ? Math.max(0, ...vectors.flatMap((v: any, i: number) =>
              v.vector.map((n: number, j: number) => Math.abs(n - previous.dino.embeddings[i].vector[j])))) : null;
        if (mode === 'cold' && !previous) references.set(id, value);
        const timings = (model: any) => ({
          ok: model?.ok, device: model?.device, initMs: model?.initMs, inferMs: model?.inferMs,
          cpuMs: model?.cpuMs, peakMemoryBytes: model?.peakMemoryBytes,
          synchronizedForwardMs: model?.modelExecution?.elapsedMs ?? null,
        });
        rows.push({
          mode, index, id, inputHash, prepareMs, wallMs, sam: timings(value.sam), dino: timings(value.dino),
          maxVectorAbsoluteDrift: drift,
          sameMaskAsFirstCold: previous ? JSON.stringify(previous.sam?.masks) === JSON.stringify(value.sam?.masks) : null,
          featureCacheHit: false, status: value.sam?.ok && value.dino?.ok ? 'complete' : 'partial',
          externalQueueWaitMs: null,
        });
      } catch (error) {
        rows.push({ mode, index, id, inputHash, prepareMs, wallMs: performance.now() - start,
          status: 'failed', error: error instanceof Error ? error.message : 'model_failed' });
      }
      await writeFile(path.join(folder, 'measurements.json'), JSON.stringify(rows, null, 2));
      console.log(mode, index, id, rows.at(-1)?.status);
    }
    stopModelProcesses();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(stopModelProcesses);
