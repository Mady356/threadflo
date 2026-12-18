import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { NextRequest } from "next/server";
import { GET } from "../app/api/internal/living-map/sessions/route";
import { projectComponentRegistry } from "../lib/living-map/component-workspace";
import { clientPrincipal, sessionAccess, sessionCommand } from "../lib/living-map/scoped-session-service";
import { SharedKnowledge, type InboxItem, type InboxSection } from "../lib/living-map/shared-knowledge";
import { WorkspaceStore } from "../scripts/engineering-control-plane/phase4/state.mjs";

test("inbox filters membership and status before paging, including quiet sessions and tied timestamps", t => {
  const ledger = new SharedKnowledge(":memory:");
  const goals = new WorkspaceStore(":memory:");
  t.after(() => { ledger.close(); goals.close(); });
  const founder = { id: randomUUID(), founder: true };
  const cofounder = { id: randomUUID(), founder: true };
  const allowed = (session: NonNullable<ReturnType<typeof ledger.session>>) => sessionAccess(session, founder);
  const registry = projectComponentRegistry(null, () => null);
  const components = ["module:purchase"];
  const session = randomUUID();
  const command = (action: string, input: object) => sessionCommand(ledger, goals, founder, registry,
    { action, key: randomUUID(), session, version: ledger.session(session)?.version, input });
  command("create", { title: "Receive stock", objective: "Check the recorded receipt.", components, writable: components });
  const approval = randomUUID();
  command("propose", { id: approval, components, text: "Keep the missing two pending.", rationale: "Synthetic evidence." });
  command("submit_decision", { id: approval, version: 1 });
  const base = ledger.session(session)!;
  const request = ledger.decision(approval)!;
  const newer = new Date(Date.parse(base.updated) + 1000).toISOString();
  const expected = [approval];
  const active = [session];
  // Twelve newer drafts also keep this request out of the original per-session preview.
  for (let i = 0; i < 12; i++) ledger.saveDecision({ ...request, id: randomUUID(), status: "draft", updated: newer });
  for (let i = 0; i < 63; i++) {
    const id = randomUUID();
    const privateThread = i >= 21;
    const status = i === 0 ? "archived" : i === 1 ? "paused" : "active";
    ledger.saveSession({ ...base, id, status, updated: newer, creator: cofounder.id,
      participants: privateThread ? [] : [founder.id] });
    const decision = { ...request, id: randomUUID(), sessionId: id, updated: i > 10 ? newer : "",
      created: i === 10 ? newer : "" };
    ledger.saveDecision(decision);
    if (!privateThread && status === "active") active.push(id);
    if (!privateThread && status !== "archived") expected.push(decision.id);
  }
  assert.ok(!ledger.sessions().some(item => item.id === session));
  assert.ok(!ledger.decisions(session).slice(0, 12).some(item => item.id === approval));
  function pages(section: InboxSection) {
    const items: InboxItem[] = [];
    let page = ledger.founderInbox(section, allowed);
    while (true) {
      assert.ok(items.length < 70, "cursor must advance");
      items.push(...page.items);
      if (!page.next) break;
      page = ledger.founderInbox(section, allowed, page.next);
    }
    return items;
  }
  const requests = pages("approvals");
  assert.deepEqual(requests.map(item => item.id).sort(), expected.sort());
  assert.deepEqual(pages("threads").map(item => item.id).sort(), active.sort());
  assert.equal(requests.filter(item => item.paused).length, 1);
  assert.equal(requests.filter(item => item.at === null).length, 9);
  assert.equal(requests.at(-1)?.at, null);
  assert.deepEqual(requests.find(item => item.id === approval), { id: approval, session, components, title: request.text,
    kind: "decision", paused: false, fixture: false, at: Date.parse(request.updated) });
  const after = ledger.founderInbox("approvals", allowed).next!;
  assert.deepEqual(ledger.founderInbox("approvals", () => false, after), { items: [], next: null });
  ledger.saveDecision({ ...request, version: request.version + 1, status: "sync_pending" });
  assert.ok(!pages("approvals").some(item => item.id === approval));
});

test("valid scoped clients cannot browse either founder queue", async t => {
  const origin = "http://127.0.0.1:3777";
  const key = randomBytes(32).toString("base64url");
  const grant = { id: "client:purchase", read: ["module:purchase"], write: [], session: randomUUID(),
    expires: new Date(Date.now() + 60_000).toISOString(), sha256: createHash("sha256").update(key).digest("hex") };
  const previous = process.env;
  t.after(() => { process.env = previous; });
  process.env = { ...previous, THREADFLO_SCOPED_CLIENTS: JSON.stringify([grant]), SATVASEEKR_APP_ENV: "development",
    THREADFLO_ENGINEERING_ORIGIN: origin, THREADFLO_ENGINEERING_STATE_DIR: "unused", VERCEL: "", VERCEL_ENV: "" };
  const authorization = "Bearer " + key;
  assert.equal(clientPrincipal(authorization)?.session, grant.session);
  for (const section of ["threads", "approvals"]) {
    const response = await GET(new NextRequest(origin + "/api/internal/living-map/sessions?inbox=" + section,
      { headers: { authorization, host: new URL(origin).host } }));
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "not_found" });
  }
});
