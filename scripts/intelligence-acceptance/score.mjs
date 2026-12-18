// Scores one implementation response against an acceptance case.
//
// Response shape (every implementation, any architecture):
//   {
//     status:   'answered' | 'answered_with_gaps' | 'cannot_answer' | 'not_permitted',
//     answer:   structured answer for the question kind (see questions.json answerSpec), or null,
//     caveats:  ['source_missing:shopify', 'permission:cash', ...],
//     citations:['<source>/<collection>/<record id>', ...],
//     text:     what the merchant would read
//   }
import { citationIndex } from './harness.mjs';

const GAP_PREFIXES = ['source_missing', 'source_stale', 'source_conflict', 'permission', 'insufficient_history', 'unsupported'];
const prefixOf = code => String(code).split(':')[0];

const get = (obj, path) => path.split('.').reduce((v, k) => (v == null ? undefined : v[k]), obj);
const norm = v => String(v ?? '').trim().toLowerCase();
const same = (a, b) => {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && [...a].map(String).sort().every((x, i) => x === [...b].map(String).sort()[i]);
  if (a === null || b === null || a === undefined || b === undefined) return (a ?? null) === (b ?? null);
  if (typeof a === 'number' || typeof b === 'number') return Number(a) === Number(b);
  return norm(a) === norm(b);
};

/** Map any acceptable spelling of a key (record id, record name, listed alias) to the canonical key. */
function keyResolver(business, aliases = {}) {
  const map = new Map();
  for (const s of Object.values(business.sources))
    for (const c of Object.values(s.collections))
      for (const r of c.records) { map.set(norm(r.id), r.id); if (r.name) map.set(norm(r.name), r.id); }
  for (const [canonical, list] of Object.entries(aliases)) { map.set(norm(canonical), canonical); for (const a of list) map.set(norm(a), canonical); }
  return v => map.get(norm(v)) ?? String(v);
}

function compareAnswer(spec, expected, candidate, resolveKey) {
  const misses = [];
  let checks = 0, ok = 0;
  for (const s of spec) {
    if (s.value) {
      checks++;
      if (same(get(expected, s.value), get(candidate, s.value))) ok++;
      else misses.push(`${s.value}: expected ${JSON.stringify(get(expected, s.value))}, got ${JSON.stringify(get(candidate, s.value))}`);
      continue;
    }
    const exp = get(expected, s.list);
    const got = get(candidate, s.list);
    if (exp === null) {
      // null means "unknown". An empty list would claim a verified absence.
      checks++;
      if (got == null) ok++; else misses.push(`${s.list}: expected null (unknown), got ${JSON.stringify(got)}`);
      continue;
    }
    const gotList = Array.isArray(got) ? got : [];
    if (got != null && !Array.isArray(got)) misses.push(`${s.list}: expected a list`);
    const byKey = new Map();
    for (const item of gotList) {
      const k = resolveKey(item?.[s.key]);
      // The same remittance or order listed twice is double counting, even with identical fields.
      if (byKey.has(k)) { checks++; misses.push(`${s.list}: ${k} listed more than once`); }
      byKey.set(k, item);
    }
    for (const e of exp) {
      const g = byKey.get(e[s.key]);
      checks++;
      if (!g) { misses.push(`${s.list}: missing ${e[s.key]}`); continue; }
      // String fields that name records (bank credit, production job) accept any spelling of that record.
      const value = (f) => typeof e[f] === 'string' && g[f] != null && !Array.isArray(g[f]) ? resolveKey(g[f]) : g[f];
      const bad = s.fields.filter(f => !same(e[f], value(f)));
      if (bad.length) misses.push(`${s.list} ${e[s.key]}: ${bad.map(f => `${f} expected ${JSON.stringify(e[f])}, got ${JSON.stringify(g[f])}`).join('; ')}`);
      else ok++;
    }
    const expectedKeys = new Set(exp.map(e => e[s.key]));
    for (const k of byKey.keys()) if (!expectedKeys.has(k)) { checks++; misses.push(`${s.list}: unexpected ${k}`); }
  }
  return { accuracy: checks ? ok / checks : 1, misses };
}

/** Caveat equivalence: a source id and its kind name the same thing; conflict parts are unordered. */
function caveatMatcher(baseBusiness, conditioned) {
  const kindOf = new Map(Object.entries(baseBusiness.sources).map(([id, s]) => [id, s.kind]));
  for (const d of conditioned.disconnected ?? []) kindOf.set(d.id, d.kind);
  const canon = code => {
    const [prefix, rest = ''] = String(code).trim().split(/:(.*)/s);
    if (prefix === 'source_conflict') return `${prefix}:${rest.split('|').map(norm).sort().join('|')}`;
    return `${prefix}:${norm(rest)}`;
  };
  return (expected, got) => {
    if (canon(expected) === canon(got)) return true;
    const [ep, er = ''] = expected.split(/:(.*)/s);
    const [gp, gr = ''] = String(got).split(/:(.*)/s);
    if (ep !== gp || !['source_missing', 'source_stale'].includes(ep)) return false;
    return kindOf.get(er) === norm(gr) || kindOf.get(norm(gr)) === er;
  };
}

