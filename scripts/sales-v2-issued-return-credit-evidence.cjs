/* Consolidates actual executed captures, not registry statuses or an invented
 * certification. Run only after the named local browser suites finish. */
const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto"),
  assert = require("node:assert/strict"),
  { execFileSync } = require("node:child_process");
const qa = "/private/tmp/threadflo-sales-v2-qa",
  repo = path.resolve(__dirname, ".."),
  rows = [];
const hash = (file) =>
  crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const sources = [
  {
    folder: "t-navigation",
    file: "results.json",
    script: "sales-v2-t-navigation-browser-tests.cjs",
    route: "/sales/orders, /sales/drafts, /sales/customer-account",
  },
  {
    folder: "minimal-returns",
    file: "evidence.json",
    script: "sales-v2-minimal-return-browser-tests.cjs",
    route: "/sales/sales-returns?visit=<original-issued-visit>",
  },
  {
    folder: "minimal-returns/source",
    native: "minimal-returns",
    file: "results.json",
    script: "sales-v2-return-source-browser-tests.cjs",
    route: "/sales?visit=<original-issued-visit>&context=return",
    comparison: (state) => `minimal-returns/source/comparisons/${state}.png`,
  },
  {
    folder: "store-credit",
    file: "evidence.json",
    script: "sales-v2-store-credit-browser-tests.cjs",
    route: "/sales/customer-account or /sales?visit=<saved-visit>",
  },
  {
    folder: "issued-native",
    file: "evidence.json",
    script: "sales-v2-issued-browser-tests.cjs",
    route: "/sales?visit=<issued-visit>",
  },
  {
    folder: "checkout-recovery",
    file: "results.json",
    script: "sales-v2-checkout-recovery-browser-tests.cjs",
    route: "/sales?visit=<active-visit>&checkout=1",
  },
  {
    folder: "issued-aliases",
    file: "evidence.json",
    script: "sales-v2-issued-browser-tests.cjs",
    env: "ISSUED_ALIASES_ONLY=1 ",
    route: "/sales?visit=<issued-visit>[&context=correction]",
  },
  {
    folder: "exchange",
    nativeDir: "native",
    file: "results.json",
    script: "sales-v2-exchange-browser-tests.cjs",
    route: "/sales/sales-returns?visit=<original-issued-visit>&mode=exchange",
    comparison: (state) => `exchange/comparisons/${state}.png`,
  },
];
const steps = {
  T05: "Open actual three-order worklist; approved Customer alterations and Saved drafts links navigate to actual scoped destinations without a financial write.",
  T06: "Select actual SO2048 worklist row; inspect4ready/1Make lines and0of1 planned; Production CTA carries actual sourceOrder.",
  T07: "Follow Saved drafts from Orders; inspect two real retained sources and saved times, open/cancel rename without write, then Resume the actual retained UUID.",
  T08: "Open exactly scoped genuine single SC/SR source-account variant; View source invoice returns to original actual SI; unmatched source disables CTA; generic SC09 next-sale action remains unchanged.",
  T10: "Follow Customer alterations; actual custody-backed blouse/stage shown; row opens existing custody route, New alteration service opens existing uncommitted intake, All Sales Orders returns to worklist; empty/loading/error/foreign200 and bounded paging separately tested.",
  T26: "Open SO customer picker; empty search stays simple per latest owner instruction; searched Aditi returns two phone-distinguished real fixture contacts; staged selection only.",
  T27: "Use staged selected customer; exactly2actualreadyunits and2100 retained; one explicit Save creates only demand using original customer/source lines, not stock, a receipt or invoice.",
  M01: "Open original invoice in return context; click its actual Return goods link and verify original invoice item list.",
  M02: "Open available invoice items; review is disabled until staff adds an item.",
  M03: "Select original unit, saleable condition and Refund settlement; review remains draft-only.",
  M04: "Select original unit, not-saleable condition and Refund settlement; actual receiving location retained; review draft only.",
  M05: "Open saleable refund-due review; inspect original retained amount/location; close without posting.",
  M06: "Open held return/refund-due review; no stock availability or money receipt inferred.",
  M07: "Open genuine saved SR plus unpaid refund ledger; source card is noninteractive and original invoice retained.",
  M08: "Open genuine held SR plus unpaid refund ledger; owner approval requirement remains separate from available stock.",
  M09: "Add original item then Remove; return to Items on invoice without a write.",
  M10: "Open saleable return payout sheet; exactly four approved choices; close is draft-only.",
  M11: "Open held return payout sheet; exactly four approved choices; close is draft-only.",
  SC01: "Open original issued invoice; click actual Return goods entry without writing.",
  SC02: "Open retained original item list; Add to return reaches condition selection.",
  SC03: "Inspect selected original unit and condition choices; no refund/credit created by selection.",
  SC04: "Select saleable condition before settlement; only retained source amount shown.",
  SC05: "Open settlement sheet; choose explicit Store credit instead of refund; no financial write.",
  SC06: "Inspect saleable Store credit draft; actual customer/source/unit/location retained.",
  SC07: "Open saleable Store credit review; actual command remains unsubmitted by review.",
  SC08: "Open genuine saved SR/SC source card; follow actual customer-account link.",
  SC09: "Read genuine available credit; explicit next-sale CTA separately tested with retained-draft guard and customer scope.",
  SC10: "Open credit-eligible checkout with no receipt; no credit automatically applied.",
  SC11: "Open credit chooser; fractional paise/overavailable disabled; explicit valid amount applied to draft only.",
  SC12: "Explicitly apply source credit, then select UPI; actual remaining receipt amount shown.",
  SC13: "Open reconciliation review; credit is not consumed before explicit Issue invoice.",
  SC14: "Explicitly issue intercepted fictional invoice once; actual applied-source link appears; no duplicate generic actions.",
  SC15: "Follow applied credit to original account; genuine used/remaining allocations displayed.",
  SC16: "Re-read spent credit before applying; block application and return to unchanged checkout.",
  SC17: "Select not-saleable condition; preserve actual receiving destination and hold-for-check behavior.",
  SC18: "Open held-return settlement sheet; explicit Store credit choice only.",
  SC19: "Inspect held Store credit draft; no automatic stock availability or payout.",
  SC20: "Review held Store credit with native QC hold label and original actual payload destination.",
  SC21: "Open genuine held SR/SC source; verify original saved hold state, not current stock guess.",
  SC22: "Review full UPI invoice without selecting available credit; credit allocation remains empty.",
  SC23: "Issue same intercepted operation without using credit; credit remains unspent; actual full receipt retained.",
  I04: "Open immutable partially paid source; latest real initial split RC and original invoice balance displayed.",
  I10: "Open source after genuine later cash RC; current due updates without rewriting original invoice/price-origin.",
  I14: "Open source after final genuine RC; view complete actual receipt history separately.",
  I18: "Open Share from issued invoice; explicit Preview, Bridge, PDF and customer-share actions exercised separately, including failures.",
  I19: "Choose Preview issued invoice; render only immutable source tax/invoice values; Back returns to source.",
  I21: "Open genuine full-credit source with no issue payment; no receipt fabricated.",
  I23: "Open full-credit source with exactly one reconciled later RC; click View payment receipt and verify genuine RC reference.",
  I28: "Open combined ready/custom SO invoice; reconcile actual order/advance source, methods and one authoritative footer.",
  I29: "Open first partial SO invoice; reconcile complete paged advance ledger and recheck source/revisions before showing actual remaining advance; reject unavailable or changed snapshots without inventing a future SI reference.",
  I30: "Open last partial SO invoice; actual prior invoice/advance linkage and no duplicate footer/read hook.",
  I34: "Open actual partial-payment history, preserving real RC IDs/methods/dates and source invoice.",
  I35: "Open actual full-payment history, preserving all real receipt events/methods and original invoice.",
  I43: "Open partially paid invoice Share; current real due, explicit actions only, no automatic communication.",
  I44: "Open full-credit invoice Share; actual due/no-payment status, no invented receipt.",
  I45: "Open full-credit immutable preview; original zero received/new credit shown without reissue.",
  T22: "Attempt confirm gets known stock409; read actual current original selection/location, not a guessed zero.",
  T23: "Review actual original eligible unit; deselection disables continuation; fresh re-read rejects changed stock; explicit subset only.",
  T24: "Open actual missing-tax recovery; issue blocked, no guessed rate or false verification.",
  T25: "Use existing authorized GST editor, verify tax, then open review of unchanged two-unit invoice.",
  T31: "After explicit stock subset, original UPI2100 stays untouched; only staff's explicit received-amount edit permits one-piece review.",
  T32: "Review exact retained original stock ID/rate and explicitly edited UPI1050 before confirm.",
  T33: "Explicit confirm creates fictional source SI1132 once, only original selected stock/receipt; source one-piece/location caption.",
  T34: "Open existing tax fields; Save disabled before valid supply; actual existing editor updates verified snapshot then permits review.",
  T03: "Open original invoice in correction context; actual separately linked ADJ and corrected due; Adjustment href checked against source ID.",
  T38: "Open original source after linked ADJ and two genuine RCs; actual due11900 and immutable original invoice retained.",
  T43: "Open actual ADJ plus third11900 RC; Settled status and31900 actual money—not invented32000 received.",
  N14: "Open account-context issued source with initial split RC and20000 due; actual shared operational invoice renderer.",
  N15: "Open account-context source after cash8000 collection; due12000; immutable original price-origin retained.",
  N16: "Open account-context source after final RC; actual receipt balance, no reissue.",
  N22: "Open genuine two-unit retail source; preserve Retail sale · Cotton kurta (not one-piece or SC-only copy).",
  N29: "Open actual due12000 invoice Share; real summary and explicit actions; no communication by opening.",
  N30: "Open actual paid-retail Share; correct saved invoice/customer/2pcs/paid source; click Preview.",
  N31: "Render immutable retail record preview (not wholesale paper); source UPI/amount retained; Back to invoice tested.",
  N32: "Open original wholesale invoice from customer-source context; actual initial RC/balance; no independent account balance.",
};
for (let n = 12; n <= 17; n++)
  steps[`M${n}`] =
    `Choose actual ${["Cash", "UPI", "Bank"][(n - 12) % 3]} already-sent payout for ${n < 15 ? "saleable" : "held"} original unit; blank reference remains optional; draft only until attested confirmation.`;
