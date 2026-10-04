import {spawn, type ChildProcessWithoutNullStreams} from 'node:child_process';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

/** Supervised-worker-only, serial protocol. A lost lease kills the process before reuse. */
export class ModelProcess {
  private child?: ChildProcessWithoutNullStreams;
  private tail: Promise<unknown> = Promise.resolve();
  private queued = 0;
  constructor(private kind: 'pretrained' | 'semantic', private spawnWorker?: () => ChildProcessWithoutNullStreams) {}
  stop() { this.child?.kill('SIGKILL'); this.child = undefined; }
  run(args: string[], signal?: AbortSignal): Promise<string> {
    if (this.queued >= 8) return Promise.reject(Error('Model queue full'));
    this.queued++;
    const task = this.tail.catch(() => undefined).then(() => this.execute(args, signal));
    this.tail = task;
    return task.finally(() => { this.queued--; });
  }
  private execute(args: string[], signal?: AbortSignal): Promise<string> {
    signal?.throwIfAborted();
    if (!this.child) {
      const child = this.spawnWorker?.() || spawn(process.env.THREADFLO_VISION_PYTHON || path.join(process.cwd(), '.venv-vision/bin/python'), [path.join(process.cwd(), 'scripts/vision_daemon.py'), this.kind], {stdio: ['pipe','pipe','pipe']});
      child.stdin.on('error', () => {});
      child.on('error', () => {});
      child.on('exit', () => {if (this.child === child) this.child = undefined;});
      this.child = child;
    }
    const child = this.child;
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      let buffer = '', settled = false;
      const finish = (error?: Error, result?: string) => {
        if (settled) return; settled = true;
        clearTimeout(timer); signal?.removeEventListener('abort', abort);
        child.stdout.off('data', data); child.stderr.off('data', drain); child.off('error', fail); child.off('exit', exited);
        if (error) { this.stop(); reject(error); } else resolve(result || '');
      };
      const fail = (e: Error) => finish(e);
      const abort = () => finish(new Error('Model job cancelled'));
      const exited = () => finish(new Error('Model process exited'));
      const drain = () => {}; // Drain stderr; never retain source/model payloads across jobs.
      const data = (chunk: Buffer) => {
        buffer += chunk.toString();
        if (buffer.length > 1_000_000) return finish(new Error('Model response too large'));
        if (!buffer.includes('\n')) return;
        try {
          const response = JSON.parse(buffer.slice(0, buffer.indexOf('\n')));
          if (response.id !== id || response.error) return finish(new Error('Model protocol failed'));
          finish(undefined, response.output);
        } catch { finish(new Error('Invalid model response')); }
      };
      const timer = setTimeout(() => finish(new Error('Model worker timed out')), 180_000);
      signal?.addEventListener('abort', abort, {once:true});
      child.stdout.on('data', data); child.stderr.on('data', drain); child.once('error', fail); child.once('exit', exited);
      child.stdin.write(JSON.stringify({id,args})+'\n', error => {if(error)fail(error);});
    });
  }
}
const workers = {pretrained: new ModelProcess('pretrained'), semantic: new ModelProcess('semantic')};
export function runPersistentModel(kind: keyof typeof workers, args: string[], signal?: AbortSignal) { return workers[kind].run(args, signal); }
export function stopModelProcesses() { Object.values(workers).forEach(worker => worker.stop()); }
