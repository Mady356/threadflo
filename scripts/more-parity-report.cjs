#!/usr/bin/env node
/**
 * Produce the complete approved-state audit without inferring visual approval.
 * Usage: node scripts/more-parity-report.cjs --captures /path/captures.json
 *   --out /path/report [--reviews /path/reviews.json] [--figma /path/figma]
 *
 * A review file is keyed by Figma node ID. Every PASS/FAIL must have a note:
 * { "2588:5538": { "capture": "variant-details",
 *   "visual": {"status":"PASS","note":"Directly inspected ..."},
 *   "functional": {"status":"PASS","note":"Exact linked variant ..."},
 *   "difference":"Fictional fixture photo differs from source example.",
 *   "resolution":"Persisted media is retained.", "evidence":["checks/log.txt"] } }
 * The generator checks evidence integrity; it never supplies a visual verdict.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function argsOf(values) {
  const result = {};
  for (let i = 0; i < values.length; i += 2) {
    const flag = values[i];
    if (!/^--(?:captures|out|reviews|figma|inventory)$/.test(flag) || !values[i + 1]) {
      throw new Error(`Unknown or incomplete argument: ${flag}`);
    }
    result[flag.slice(2)] = path.resolve(values[i + 1]);
  }
  if (!result.captures || !result.out) throw new Error('--captures and --out are required');
  return result;
}

function pngSize(filename) {
  const bytes = fs.readFileSync(filename);
  if (!bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    throw new Error(`Expected PNG evidence: ${filename}`);
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), bytes };
}

const html = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);
const md = (value) => String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
const linkFrom = (directory, filename) => path.relative(directory, filename).split(path.sep).join('/');
const sourceUrl = (id) => `https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=${id.replace(':', '-')}`;
const VALID = new Set(['PASS', 'FAIL', 'NOT VERIFIED']);
const EXTRA_NAMES = new Set(['production-source', 'purchase-source', 'sales-invoices', 'sales-invoice-source']);

function verdict(review, field, errors, hasCapture) {
  const value = review[field];
  if (!value) return { status: 'NOT VERIFIED', note: field === 'visual'
    ? 'Direct side-by-side inspection has not been recorded.'
    : 'A screenshot alone does not verify persistence, permissions, or the state transition.' };
  if (typeof value !== 'object' || !VALID.has(value.status) || !value.note?.trim()) {
    throw new Error(`Each ${field} review requires a valid status and a note`);
  }
  if (value.status === 'PASS' && (!hasCapture || errors.length)) {
    return { status: 'NOT VERIFIED', note: `${value.note} Approval is withheld because canonical capture evidence is absent or invalid.` };
  }
  return value;
}

async function writeContactSheets(rows, outputDirectory) {
  const sharp = require('sharp');
  const directory = path.join(outputDirectory, 'contact-sheets');
  fs.mkdirSync(directory, { recursive: true });
  const columns = 3, cellWidth = 410, cellHeight = 488;
  const outputs = [];
  for (let start = 0; start < rows.length; start += 6) {
    const batch = rows.slice(start, start + 6), layers = [];
    for (let index = 0; index < batch.length; index++) {
      const row = batch[index], left = (index % columns) * cellWidth + 8;
      const top = Math.floor(index / columns) * cellHeight;
      const title = row.state.length > 61 ? `${row.state.slice(0, 58)}…` : row.state;
      const label = `<svg width="400" height="42"><rect width="400" height="42" fill="#f7f7f4"/><text x="0" y="13" font-family="Arial" font-size="11" font-weight="bold">${html(row.node)} · ${html(title)}</text><text x="0" y="30" font-family="Arial" font-size="10">Figma | Runtime (+32px comparison offset) · V:${html(row.visual.status)} F:${html(row.functional.status)}</text></svg>`;
      layers.push({ input: Buffer.from(label), left, top });
      try {
        const reference = await sharp(path.resolve(outputDirectory, row.evidence.reference)).resize(195, 422).png().toBuffer();
        layers.push({ input: reference, left, top: top + 42 });
      } catch { /* Missing references are already reported as evidence errors. */ }
      if (row.evidence.runtime) {
        try {
          // Reference contains 32px OS chrome. Leave equivalent blank room above
          // the app image instead of manufacturing device chrome in the app.
          const runtime = await sharp(path.resolve(outputDirectory, row.evidence.runtime))
            .resize(195, 422).png().toBuffer();
          layers.push({ input: runtime, left: left + 201, top: top + 58 });
        } catch { /* An invalid runtime cannot be approved by the matrix. */ }
      }
    }
    const basename = `${String(Math.floor(start / 6) + 1).padStart(2, '0')}.png`;
    await sharp({ create: { width: cellWidth * columns, height: cellHeight * Math.ceil(batch.length / columns), channels: 3, background: '#f7f7f4' } })
      .composite(layers).png().toFile(path.join(directory, basename));
    outputs.push({ file: `contact-sheets/${basename}`, nodes: batch.map((row) => row.node) });
  }
  fs.writeFileSync(path.join(directory, 'index.json'), JSON.stringify(outputs, null, 2) + '\n');
  return outputs;
}