for (let n = 18; n <= 23; n++)
  steps[`M${n}`] =
    `Open ${n < 21 ? "saleable" : "held"} return review with actual ${["Cash", "UPI", "Bank"][(n - 18) % 3]} payout; inspect source amount and explicit Confirm return + refund; close without posting.`;
for (let n = 24; n <= 29; n++)
  steps[`M${n}`] =
    `Read saved ${n < 27 ? "saleable" : "held"} SR and genuine event-linked ${["Cash", "UPI", "Bank"][(n - 24) % 3]} RF ledger; no mutable return-form link or fabricated source reference.`;
const differences = {
  T27: "The native aggregate thumbnail's sample3 is inconsistent with its actual2-piece order; implementation truthfully shows2 instead of inventing another unit.",
  I27: "Superseded by newer approved A corrections workflow; deliberately not reintroduced as a blocked preview.",
  I28: "Actual saved stock barcode replaces native PRD sample only when that is the genuine immutable source identity.",
  I29: "Actual complete source ledger shows ₹1,000 remaining for the next invoice; the unsaved future native example SI-0102 is not fabricated.",
  T22: "The valid-tax stock fixture truthfully labels its secondary link Review invoice tax details, rather than asserting the native example's missing-tax state; stock warning geometry and scoped recovery are compared independently.",
  SC09: "Native sample-only next-sale caption removed for the real explicit next-sale/draft-preservation action; no fake example workflow.",
};
steps.C32 =
  "Open first valid-tax stock failure; read fresh scoped availability without a reservation, then explicitly continue to approved quantity/godown recovery on the same draft.";
