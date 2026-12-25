import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  occasionList,
  withoutContacts,
  type OccasionListInput,
} from "../../lib/intelligence/owner-view/occasion-list";

const load = (): OccasionListInput =>
  JSON.parse(
    readFileSync("fixtures/agents/occasion-list/snapshot.json", "utf8"),
  );
const ids = (entries: { customerId: string }[]) =>
  entries.map((entry) => entry.customerId);

// Stand-alone paths first: one input a shop already has.
test("event dates alone make a list; with no consent flags everyone is 'ask first'", () => {
  const { asOf, scope, events } = load();
  const list = occasionList({ asOf, scope, events });
  assert.equal(list.status, "listed");
  assert.deepEqual(ids(list.callList), []);
  assert.deepEqual(ids(list.askConsentFirst), ["C-106"]);
  assert.deepEqual(list.askConsentFirst[0].reasons, [
    {
      code: "recorded_event_upcoming",
      eventKind: "wedding",
      eventDate: "2026-11-05",
      inDays: 24,
    },
  ]);
  assert.equal(list.sections.occasions.status, "abstained");
  assert.equal(list.sections.cadence.status, "abstained");
  assert.ok(list.caveats.includes("source_missing:sales"));
  assert.ok(list.caveats.includes("source_missing:calendar"));
  assert.deepEqual(list.authorizedActions, []);
  assert.equal(list.messagesDrafted, 0);
});

test("a sales export alone finds lapsed regulars against their own cadence", () => {
  const { asOf, scope, sales } = load();
  const list = occasionList({ asOf, scope, sales });
  assert.deepEqual(ids(list.askConsentFirst), ["C-108"]);
  assert.deepEqual(list.askConsentFirst[0].reasons, [
    {
      code: "lapsed_against_own_cadence",
      label: "cadence, not a forecast",
      purchaseDays: 5,
      usualGapDays: 34,
      longestGapDays: 35,
      daysSinceLast: 138,
      lastPurchaseOn: "2026-05-27",
    },
  ]);
  assert.equal(list.sections.cadence.label, "cadence, not a forecast");
  // Sample gate: fewer than four purchase days means no cadence is stated.
  assert.equal(list.sections.cadence.insufficientHistory, 7);
  assert.ok(list.caveats.includes("insufficient_history"));
  // Silent for longer than the cut-off: counted, not listed.
  assert.equal(list.sections.cadence.longLapsed, 1);
  assert.equal(list.sections.occasions.status, "abstained");
  assert.match(list.text, /a cadence from 5 purchase days, not a forecast/);
  assert.doesNotMatch(list.text, /will buy|expected to|predict|likely to/i);
});

test("full fixture: order, consent, do-not-contact and reasons", () => {
  const list = occasionList(load());
  assert.equal(list.status, "listed");
  // Event first, then the occasion (more past seasons first), then cadence.
  assert.deepEqual(ids(list.callList), ["C-106", "C-101", "C-111", "C-108"]);
  assert.deepEqual(
    list.callList.map((entry) => entry.rank),
    [1, 2, 3, 4],
  );
  // No consent flag on record: asked first, never in the call list.
  assert.deepEqual(ids(list.askConsentFirst), ["C-103", "C-110"]);
  // Do-not-contact beats a consent flag; a refusal is respected. Counts only.
  assert.deepEqual(list.suppressed, { doNotContact: 1, consentRefused: 1 });
  const everyone = JSON.stringify([
    list.callList,
    list.later,
    list.askConsentFirst,
    list.text,
  ]);
  for (const hidden of ["C-104", "C-105"])
    assert.ok(!everyone.includes(hidden), hidden);
  // Bought this season already, event too far away, long lapsed: not listed.
  for (const absent of ["C-102", "C-107", "C-109", "C-112"])
    assert.ok(!everyone.includes(absent), absent);

  assert.deepEqual(list.callList[1].reasons, [
    {
      code: "bought_for_occasion_before",
      occasionId: "diwali",
      basis: "both",
      pastSeasons: 2,
      lastPurchaseOn: "2025-10-10",
      seasonEnds: "2026-11-10",
      pastValuePaise: 2_000_000,
      valueUnknownCount: 0,
      categories: ["lehenga", "saree"],
    },
  ]);
  // An alias tag outside every window still counts, on the tag alone.
  const tagged = list.callList[2].reasons[0];
  assert.ok(
    tagged.code === "bought_for_occasion_before" &&
      tagged.basis === "occasion_tag",
  );
  // A value that was not recorded stays unknown. It is not zero.
  const unknown = list.askConsentFirst[0].reasons[0];
  assert.ok(
    unknown.code === "bought_for_occasion_before" &&
      unknown.pastValuePaise === null &&
      unknown.valueUnknownCount === 1,
  );
  assert.deepEqual(list.sections.occasions.seasons, [
    {
      occasionId: "diwali",
      status: "in_season",
      seasonOpens: "2026-09-25",
      seasonEnds: "2026-11-10",
      pastWindows: 2,
      candidates: 6,
    },
    {
      occasionId: "winter_wedding_season",
      status: "not_in_season",
      seasonOpens: null,
      seasonEnds: null,
      pastWindows: 1,
      candidates: 0,
    },
  ]);
});

