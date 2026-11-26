import { execFileSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WORKFLOW = '.github/workflows/bridge-windows.yml';
const PREFIXES = ['bridge-agent/', 'bridge-desktop/', 'lib/bridge/', 'components/bridge/', 'app/api/bridge/', 'app/more/settings/bridge/', '.github/actions/', '.cargo/'];
const INSTALL_HOOKS = ['preinstall', 'install', 'postinstall', 'prepublish', 'preprepare', 'prepare', 'postprepare'];
const CONFIG = new Set(['package-lock.json', 'npm-shrinkwrap.json', '.npmrc', 'next-env.d.ts', 'rust-toolchain', 'rust-toolchain.toml', 'Cargo.toml', 'Cargo.lock']);
const CODE = /\.(?:[cm]?[jt]sx?|css|json|rs)$/;
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const canonical = value => JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);

export function gitTree(ref) {
  if (!/^[0-9a-f]{40,64}$/i.test(ref)) throw new Error('Expected an exact Git commit SHA');
  const files = new Set(git('ls-tree', '-r', '--name-only', '-z', ref).split('\0').filter(Boolean));
  const cache = new Map();
  return { files, read(file) { if (!files.has(file)) return null; if (!cache.has(file)) cache.set(file, git('show', `${ref}:${file}`)); return cache.get(file); } };
}

// npm ci installs the entire root graph. Ignore only unrelated script entries,
// retaining lifecycle hooks, test:bridge and scripts it invokes in either revision.
export function materialManifest(source) {
  const manifest = JSON.parse(source);
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('Invalid manifest');
  const scripts = manifest.scripts || {}, names = new Set(), pending = [...INSTALL_HOOKS, 'test:bridge'];
  while (pending.length) {
    const name = pending.pop();
    if (names.has(name)) continue;
    names.add(name); names.add(`pre${name}`); names.add(`post${name}`);
    for (const key of [name, `pre${name}`, `post${name}`]) {
      const command = scripts[key] || '';
      if (typeof command !== 'string') throw new Error('Invalid npm script');
      const calls = [...command.matchAll(/npm\s+(?:run|run-script)\s+([\w:.-]+)/g)];
      for (const match of calls) pending.push(match[1]);
      // Unrecognized nested npm syntax is conservative: retain every script.
      if ((command.match(/\bnpm\s/g) || []).length > calls.length || /npm\s+(?:run|run-script)\s+[^\w]/.test(command)) for (const script of Object.keys(scripts)) names.add(script);
    }
  }
  const { scripts: ignored, ...rest } = manifest;
  return canonical({ ...rest, scripts: Object.fromEntries([...names].sort().map(name => [name, scripts[name] ?? null])) });
}