async function main() {
  const opts = argsOf(process.argv.slice(2));
  const repo = path.resolve(__dirname, '..');
  const inventoryPath = opts.inventory || path.join(repo, 'docs/implementation/more-approved-redesign/figma-frame-inventory.json');
  const figmaDir = opts.figma || path.join(path.dirname(inventoryPath), 'figma');
  const capturesDir = path.dirname(opts.captures);
  const inventory = JSON.parse(fs.readFileSync(inventoryPath, 'utf8'));
  const captures = JSON.parse(fs.readFileSync(opts.captures, 'utf8'));
  const reviews = opts.reviews ? JSON.parse(fs.readFileSync(opts.reviews, 'utf8')) : {};
  if (!Array.isArray(inventory) || !Array.isArray(captures)) throw new Error('Inventory and captures must be arrays');
  const ids = new Set(inventory.map((frame) => frame.id));
  if (ids.size !== inventory.length) throw new Error('Duplicate Figma inventory IDs');
  for (const key of Object.keys(reviews)) if (!ids.has(key)) throw new Error(`Review uses unknown Figma node ${key}`);

  const allErrors = [];
  const extras = captures.filter((capture) => !capture.node || EXTRA_NAMES.has(capture.name));
  const rejectedMappings = captures.filter((capture) => capture.node && !ids.has(capture.node));
  const rows = inventory.map((frame) => {
    const review = reviews[frame.id] || {};
    const candidates = captures.filter((capture) => capture.node === frame.id && !EXTRA_NAMES.has(capture.name));
    const canonical = candidates.filter((capture) => capture.viewport?.width === frame.width && capture.viewport?.height === frame.height);
    const preferred = review.capture || `figma-${frame.id.replace(':', '-')}`;
    const capture = canonical.find((candidate) => candidate.name === preferred) || (review.capture ? undefined : canonical.find((candidate) => candidate.verified === true));
    const reference = path.join(figmaDir, `${frame.id.replace(':', '-')}.png`);
    const runtime = capture ? path.join(capturesDir, `${capture.name}.png`) : null;
    const errors = [];
    try {
      const size = pngSize(reference);
      if (size.width !== frame.width || size.height !== frame.height) errors.push('Reference image dimensions disagree with inventory');
    } catch (error) { errors.push(`Reference: ${error.message}`); }
    if (!capture) errors.push(review.capture ? `Requested canonical capture '${review.capture}' is missing` : 'No canonical 390 × 844 capture');
    else {
      try {
        const size = pngSize(runtime);
        if (size.width !== frame.width || size.height !== frame.height) errors.push('Runtime PNG dimensions disagree with viewport metadata');
        const digest = crypto.createHash('sha256').update(size.bytes).digest('hex');
        if (!capture.sha256 || capture.sha256 !== digest) errors.push('Runtime PNG SHA-256 differs from capture record');
      } catch (error) { errors.push(`Runtime: ${error.message}`); }
      if (!capture.route?.startsWith('/')) errors.push('Missing recorded route');
      if (!capture.heading) errors.push('Missing asserted heading');
      if (capture.verified !== true || !capture.assertions?.length) errors.push('Missing asserted capture-state checks');
    }
    if (errors.length) allErrors.push({ node: frame.id, errors });
    return {
      node: frame.id, figma: sourceUrl(frame.id), state: frame.name,
      route: capture?.route || 'NOT VERIFIED',
      capture: capture?.name || null, heading: capture?.heading || null,
      visual: verdict(review, 'visual', errors, Boolean(capture)),
      functional: verdict(review, 'functional', errors, Boolean(capture)),
      difference: review.difference || (capture ? 'Fixture content differs from the illustrative Figma data; review remains pending.' : 'Runtime state has not been captured in this evidence set.'),
      resolution: review.resolution || 'Record direct inspection and state-specific verification before approval.',
      evidence: { reference: linkFrom(opts.out, reference), runtime: runtime ? linkFrom(opts.out, runtime) : null,
        assertions: capture?.assertions || [], sha256: capture?.sha256 || null,
        additional: review.evidence || [], errors },
      alternateCaptures: candidates.filter((candidate) => candidate.name !== capture?.name).map((candidate) => ({
        name: candidate.name, viewport: candidate.viewport, route: candidate.route,
      })),
    };
  });
  const counts = (field) => Object.fromEntries([...VALID].map((status) => [status, rows.filter((row) => row[field].status === status).length]));
  const hashes = new Map();
  for (const row of rows) {
    if (row.evidence.sha256 && row.capture) {
      if (!hashes.has(row.evidence.sha256)) hashes.set(row.evidence.sha256, []);
      hashes.get(row.evidence.sha256).push({ node: row.node, capture: row.capture });
    }
  }
  const summary = {
    frames: rows.length, captures: captures.length,
    canonicalStates: rows.filter((row) => row.capture && !row.evidence.errors.length).length,
    visual: counts('visual'), functional: counts('functional'),
    missingOrInvalid: allErrors, rejectedMappings, extras,
    sharedImageHashes: [...hashes.values()].filter((entries) => entries.length > 1),
    note: 'Counts report evidence coverage only. No screenshot similarity percentage or automatic visual approval is calculated.',
  };
  fs.mkdirSync(opts.out, { recursive: true });
  fs.writeFileSync(path.join(opts.out, 'matrix.json'), JSON.stringify(rows, null, 2) + '\n');
  summary.contactSheets = await writeContactSheets(rows, opts.out);
  fs.writeFileSync(path.join(opts.out, 'coverage.json'), JSON.stringify(summary, null, 2) + '\n');
  const intro = `# Approved More state audit\n\nAll ${rows.length} source states are listed individually. PASS and FAIL come from an explicit review record; capture metadata never grants visual approval. The browser uses fictional HTTP fixtures. Hosted persistence, physical printing, live providers, and device software keyboards need separate evidence.\n\nFigma includes 32px of illustrative OS chrome. The HTML gallery has an optional comparison crop which hides that reference-only strip; original PNG files are unmodified.\n\n`;
  const table = '| Figma node | Route | State | Visual | Functional | Difference | Resolution | Evidence |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n' + rows.map((row) => {
    const evidence = [`[Figma PNG](${row.evidence.reference})`, ...(row.evidence.runtime ? [`[Runtime](${row.evidence.runtime})`] : []), ...row.evidence.additional.map((file) => `[${md(path.basename(file))}](${file})`)];
    if (row.evidence.errors.length) evidence.push(`Evidence check: ${row.evidence.errors.map(md).join('; ')}`);
    return `| [${row.node}](${row.figma}) | ${md(row.route)} | ${md(row.state)} | ${row.visual.status}: ${md(row.visual.note)} | ${row.functional.status}: ${md(row.functional.note)} | ${md(row.difference)} | ${md(row.resolution)} | ${evidence.join('<br>')} |`;
  }).join('\n') + '\n';
  fs.writeFileSync(path.join(opts.out, 'MATRIX.md'), intro + table);

  const sections = rows.map((row) => `<section class="state" id="${html(row.node.replace(':', '-'))}" data-state="${html(`${row.state} ${row.route} ${row.node}`.toLowerCase())}" data-reviewed="${row.visual.status === 'PASS' && row.functional.status === 'PASS'}">
    <h2><a href="${html(row.figma)}">${html(row.node)}</a> · ${html(row.state)}</h2>
    <p><code>${html(row.route)}</code> · heading: ${html(row.heading || 'NOT VERIFIED')}</p>
    <p><strong>Visual ${html(row.visual.status)}</strong>: ${html(row.visual.note)}<br><strong>Functional ${html(row.functional.status)}</strong>: ${html(row.functional.note)}</p>
    <p>Difference: ${html(row.difference)}<br>Resolution: ${html(row.resolution)}</p>
    ${row.evidence.errors.length ? `<p class="errors">${row.evidence.errors.map(html).join('<br>')}</p>` : ''}
    <div class="pair"><figure><figcaption>Approved Figma</figcaption><a class="image-link reference" href="${html(row.evidence.reference)}"><img loading="lazy" src="${html(row.evidence.reference)}" width="390" height="844" alt="Figma ${html(row.state)}"></a></figure>
    <figure><figcaption>Rendered app ${row.capture ? `· ${html(row.capture)}` : '· NOT VERIFIED'}</figcaption>${row.evidence.runtime ? `<a class="image-link runtime" href="${html(row.evidence.runtime)}"><img loading="lazy" src="${html(row.evidence.runtime)}" width="390" height="844" alt="Runtime ${html(row.state)}"></a>` : '<div class="missing">No canonical runtime capture</div>'}</figure></div>
    <details><summary>Assertions, integrity, and other widths</summary><pre>${html(JSON.stringify({assertions: row.evidence.assertions,sha256: row.evidence.sha256,additional: row.evidence.additional,alternateCaptures: row.alternateCaptures}, null, 2))}</pre></details>
  </section>`).join('\n');
  fs.writeFileSync(path.join(opts.out, 'index.html'), `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>More: ${rows.length} approved states</title><style>
  *{box-sizing:border-box}body{font:15px/1.5 system-ui,sans-serif;color:#202020;background:#f7f7f4;margin:0}header{position:sticky;top:0;z-index:1;background:#fffffff2;border-bottom:1px solid #ddd;padding:12px 24px;backdrop-filter:blur(8px)}h1{font-size:21px;margin:0}h2{font-size:18px}header p{margin:4px 0}input[type=search]{width:min(460px,100%);padding:8px;font:inherit}label{display:inline-block;margin:4px 12px 4px 0}main{padding:0 24px;max-width:1200px;margin:auto}.state{padding:20px 0 32px;border-bottom:2px solid #ccc}.pair{display:flex;gap:18px;align-items:flex-start;overflow-x:auto}figure{margin:0;flex:0 0 390px}figcaption{height:36px;font-size:13px;font-weight:600}.image-link{display:block;width:390px;height:844px;overflow:hidden;background:#fff;box-shadow:0 0 0 1px #ddd}.image-link img{display:block;width:390px;height:844px}.normalize .reference{height:812px}.normalize .reference img{transform:translateY(-32px)}.missing{height:844px;display:grid;place-items:center;color:#777;background:#eee}.errors{color:#a01916}pre{white-space:pre-wrap;font-size:12px}[hidden]{display:none!important}code{overflow-wrap:anywhere}a{color:#175d84}
  </style><header><h1>More: ${rows.length} approved Figma states</h1><p>${summary.canonicalStates} canonical state captures with matching PNG metadata. Visual PASS ${summary.visual.PASS}; FAIL ${summary.visual.FAIL}; NOT VERIFIED ${summary.visual['NOT VERIFIED']}.</p><p>Direct review records determine approval. No similarity percentage is used. Source PNGs remain unmodified.</p><input id="search" type="search" placeholder="Find node, state, or route" aria-label="Find node, state, or route"><label><input id="normalize" type="checkbox"> Normalize reference-only 32px OS strip</label><label><input id="pending" type="checkbox"> Show states pending approval</label><span id="visible"></span></header><main>${sections}</main><script>
  const states=[...document.querySelectorAll('.state')];function filter(){const query=document.querySelector('#search').value.toLowerCase();const pending=document.querySelector('#pending').checked;let shown=0;for(const state of states){state.hidden=!state.dataset.state.includes(query)||(pending&&state.dataset.reviewed==='true');if(!state.hidden)shown++;}document.querySelector('#visible').textContent=shown+' states shown';}document.querySelector('#search').addEventListener('input',filter);document.querySelector('#pending').addEventListener('change',filter);document.querySelector('#normalize').addEventListener('change',event=>document.body.classList.toggle('normalize',event.target.checked));filter();
  </script></html>`);
  const galleryPath = path.join(opts.out, 'index.html');
  fs.writeFileSync(galleryPath, fs.readFileSync(galleryPath, 'utf8').replace(/[ \t]+$/gm, '').trimEnd() + '\n');
  process.stdout.write(JSON.stringify({output: opts.out, frames: summary.frames, canonicalStates: summary.canonicalStates, visual: summary.visual, functional: summary.functional, missingOrInvalid: allErrors.length, functionalExtras: extras.length}, null, 2) + '\n');
}

main().catch((error) => { process.stderr.write(`${error.stack || error}\n`); process.exitCode = 1; });