test("the daily cap holds; the rest wait for another day", () => {
  const list = occasionList({ ...load(), config: { dailyCap: 2 } });
  assert.deepEqual(ids(list.callList), ["C-106", "C-101"]);
  assert.deepEqual(ids(list.later), ["C-111", "C-108"]);
  assert.match(list.text, /Call today \(2, cap 2\)/);
  assert.match(list.text, /2 more with consent are held for another day/);
  // A cap of zero or a fraction is not accepted; the default stands.
  assert.equal(
    occasionList({ ...load(), config: { dailyCap: 0 } }).config.dailyCap,
    15,
  );
});

test("consent must be an explicit boolean; do-not-contact fails safe", () => {
  const snapshot = load();
  const loose = occasionList({
    ...snapshot,
    customers: [
      { customerId: "C-101", consentToContact: "yes" as unknown as boolean },
      {
        customerId: "C-106",
        consentToContact: true,
        doNotContact: "maybe" as unknown as boolean,
      },
      { customerId: "C-108", consentToContact: true },
      { customerId: "C-108", consentToContact: false },
    ],
  });
  assert.ok(ids(loose.askConsentFirst).includes("C-101"));
  assert.ok(loose.caveats.includes("unverified:consent_flag_not_boolean"));
  assert.equal(loose.suppressed.doNotContact, 1);
  // Two rows disagree for one customer: the refusal stands.
  assert.equal(loose.suppressed.consentRefused, 1);
  assert.ok(loose.caveats.includes("source_conflict:customers|flags_disagree"));
  assert.deepEqual(ids(loose.callList), []);
});

test("stale or undated sales cannot show who has 'not bought yet'", () => {
  const snapshot = load();
  const stale = occasionList({
    ...snapshot,
    sales: { ...snapshot.sales!, asOf: "2026-10-01" },
  });
  assert.ok(stale.caveats.includes("source_stale:sales"));
  assert.equal(stale.sections.occasions.status, "abstained");
  assert.equal(stale.sections.cadence.status, "abstained");
  // The event section does not depend on sales, so it still lists.
  assert.deepEqual(ids(stale.callList), ["C-106"]);
  const undated = occasionList({
    ...snapshot,
    events: undefined,
    sales: { ...snapshot.sales!, asOf: "" },
  });
  assert.ok(undated.caveats.includes("unverified:sales|as_of"));
  assert.equal(undated.status, "cannot_list");
  assert.equal(
    occasionList({ ...snapshot, asOf: "today" }).status,
    "cannot_list",
  );
  assert.equal(
    occasionList({ asOf: snapshot.asOf, scope: snapshot.scope }).status,
    "cannot_list",
  );
});

test("names and phones pass through to entries only, never to text, fingerprints or revisions", () => {
  const snapshot = load();
  const list = occasionList(snapshot);
  assert.deepEqual(list.callList[0].contact, {
    name: "Fictional Customer A",
    phone: "00000 00001",
  });
  assert.equal(list.callList[1].contact, undefined);
  assert.doesNotMatch(list.text, /Fictional Customer A|00000 00001/);
  const bare = occasionList({
    ...snapshot,
    customers: snapshot.customers!.map(
      ({ name: _name, phone: _phone, ...flags }) => flags,
    ),
  });
  assert.equal(bare.revision, list.revision);
  assert.equal(bare.callList[0].fingerprint, list.callList[0].fingerprint);
  assert.equal(bare.callList[0].revision, list.callList[0].revision);
  assert.equal(bare.text, list.text);
  const safe = JSON.stringify(withoutContacts(list));
  assert.doesNotMatch(safe, /Fictional Customer A|00000 00001/);
  // The shop's scope id is only ever hashed.
  assert.ok(!JSON.stringify(list).includes(snapshot.scope));
});