// This deliberately recognizes the existing conventional job layout only.
// Unknown structure selects Windows. Policy/retention-only edits do not rebuild
// an identical workload; build steps, toolchains, runner and timeouts still do.
export function windowsWorkload(source) {
  if (typeof source !== 'string' || !source.includes('\njobs:\n')) return null;
  const lines = source.slice(source.indexOf('\njobs:\n') + 7).split('\n');
  const jobs = []; let current = [];
  for (const line of lines) {
    if (/^  [\w-]+:\s*$/.test(line)) { if (current.length) jobs.push(current); current = [line]; }
    else if (current.length) current.push(line);
  }
  if (current.length) jobs.push(current);
  const windows = jobs.filter(job => job.some(line => /^    runs-on: ["']?windows-[\w-]+["']?\s*$/.test(line)));
  if (windows.length !== 1 || !windows[0].includes('    steps:')) return null;
  const body = windows[0].slice(1).filter(line => !/^    (?:needs|if):/.test(line) && !/^\s*retention-days:/.test(line) && line.trim() && !/^\s*#/.test(line));
  const contexts = source.split('\n').filter((line, index, all) => {
    let at = index;
    while (at >= 0 && (/^\s/.test(all[at]) || !all[at].trim())) at--;
    return at >= 0 && /^(?:env|defaults|permissions):/.test(all[at]);
  });
  return canonical({ body, contexts });
}

function resolve(tree, from, specifier) {
  if (!specifier.startsWith('.') && !specifier.startsWith('@/')) return null;
  const bases = specifier.startsWith('@/') ? [specifier.slice(2)] : [path.posix.join(path.posix.dirname(from), specifier), path.posix.normalize(specifier)];
  for (const base of bases) {
    const candidates = [base, ...['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.css'].map(ext => base + ext), ...['index.ts', 'index.tsx', 'index.js'].map(file => `${base}/${file}`)];
    if (base.endsWith('.js')) candidates.push(base.slice(0, -3) + '.ts', base.slice(0, -3) + '.tsx');
    for (const file of candidates) if (tree.files.has(file)) return file;
  }
  return null;
}

export function dependencyGraph(tree) {
  const roots = [...tree.files].filter(file => CODE.test(file) && (file.startsWith('bridge-desktop/') || /^scripts\/bridge-[^/]+\.(?:ts|mjs|cjs|json)$/.test(file)));
  roots.push('scripts/tsconfig.bridge-tests.json');
  const inputs = new Set(), visited = new Set(), unresolved = [];
  try {
    const scripts = JSON.parse(materialManifest(tree.read('package.json'))).scripts;
    for (const command of Object.values(scripts).filter(Boolean)) {
      if (/[$`]|\beval\b/.test(command)) unresolved.push({ file: 'package.json', specifier: 'computed invoked script requires conservative selection' });
      for (const match of command.matchAll(/(?:^|[\s"'=])([\w./-]+\.(?:[cm]?[jt]sx?|json))\b/g)) {
        const target = path.posix.normalize(match[1]);
        if (tree.files.has(target)) roots.push(target);
        else if (!target.includes('.bridge-test-build/')) unresolved.push({ file: 'package.json', specifier: target });
      }
    }
  } catch { unresolved.push({ file: 'package.json', specifier: 'invalid manifest/script input' }); }
  function visit(file) {
    if (visited.has(file)) return;
    visited.add(file); inputs.add(file);
    const source = tree.read(file);
    if (source === null || !CODE.test(file)) return;
    // Includes type imports, require/import(), CSS @import, and imports embedded
    // in browser fixture strings. Fixture relative paths also resolve at repo root.
    const imports = /\bfrom\s*['"]([^'"\r\n]+)['"]|\bimport\s*(?:\(\s*)?['"]([^'"\r\n]+)['"]|\brequire\s*\(\s*['"]([^'"\r\n]+)['"]|@import\s*(?:url\(\s*)?['"]([^'"\r\n]+)['"]/g;
    for (const match of source.matchAll(imports)) {
      const specifier = match.slice(1).find(Boolean), target = resolve(tree, file, specifier);
      if (target) visit(target);
      else if (/^(?:\.|@\/)/.test(specifier) && !/(?:\.bridge-test-build|\/dist\/|^\.\/dist\/)/.test(specifier)) unresolved.push({ file, specifier });
    }
    // Literal readFile/URL/fixture inputs are leaves, not executed imports.
    // In particular the Sales test contributes its SQL text, not its TS imports.
    for (const match of source.matchAll(/['"`]([^'"`\r\n]{1,300})['"`]/g)) {
      const value = match[1];
      if (value.includes('${')) continue;
      const candidates = [resolve(tree, file, value), path.posix.normalize(value), `supabase/migrations/${value}`];
      for (const target of candidates) if (target && tree.files.has(target)) {
        if (target.endsWith('.json')) visit(target);
        else inputs.add(target);
      }
    }
  }
  for (const root of roots) if (tree.files.has(root)) visit(root);
  return { inputs, unresolved };
}

export function classify({ before, after, changed, event = 'pull_request', ref = '' }) {
  const types = changed.some(file => /\.(?:tsx?|jsx?)$/.test(file) || /(?:^|\/)tsconfig[^/]*\.json$/.test(file) || ['package.json', 'package-lock.json', 'npm-shrinkwrap.json'].includes(file));
  if (!['pull_request', 'push'].includes(event) || ref.startsWith('refs/tags/')) return { windows: true, types, reasons: ['manual/release/tag event always retains full checks'] };
  const reasons = [];
  const graphs = [dependencyGraph(before), dependencyGraph(after)];
  if (graphs.some(graph => graph.unresolved.length)) reasons.push('unresolved local dependency: conservative Windows build');
  for (const file of changed) {
    if (PREFIXES.some(prefix => file.startsWith(prefix)) || /^scripts\/bridge-[^/]+\.(?:ts|mjs|cjs|json)$/.test(file) || /(?:^|\/)tsconfig[^/]*\.json$/.test(file) || CONFIG.has(file)) reasons.push(`installer/Bridge/config input: ${file}`);
    else if (file === 'package.json') {
      try { if (materialManifest(before.read(file)) !== materialManifest(after.read(file))) reasons.push('root package dependencies, metadata or invoked/lifecycle scripts changed'); }
      catch { reasons.push('unreadable root manifest: conservative Windows build'); }
    } else if (file === WORKFLOW) {
      const old = windowsWorkload(before.read(file)), next = windowsWorkload(after.read(file));
      if (old === null || next === null || old !== next) reasons.push('Windows workload changed or could not be compared');
    } else if (graphs.some(graph => graph.inputs.has(file))) reasons.push(`transitive source/fixture dependency: ${file}`);
  }
  return { windows: reasons.length > 0, types, reasons, dependencyInputs: new Set(graphs.flatMap(graph => [...graph.inputs])).size, unresolved: graphs.flatMap(graph => graph.unresolved) };
}

function cli() {
  const event = process.env.CI_EVENT_NAME || '', ref = process.env.CI_REF || '';
  let report;
  if (!['pull_request', 'push'].includes(event) || ref.startsWith('refs/tags/')) report = { windows: true, types: false, reasons: ['manual/release/tag event always retains full checks'] };
  else {
    const base = process.env.CI_BASE_SHA, head = process.env.CI_HEAD_SHA;
    try {
      const before = gitTree(base), after = gitTree(head);
      const changed = git('diff', '--name-only', '--no-renames', '-z', base, head, '--').split('\0').filter(Boolean);
      report = { ...classify({ before, after, changed, event, ref }), base, head, changed };
    } catch {
      report = { windows: true, types: false, reasons: ['comparison unavailable: full Windows checks required'], base, head };
    }
  }
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `windows=${report.windows}\ntypes=${report.types}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Bridge installer selection\n\nWindows build: **${report.windows ? 'required' : 'not required'}**.\n\n${report.reasons.map(reason => `- ${reason}`).join('\n') || 'No installer or Bridge dependency changed; application type checks remain separate.'}\n`);
  if (process.env.CI_SELECTION_REPORT) writeFileSync(process.env.CI_SELECTION_REPORT, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) cli();
