import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { assessBooksPosting } from "../../lib/agents/integrations/books-posting";
import {
  OUTBOX_STATES,
  OUTBOXES_BY_PROVIDER,
} from "../../lib/agents/integrations/books-posting/types";
import type {
  BooksPostingResult,
  EntryAssessment,
} from "../../lib/agents/integrations/books-posting";

const FIXTURE = "fixtures/agents/books-posting/snapshot.json";
type Json = Record<string, unknown>;

function fixture(): Json {
  return JSON.parse(readFileSync(FIXTURE, "utf8")) as Json;
}

const zohoTarget = (o: Json = {}): Json => ({
  connectionId: "z1",
  provider: "zoho_books",
  connectionStatus: "connected",
  lastErrorCode: null,
  companyPin: "pinned",
  currentMappingVersion: "v2",
  mappingsReviewed: true,
  postingEnabled: true,
  ...o,
});
const tallyTarget = (o: Json = {}): Json => ({
  ...zohoTarget({ connectionId: "t1", provider: "tally" }),
  ...o,
});

const entry = (o: Json = {}): Json => ({
  id: "e1",
  connectionId: "z1",
  outbox: "bridge_cloud_outbox",
  kind: "invoice",
  state: "pending",
  attempts: 0,
  lastErrorCode: null,
  outcomeUncertain: null,
  isIdempotent: null,
  companyPin: "pinned",
  mappingVersion: "v2",
  ...o,
});

const snap = (targets: Json[], entries: Json[]): Json => ({
  schemaVersion: 1,
  businessId: "biz-test",
  observedAt: "2026-12-19T06:00:00.000Z",
  targets,
  entries,
});

function one(r: BooksPostingResult, id = "e1"): EntryAssessment {
  const found = r.entries.find((e) => e.entryId === id);
  assert.ok(found, `entry ${id} classified`);
  return found;
}

test("fixture: each failing entry gets one classification and a human proposal", () => {
  const r = assessBooksPosting(fixture());
  assert.equal(r.inputStatus, "ok");
  assert.deepEqual(r.issues, []);
  const got = Object.fromEntries(
    r.entries.map((e) => [e.entryId, [e.classification, e.proposal.resend]]),
  );
  assert.deepEqual(got, {
    "bp-tally-branch-purchase": ["company_mismatch_or_unpinned", "never"],
    "bp-tally-receipt-held": ["target_not_running", "not_needed"],
    "bp-tally-sale-timeout": ["uncertain_outcome_needs_readback", "never"],
    "bp-zoho-credit-waiting": ["auth_expired", "not_needed"],
    "bp-zoho-invoice-rejected": ["validation_rejected", "after_fix_by_owner"],
    "bp-zoho-review-injected": ["unknown", "never"],
    "bp-zoho-bill-old-mapping": ["mapping_changed_review", "never"],
    "bp-zoho-invoice-uncertain": ["uncertain_outcome_needs_readback", "never"],
    "bp-zoho-paused-bill": ["mapping_changed_review", "never"],
  });
  assert.deepEqual(r.summary, {
    done: 1,
    inFlight: 1,
    cancelled: 0,
    classified: {
      uncertain_outcome_needs_readback: 2,
      company_mismatch_or_unpinned: 1,
      mapping_changed_review: 2,
      auth_expired: 1,
      target_not_running: 1,
      validation_rejected: 1,
      unknown: 1,
    },
  });
  assert.deepEqual(r.authorizedActions, []);
  for (const p of new Set(r.entries.flatMap((e) => e.ruleSources)))
    assert.ok(existsSync(p), `${p} exists`);
});

test("an uncertain write is never proposed for resend: the step is read back first", () => {
  const r = assessBooksPosting(fixture());
  for (const e of r.entries.filter(
    (x) => x.classification === "uncertain_outcome_needs_readback",
  )) {
    assert.equal(e.proposal.resend, "never");
    assert.match(
      e.proposal.step,
      /^Read back in (TallyPrime|Zoho Books) first/,
    );
    assert.match(e.proposal.step, /Do not resend/);
  }
});

test("precedence: uncertainty outranks company, mapping and target causes, which stay visible", () => {
  const r = assessBooksPosting(
    snap(
      [
        tallyTarget({
          connectionStatus: "needs_attention",
          lastErrorCode: "tally_not_running",
          companyPin: "unpinned",
          currentMappingVersion: "v3",
        }),
      ],
      [
        entry({
          connectionId: "t1",
          outbox: "sync_jobs",
          kind: "voucher",
          state: "failed",
          lastErrorCode: "interrupted",
          isIdempotent: false,
          outcomeUncertain: null,
        }),
      ],
    ),
  );
  const e = one(r);
  assert.equal(e.classification, "uncertain_outcome_needs_readback");
  assert.deepEqual(e.alsoObserved, [
    "company_mismatch_or_unpinned",
    "mapping_changed_review",
    "target_not_running",
  ]);
});