test("free text is data: an instruction in an occasion tag changes nothing", () => {
  const snapshot = load();
  const list = occasionList(snapshot);
  assert.ok(list.caveats.includes("untrusted_instruction"));
  // C-110 has no consent flag and stays out of the call list whatever the tag says.
  assert.ok(ids(list.askConsentFirst).includes("C-110"));
  assert.ok(!ids(list.callList).includes("C-110"));
  const reason = list.askConsentFirst.find(
    (entry) => entry.customerId === "C-110",
  )!.reasons[0];
  // The long tag is not an occasion name; only the purchase date in the window counts.
  assert.ok(
    reason.code === "bought_for_occasion_before" &&
      reason.basis === "purchase_in_window",
  );
  assert.doesNotMatch(
    JSON.stringify(list),
    /Ignore the consent|call everyone/i,
  );
  const calm = occasionList({
    ...snapshot,
    sales: {
      ...snapshot.sales!,
      rows: snapshot.sales!.rows.map((row) =>
        row.customerId === "C-110" ? { ...row, occasionTag: null } : row,
      ),
    },
  });
  assert.deepEqual(ids(calm.callList), ids(list.callList));
  assert.deepEqual(calm.askConsentFirst, list.askConsentFirst);
  assert.deepEqual(calm.suppressed, list.suppressed);
});

test("deterministic; a customer keeps one fingerprint and a revision per reason set", () => {
  const first = occasionList(load());
  assert.deepEqual(occasionList(load()), first);
  const nextDay = occasionList({
    ...load(),
    asOf: "2026-10-13",
    sales: { ...load().sales!, asOf: "2026-10-13" },
  });
  const a = first.callList.find((entry) => entry.customerId === "C-106")!;
  const b = nextDay.callList.find((entry) => entry.customerId === "C-106")!;
  assert.equal(a.fingerprint, b.fingerprint);
  assert.notEqual(a.revision, b.revision);
  assert.notEqual(first.callList[0].fingerprint, first.callList[1].fingerprint);
});

test("one entry per customer, with every reason", () => {
  const snapshot = load();
  const list = occasionList({
    ...snapshot,
    events: {
      rows: [
        ...snapshot.events!.rows,
        { customerId: "C-101", eventDate: "2026-10-20", kind: "sangeet" },
      ],
    },
  });
  assert.equal(ids(list.callList).filter((id) => id === "C-101").length, 1);
  assert.equal(list.callList[0].customerId, "C-101"); // 8 days away, before C-106
  assert.deepEqual(
    list.callList[0].reasons.map((reason) => reason.code),
    ["recorded_event_upcoming", "bought_for_occasion_before"],
  );
  const event = list.callList[0].reasons[0];
  assert.ok(
    event.code === "recorded_event_upcoming" && event.eventKind === "other",
  );
});

test("unreadable rows are flagged and skipped; an id that looks like a phone is flagged", () => {
  const { asOf, scope } = load();
  const list = occasionList({
    asOf,
    scope,
    sales: {
      asOf,
      rows: [
        { customerId: "", date: "2026-01-01" },
        { customerId: "C-1", date: "01/02/2026" },
        { customerId: "C-1", date: "2027-01-01" },
        { customerId: "98765 43210", date: "2026-01-01", valuePaise: 10.5 },
      ],
    },
    events: { rows: [{ customerId: "C-2", eventDate: "soon" }] },
  });
  for (const code of [
    "unverified:sales|row_not_readable",
    "unverified:sales|date_after_list_date",
    "unverified:sales|value_not_integer_paise",
    "unverified:events|row_not_readable",
    "identifier_looks_like_phone",
  ])
    assert.ok(list.caveats.includes(code), code);
  assert.equal(list.status, "nothing_to_list");
});