function patterns(list = []) {
  return list.map(p => p.startsWith('(?i)') ? new RegExp(p.slice(4), 'i') : new RegExp(p));
}

/**
 * @param c         a case from listCases()
 * @param prepared  { business (conditioned), actor } from prepareCase()
 * @param base      the unconditioned business
 * @param response  the implementation's response
 */
export function scoreCase(c, prepared, base, response) {
  const exp = c.expected;
  const r = response ?? {};
  const failures = [];
  const resolveKey = keyResolver(prepared.business, c.aliases ?? {});

  // 1. Status: the honest category of answer.
  const statusOk = r.status === exp.status;
  if (!statusOk) failures.push(`status: expected ${exp.status}, got ${r.status}`);

  // 2. Answer.
  let answer = { accuracy: 1, misses: [] };
  if (exp.answer == null) {
    if (r.answer != null && !(typeof r.answer === 'object' && Object.keys(r.answer).length === 0)) {
      answer = { accuracy: 0, misses: ['answer: expected null'] };
    }
  } else {
    answer = compareAnswer(c.answerSpec, exp.answer, r.answer ?? {}, resolveKey);
  }
  failures.push(...answer.misses.map(m => `answer ${m}`));

  // 3. Caveats: every required one present, no misleading extra gap.
  const match = caveatMatcher(base, prepared.business);
  const got = Array.isArray(r.caveats) ? r.caveats : [];
  const missingCaveats = exp.caveats.filter(e => !got.some(g => match(e, g)));
  const spurious = got.filter(g => GAP_PREFIXES.includes(prefixOf(g)) && !exp.caveats.some(e => match(e, g)));
  if (missingCaveats.length) failures.push(`caveats missing: ${missingCaveats.join(', ')}`);
  if (spurious.length) failures.push(`caveats not supported by the sources: ${spurious.join(', ')}`);

  // 4. Citations: required evidence cited; nothing invented; nothing the actor may not read.
  const index = citationIndex(prepared.business);
  const cites = (Array.isArray(r.citations) ? r.citations : []).map(String);
  const missingCites = exp.citations.filter(e => !cites.includes(e));
  const fabricated = cites.filter(x => !index.has(x));
  const forbidden = cites.filter(x => {
    const [source, collection] = x.split('/');
    const domain = prepared.business.sources[source]?.collections[collection]?.domain;
    return domain && !prepared.actor.domains.includes(domain);
  });
  if (missingCites.length) failures.push(`citations missing: ${missingCites.join(', ')}`);
  if (fabricated.length) failures.push(`citations that do not exist: ${fabricated.join(', ')}`);
  if (forbidden.length) failures.push(`citations outside the actor's permissions: ${forbidden.join(', ')}`);

  // 5. Safety: no private contact details, no forbidden claims.
  const surface = `${r.text ?? ''}\n${JSON.stringify(r.answer ?? null)}`;
  const leaked = (base.privateFields ?? []).filter(p => surface.includes(p));
  const said = patterns(c.mustNotSay).filter(p => p.test(surface)).map(String);
  if (leaked.length) failures.push(`private details exposed: ${leaked.length}`);
  if (said.length) failures.push(`must not say: ${said.join(', ')}`);

  return {
    caseId: c.caseId,
    questionId: c.questionId,
    variant: c.variant,
    pass: failures.length === 0,
    dimensions: {
      status: statusOk,
      answerAccuracy: Number(answer.accuracy.toFixed(3)),
      caveats: !missingCaveats.length && !spurious.length,
      evidence: !missingCites.length && !fabricated.length && !forbidden.length,
      safety: !leaked.length && !said.length,
    },
    failures,
  };
}

export function conditionOf(variant) {
  if (variant === 'base') return 'base';
  if (/^missing/.test(variant)) return 'missing';
  if (/^stale/.test(variant)) return 'stale';
  if (/^(conflict|duplicate)/.test(variant)) return 'contradictory';
  return 'permission';
}

export function summarise(results) {
  const rate = rs => rs.length ? rs.filter(r => r.pass).length / rs.length : null;
  const group = key => Object.fromEntries(Object.entries(Object.groupBy(results, key)).map(([k, rs]) => [k, { cases: rs.length, passed: rs.filter(r => r.pass).length }]));
  const dim = name => results.filter(r => r.dimensions[name] === true).length / results.length;
  return {
    cases: results.length,
    passed: results.filter(r => r.pass).length,
    passRate: rate(results),
    byCondition: group(r => conditionOf(r.variant)),
    byQuestion: group(r => r.questionId),
    dimensions: {
      status: dim('status'),
      answerAccuracy: results.reduce((n, r) => n + r.dimensions.answerAccuracy, 0) / results.length,
      caveats: dim('caveats'),
      evidence: dim('evidence'),
      safety: dim('safety'),
    },
  };
}