steps.C33 =
  "Open initial unverified tax summary; retain actual known classification/place facts and explicitly enter detailed tax recovery, without guessing a rate or issuing an invoice.";
for (const key of ["I10", "I14", "N15", "N16", "T38", "T43"])
  differences[key] =
    "The saved original wholesale price-origin is preserved; it is not replaced by native example20×630 merely because a later receipt was added.";
for (const key of ["T03", "T38", "T43"])
  differences[key] =
    (differences[key] ? differences[key] + " " : "") +
    "ADJ reference is the actual fictional saved ADJ0312 source, not the native sampleADJ2056; no app fallback invents it.";
for (const src of sources) {
  const evidence = path.join(qa, src.folder, src.file),
    packet = JSON.parse(fs.readFileSync(evidence)),
    script = path.join(repo, "scripts", src.script);
  for (const capture of packet.captures) {
    const state = capture.state || capture.name;
    if (!capture.node || !/^([MIC]|SC|T|N|X)\d{2}$/.test(state)) continue;
    const runtime = capture.path || path.join(qa, src.folder, state + ".png"),
      native = path.join(
        qa,
        src.native || src.folder,
        src.nativeDir || "figma",
        state + ".png",
      ),
      comparison = path.join(
        qa,
        src.comparison
          ? src.comparison(state)
          : `${src.folder}/${state}-comparison.png`,
      );
    for (const file of [runtime, native, comparison])
      assert(fs.existsSync(file), "Missing actual evidence " + file);
    assert(
      !rows.some((row) => row.state === state),
      "Duplicate state " + state,
    );
    rows.push({
      state,
      node: capture.node,
      nativeFrame: `https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=${capture.node.replace(":", "-")}`,
      route: capture.url || src.route,
      runtime,
      native,
      comparison,
      viewport: { width: 390, height: 844 },
      browserScript: path.join("scripts", src.script),
      command: `${src.env || ""}CHROMIUM_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' node scripts/${src.script}`,
      interaction:
        steps[state] ||
        (state.startsWith("X")
          ? "See exact captured X state and matching assertions in the dedicated exchange suite; native30 plus recovery/atomic-source edges, no merchant-data writes."
          : ""),
      remainingDifference:
        differences[state] ||
        "No additional state-specific difference recorded after unscaled visual inspection; preview-only32px Figma chrome is not application content.",
      verificationScope:
        "Local operational route with fictional intercepted HTTP; native-source visual comparison. Not hosted, all-role, merchant-data or full-system acceptance.",
      runtimeSHA256: hash(runtime),
      runtimeModifiedAt: fs.statSync(runtime).mtime.toISOString(),
      testSHA256: hash(script),
      evidencePacket: evidence,
    });
  }
}
rows.sort((a, b) =>
  a.state.localeCompare(b.state, undefined, { numeric: true }),
);
const counts = Object.fromEntries(
  ["M", "SC", "I", "T", "N", "X", "C"].map((family) => [
    family,
    rows.filter((row) => row.state.match(/^\D+/)[0] === family).length,
  ]),
);
assert.deepEqual(counts, { M: 29, SC: 23, I: 15, T: 18, N: 8, X: 30, C: 2 });
assert(rows.every((row) => row.interaction));
const result = {
  version: 1,
  generatedAt: new Date().toISOString(),
  baseCommit: execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: repo,
    encoding: "utf8",
  }).trim(),
  worktree:
    "Current uncommitted candidate; root owns tested-commit handoff. No registry status changed.",
  counts,
  states: rows,
  superseded: [{ state: "I27", node: "2475:10084", reason: differences.I27 }],
  unresolved: Object.entries(differences)
    .filter(([state]) => state !== "I27")
    .map(([state, difference]) => ({ state, difference })),
  boundaries: [
    "Actual PostgreSQL/API persistence proofs are separate from fictional browser evidence.",
    "No hosted Supabase advisor/deployment/merchant acceptance is claimed.",
    "All other unlisted approved frames remain outside this subagent's evidence map; parent must reconcile their own suites explicitly.",
  ],
};
fs.writeFileSync(
  path.join(qa, "issued-return-credit-state-matrix.json"),
  JSON.stringify(result, null, 2),
);
console.log(
  JSON.stringify({
    states: rows.length,
    counts,
    registryStatusesChanged: 0,
    output: path.join(qa, "issued-return-credit-state-matrix.json"),
  }),
);