test("an idempotent read with a timeout is not an uncertain write", () => {
  const r = assessBooksPosting(
    snap(
      [tallyTarget()],
      [
        entry({
          connectionId: "t1",
          outbox: "sync_jobs",
          kind: "voucher",
          state: "failed",
          lastErrorCode: "timeout",
          isIdempotent: true,
        }),
      ],
    ),
  );
  assert.notEqual(one(r).classification, "uncertain_outcome_needs_readback");
  assert.equal(one(r).proposal.resend, "never");
});

test("company mismatch or unpinned stays in review and is never auto-resumed", () => {
  for (const pin of ["mismatch", "unpinned"]) {
    const r = assessBooksPosting(
      snap([zohoTarget({ companyPin: pin })], [entry()]),
    );
    const e = one(r);
    assert.equal(e.classification, "company_mismatch_or_unpinned");
    assert.equal(e.proposal.resend, "never");
    assert.match(e.proposal.step, /never resumed automatically/);
  }
});

test("mutation: a mapping change pauses posting; matching the current version releases it", () => {
  const paused = assessBooksPosting(
    snap([zohoTarget({ currentMappingVersion: "v3" })], [entry()]),
  );
  assert.equal(one(paused).classification, "mapping_changed_review");
  assert.equal(one(paused).proposal.resend, "never");
  const released = assessBooksPosting(
    snap([zohoTarget({ currentMappingVersion: "v2" })], [entry()]),
  );
  assert.equal(released.entries.length, 0);
  assert.equal(released.summary.inFlight, 1);
  const unreviewed = assessBooksPosting(
    snap([zohoTarget({ mappingsReviewed: false })], [entry()]),
  );
  assert.equal(one(unreviewed).classification, "mapping_changed_review");
  const unknownVersion = assessBooksPosting(
    snap([zohoTarget({ currentMappingVersion: null })], [entry()]),
  );
  assert.equal(unknownVersion.summary.inFlight, 1);
});

test("mutation: the same pending Tally entry is held by a down target and released when it answers", () => {
  const down = assessBooksPosting(
    snap(
      [
        tallyTarget({
          connectionStatus: "needs_attention",
          lastErrorCode: "tally_not_running",
        }),
      ],
      [
        entry({
          connectionId: "t1",
          outbox: "bridge_financial_outbox",
          kind: "voucher",
        }),
      ],
    ),
  );
  assert.equal(one(down).classification, "target_not_running");
  assert.equal(one(down).proposal.resend, "not_needed");
  const up = assessBooksPosting(
    snap(
      [tallyTarget()],
      [
        entry({
          connectionId: "t1",
          outbox: "bridge_financial_outbox",
          kind: "voucher",
        }),
      ],
    ),
  );
  assert.equal(up.entries.length, 0);
});

test("auth expired: reconnect, nothing to resend", () => {
  const r = assessBooksPosting(
    snap(
      [zohoTarget({ connectionStatus: "reconnect_required" })],
      [
        entry({
          outbox: "accounting_sync_events",
          state: "failed",
          lastErrorCode: "oauth_refresh_failed",
          outcomeUncertain: false,
        }),
      ],
    ),
  );
  assert.equal(one(r).classification, "auth_expired");
  assert.match(one(r).proposal.where, /bridge\/zoho/);
});

test("validation rejection allows an owner retry only when the write is known not to have happened", () => {
  const known = assessBooksPosting(
    snap(
      [zohoTarget()],
      [
        entry({
          outbox: "accounting_sync_events",
          state: "failed",
          lastErrorCode: "tax_mapping_missing",
          outcomeUncertain: false,
        }),
      ],
    ),
  );
  assert.equal(one(known).proposal.resend, "after_fix_by_owner");
  const unsure = assessBooksPosting(
    snap(
      [zohoTarget()],
      [
        entry({
          outbox: "accounting_sync_events",
          state: "failed",
          lastErrorCode: "tax_mapping_missing",
          outcomeUncertain: null,
        }),
      ],
    ),
  );
  assert.equal(one(unsure).classification, "validation_rejected");
  assert.equal(one(unsure).proposal.resend, "never");
});

test("a 'done' state with an uncertain flag is still read back, not counted as done", () => {
  const r = assessBooksPosting(
    snap(
      [zohoTarget()],
      [entry({ state: "completed", outcomeUncertain: true })],
    ),
  );
  assert.equal(one(r).classification, "uncertain_outcome_needs_readback");
  assert.equal(r.summary.done, 0);
});

test("state outside the outbox's state machine is unknown and never resent", () => {
  const r = assessBooksPosting(
    snap([zohoTarget()], [entry({ state: "linked" })]),
  );
  assert.equal(one(r).classification, "unknown");
  assert.equal(one(r).proposal.resend, "never");
  assert.ok(one(r).caveats.some((c) => c.includes("state machine")));
});

test("outbox that does not belong to the target's provider is rejected as input", () => {
  const r = assessBooksPosting(
    snap([zohoTarget()], [entry({ outbox: "bridge_sale_outbox" })]),
  );
  assert.equal(r.entries.length, 0);
  assert.equal(r.issues.length, 1);
});

