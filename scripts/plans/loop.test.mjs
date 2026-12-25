// node --test scripts/plans/loop.test.mjs   (uses throwaway git repositories and a fake agent; no network)
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { cleanEnv, outside, parsePlan, tick } from './loop.mjs';

const loop = path.resolve('scripts/plans/loop.mjs');
const plan = '```paths\nlib/\nplan.md\n```\n\n```checks\ntest -f lib/good\n```\n\n- [ ] 1.1 First. Do it.\n- [ ] 1.2 Second. Do it.\n- [ ] FOUNDER M1: look\n- [ ] 2.1 Later. No.\n';

function repo(t, agent) {
  const dir = mkdtempSync(path.join(tmpdir(), 'plan-loop-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 't@example.test'); git('config', 'user.name', 'T'); git('config', 'commit.gpgsign', 'false');
  writeFileSync(path.join(dir, 'plan.md'), plan); mkdirSync(path.join(dir, 'lib')); writeFileSync(path.join(dir, 'lib/start'), '');
  git('add', '.'); git('commit', '-qm', 'start'); git('update-ref', 'refs/remotes/origin/main', 'HEAD'); git('checkout', '-qb', 'work');
  const run = (...args) => { const out = spawnSync(process.execPath, [loop, 'plan.md', ...args], { cwd: dir, encoding: 'utf8' }); return { code: out.status, out: out.stdout + out.stderr }; };
  return { dir, git, run, loop: rounds => run('--rounds', String(rounds), '--', 'sh', '-c', agent), text: () => readFileSync(path.join(dir, 'plan.md'), 'utf8') };
}
const commit = 'git add . && git commit -qm work';

test('the real plan has its file list and checks', () => {
  const real = parsePlan(readFileSync('docs/plans/hq-sales.md', 'utf8'));
  assert.ok(real.paths.length > 10 && real.checks.length === 5);
});
test('paths, ticks and the environment', () => {
  assert.deepEqual(outside(['lib/a.ts', 'library.ts', 'supabase/hq/016_x.sql', 'supabase/hq/015_x.sql'], ['lib/', 'supabase/hq/016_']), ['library.ts', 'supabase/hq/015_x.sql']);
  assert.ok(tick(plan, '- [ ] 1.2 Second. Do it.').includes('- [ ] 1.1 First. Do it.\n- [x] 1.2'));
  assert.deepEqual(cleanEnv({ PATH: 'p', XAI_API_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 'b', THREADFLO_HQ_DATABASE_URL: 'c' }), { PATH: 'p', XAI_API_KEY: 'a' });
});
test('good work is ticked step by step and the loop stops at the founder line', t => {
  const r = repo(t, 'touch lib/good; date +%N >> lib/log; ' + commit), done = r.loop(6);
  assert.equal(done.code, 0, done.out);
  assert.match(done.out, /Waiting for a founder/);
  assert.match(r.text(), /\[x\] 1\.1[\s\S]*\[x\] 1\.2[\s\S]*\[ \] FOUNDER[\s\S]*\[ \] 2\.1/);
});
test('failing checks are never ticked and stop after three tries', t => {
  const r = repo(t, 'date +%N >> lib/log; ' + commit), done = r.loop(6);
  assert.equal(done.code, 1); assert.match(done.out, /Three tries/); assert.equal(r.text(), plan);
});
test('a file outside the list is refused', t => {
  const r = repo(t, 'touch lib/good other; ' + commit), done = r.loop(1);
  assert.match(done.out, /not in the plan's list:\nother/); assert.equal(r.text(), plan);
});
test('an agent that ticks its own step is stopped', t => {
  const r = repo(t, 'touch lib/good; sed -i.bak "s/\\[ \\] 1.1/[x] 1.1/" plan.md; rm -f plan.md.bak; ' + commit), done = r.loop(3);
  assert.equal(done.code, 1); assert.match(done.out, /edited the plan/);
});
test('an agent that moves to another branch is stopped', t => {
  const done = repo(t, 'touch lib/good; git checkout -qb elsewhere; ' + commit).loop(3);
  assert.equal(done.code, 1); assert.match(done.out, /changed the branch/);
});
test('--check needs committed work, then ticks one step; main is refused', t => {
  const r = repo(t, '');
  assert.match(r.run('--check').out, /Nothing was committed/);
  writeFileSync(path.join(r.dir, 'lib/good'), '');
  assert.match(r.run('--check').out, /uncommitted/);
  r.git('add', '.'); r.git('commit', '-qm', 'work');
  assert.equal(r.run('--check').code, 0); assert.match(r.text(), /\[x\] 1\.1[\s\S]*\[ \] 1\.2/);
  r.git('checkout', '-q', 'main'); assert.match(r.run('--check').out, /not main/);
});
