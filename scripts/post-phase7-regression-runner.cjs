/** Final audit checks. Writes local logs/evidence only; never loads hosted credentials. */
const {spawn, execFileSync} = require('node:child_process');
const {mkdirSync, writeFileSync, createWriteStream, readFileSync, existsSync, rmSync} = require('node:fs');
const path = require('node:path');

const checks = [
  ['npm', ['run', 'test:integration:migrations']],
  ['npm', ['run', 'test:integration:operational']],
  ['npm', ['run', 'test:vision-real-schema']],
  ['npm', ['run', 'test:vision-phase5b']],
  ['npm', ['run', 'test:vision-phase4:concurrency']],
  ['npm', ['run', 'test:vision-phase5']],
  ['npm', ['run', 'test:vision-phase6']],
  ['npm', ['run', 'test:vision-phase6b']],
  ['npm', ['run', 'test:sales:v2']],
  ['npm', ['run', 'test:sales:v2:native-parity']],
  ['npm', ['run', 'test:ops-security']],
  ['npm', ['run', 'test:production:contracts']],
  ['npm', ['run', 'test:purchase-source']],
  ['npm', ['run', 'test:bridge']],
  ['npm', ['run', 'test:vision-phase7:review-db']],
  ['npm', ['run', 'test:vision-phase7:dataset']],
  ['npm', ['run', 'test:vision-phase7-worker', '--', '--output=docs/integration/evidence/final-regression/worker-fixture-measurement.json']],
  ['npm', ['run', 'test:vision-phase7-worker-db', '--', '--output=docs/integration/evidence/final-regression/worker-native-measurement.json']],
  ['npm', ['run', 'test:vision-phase7:flags']],
  ['npm', ['run', 'test:vision-worker-stage']],
  ['node', ['--import', 'tsx', 'scripts/post-phase7-garment-lease-tests.ts']],
  ['npm', ['run', 'test:observability']],
  ['npm', ['run', 'test:vision-flags']],
  ['npx', ['tsc', '--noEmit']],
  ['npm', ['run', 'lint']],
  ['npm', ['run', 'build']],
];

async function main() {
  const directory = path.resolve('docs/integration/evidence/final-regression');
  mkdirSync(directory, {recursive: true});
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], {encoding: 'utf8'}).trim();
  const dirty = execFileSync('git', ['status', '--porcelain'], {encoding: 'utf8'}).trim().split('\n').filter(Boolean);
  if (dirty.some(line => !line.slice(3).startsWith('docs/'))) throw new Error('Commit all engineering source before the final regression run; only documentation/evidence may be pending.');
  // Explicitly clear all external database/auth settings. Native test harnesses create guarded loopback clusters.
  const env = {...process.env, PATH: `/opt/homebrew/opt/postgresql@17/bin:${process.env.PATH}`, PYTHONDONTWRITEBYTECODE: '1', NEXT_TELEMETRY_DISABLED: '1'};
  for (const key of Object.keys(env)) if (/SUPABASE|DATABASE_URL|^THREADFLO_.*TEST_|^P15_|^POST_PHASE7_AUTH/.test(key)) delete env[key];
  const results = [];
  const report = {commit, startedAt: new Date().toISOString(), environment: 'macOS arm64; native PostgreSQL 17.11; test platform stand-ins where documented by each harness; no hosted credentials', executor: 'root audit agent', independentlyRerun: 'Fresh root executions of the existing integrated suites; no assertion changes. Nested Production and connected Sales use full 142-migration disposable clones.', results};
  const save = () => writeFileSync(path.join(directory, 'results.json'), JSON.stringify(report, null, 2) + '\n');
  for (let index = 0; index < checks.length; index++) {
    const [binary, args] = checks[index], command = [binary, ...args].join(' ');
    const label = command.replace(/[^a-zA-Z0-9_-]/g, '_');
    const evidence = `${String(index + 1).padStart(2, '0')}-${label}.log`;
    const output = createWriteStream(path.join(directory, evidence));
    const startedAt = new Date().toISOString(), start = performance.now();
    console.log(`RUN ${command}`);
    const operationalPath = path.join(directory, 'operational-child-results.json');
    const operational = args.includes('test:integration:operational');
    if (operational) rmSync(operationalPath, {force: true});
    const childEnv = operational ? {...env, POST_PHASE7_OPERATIONAL_RESULTS_PATH: operationalPath} : env;
    const child = spawn(binary, args, {env: childEnv, stdio: ['ignore', 'pipe', 'pipe']});
    child.stdout.pipe(output, {end: false}); child.stderr.pipe(output, {end: false});
    const execution = await new Promise(resolve => {
      child.once('error', error => resolve({exitCode: null, error: error.message}));
      child.once('close', (exitCode, signal) => resolve({exitCode, signal}));
    });
    await new Promise(resolve => output.end(resolve));
    const body = readFileSync(path.join(directory, evidence), 'utf8');
    const status = execution.exitCode === 0 ? 'PASS' : execution.exitCode === 2 && /^BLOCKED(?:\s|:)/m.test(body) ? 'BLOCKED' : 'FAIL';
    results.push({command, commit, startedAt, durationMs: Math.round(performance.now() - start), ...execution, status, evidence, failureReason: status === 'PASS' ? null : body.trim().split('\n').slice(-12).join('\n'), independentlyRerun: true});
    if (operational && existsSync(operationalPath)) {
      for (const nested of JSON.parse(readFileSync(operationalPath, 'utf8'))) results.push({...nested, commit, startedAt, evidence, nestedUnder: command, independentlyRerun: true});
    }
    save(); console.log(`${status} ${command} (${results[results.length - 1].durationMs || Math.round(performance.now() - start)}ms)`);
  }
  report.completedAt = new Date().toISOString(); save();
  process.exitCode = results.some(result => result.status !== 'PASS') ? 1 : 0;
}
main().catch(error => {console.error(error); process.exitCode = 1;});