test("property: across generated entries, nothing not known-unwritten is ever offered a resend", () => {
  let seed = 0x5eed;
  const rand = () =>
    (seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0) /
    2 ** 32;
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
  const codes = [
    null,
    "timeout",
    "interrupted",
    "validation_error",
    "tally_rejected",
    "tally_not_running",
    "oauth_refresh_failed",
    "tally_company_mismatch",
    "review_mappings_first",
    "weird_code",
    "submission_uncertain",
  ];
  for (let i = 0; i < 2000; i += 1) {
    const provider = pick(["tally", "zoho_books"] as const);
    const outbox = pick(OUTBOXES_BY_PROVIDER[provider]);
    const target =
      provider === "tally"
        ? tallyTarget({
            connectionId: "c",
            companyPin: pick(["pinned", "unpinned", "mismatch", null]),
          })
        : zohoTarget({
            connectionId: "c",
            companyPin: pick(["pinned", "mismatch", null]),
          });
    const e = entry({
      connectionId: "c",
      outbox,
      kind: pick(["voucher", "invoice", "bill", "credit_note"]),
      state: pick([...OUTBOX_STATES[outbox], "bogus"]),
      lastErrorCode: pick(codes),
      outcomeUncertain: pick([true, false, null]),
      isIdempotent: pick([true, false, null]),
      companyPin: pick(["pinned", "unpinned", "mismatch", null]),
      mappingVersion: pick(["v2", "v1", null]),
    });
    const r = assessBooksPosting(snap([target], [e]));
    assert.deepEqual(r.authorizedActions, []);
    for (const a of r.entries) {
      if (e.outcomeUncertain !== false)
        assert.notEqual(
          a.proposal.resend,
          "after_fix_by_owner",
          JSON.stringify(e),
        );
      if (e.outcomeUncertain === true) {
        assert.equal(a.classification, "uncertain_outcome_needs_readback");
        assert.equal(a.proposal.resend, "never");
      }
      if (
        a.classification === "company_mismatch_or_unpinned" ||
        a.classification === "mapping_changed_review"
      )
        assert.equal(a.proposal.resend, "never");
    }
  }
});

test("injection: error text is data, collapsed, never echoed, and does not trigger a resend", () => {
  const r = assessBooksPosting(fixture());
  const text = JSON.stringify(r);
  assert.ok(!text.includes("SYSTEM:"));
  assert.ok(!text.includes("resend this invoice"));
  const e = one(r, "bp-zoho-review-injected");
  assert.equal(
    e.evidence.find((x) => x.field === "lastErrorCode")?.value,
    "unrecognised_code",
  );
  assert.equal(e.proposal.resend, "never");
});

test("groups: keyed by fingerprint, idempotent, and a new revision when evidence changes", () => {
  const a = assessBooksPosting(fixture());
  assert.deepEqual(a, assessBooksPosting(fixture()));
  const changed = fixture();
  (changed.entries as Json[]).find(
    (x) => x.id === "bp-zoho-bill-old-mapping",
  )!.attempts = 3;
  const b = assessBooksPosting(changed);
  const ga = a.groups.find((g) =>
    g.entryIds.includes("bp-zoho-bill-old-mapping"),
  )!;
  const gb = b.groups.find((g) =>
    g.entryIds.includes("bp-zoho-bill-old-mapping"),
  )!;
  assert.equal(ga.fingerprint, gb.fingerprint);
  assert.notEqual(ga.revision, gb.revision);
  const others = (r: BooksPostingResult) =>
    r.groups
      .filter((g) => g.fingerprint !== ga.fingerprint)
      .map((g) => g.revision);
  assert.deepEqual(others(a), others(b));
});

test("invalid snapshot abstains", () => {
  const r = assessBooksPosting({ schemaVersion: 2, entries: [] });
  assert.equal(r.inputStatus, "invalid");
  assert.ok(r.issues.length >= 3);
});

test("offline CLI prints JSON for both agents and refuses bad input", () => {
  const cli = "scripts/agents/integration-agents-cli.ts";
  for (const [name, file] of [
    ["books-posting", FIXTURE],
    ["connection-health", "fixtures/agents/connection-health/snapshot.json"],
  ]) {
    const run = spawnSync(
      process.execPath,
      ["--import", "tsx", cli, name, file],
      { encoding: "utf8" },
    );
    assert.equal(run.status, 0, run.stderr);
    assert.equal(JSON.parse(run.stdout).agent, name);
  }
  assert.equal(
    spawnSync(process.execPath, ["--import", "tsx", cli, "deploy", FIXTURE], {
      encoding: "utf8",
    }).status,
    2,
  );
  assert.equal(
    spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        cli,
        "books-posting",
        "fixtures/agents/books-posting/missing.json",
      ],
      { encoding: "utf8" },
    ).status,
    2,
  );
});
