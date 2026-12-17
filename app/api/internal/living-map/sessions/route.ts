import { NextRequest, NextResponse } from "next/server";
import { requireControlRoomFounder } from "@/lib/observability/engineering-access";
import { requireLocalEngineering, withKnowledge, type LedgerMode } from "@/lib/living-map/knowledge-ledger";
import { engineeringResponseHeaders as headers, readEngineeringCommand, sameOriginEngineeringCommand } from "@/lib/observability/engineering-http";
import { engineeringTransition } from "@/lib/living-map/engineering-transition";
import { updateBrainIndex, verifySessionDecisions } from "@/lib/living-map/session-decision-verification";
import { componentRegistry } from "@/lib/living-map/component-workspace-server";
import type { DecisionHistoryCursor, InboxPage } from "@/lib/living-map/shared-knowledge";
import { summarizeDecision, type DecisionHistory } from "@/lib/living-map/scoped-session";
import { component, id, invalid, object, revision, short, version } from "@/lib/living-map/scoped-session-schema";
import { brainStatus, clientPrincipal, componentKnowledge, indexedDecisions, contextChanges, handoffNotes, sessionAccess, sessionCommand, sessionFor, sessionView, synchronizeDecision,
  type KnowledgeActor } from "@/lib/living-map/scoped-session-service";
import { currentBaseline } from "@/scripts/engineering-control-plane/phase4/baseline.mjs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const reply = (value: unknown, status = 200) => NextResponse.json(value, { headers, status });
const errors: Record<string, number> = {
  invalid_command: 400, invalid_note: 400, not_found: 404, scope_denied: 403, origin_denied: 403, approval_required: 403,
  session_conflict: 409, note_conflict: 409, decision_changed: 409, decision_conflict: 409, idempotency_conflict: 409,
  invalid_transition: 409, scope_unsupported: 409, engineering_local_only: 409, brain_local_only: 409, ledger_too_large: 503, ledger_key_mismatch: 503, brain_refresh_conflict: 409, brain_connector_unconfigured: 503, brain_sign_in_required: 503, brain_permission_denied: 503, brain_temporarily_unavailable: 503, revalidation_required: 409, baseline_not_approved: 409, baseline_configuration_required: 503,
};
function fail(error: unknown) {
  const code = error instanceof Error && Object.hasOwn(errors, error.message) ? error.message : "knowledge_unavailable";
  return reply({ error: code }, errors[code] ?? 503);
}

function historyCursor(value: string): DecisionHistoryCursor | undefined {
  if (value === "first") return undefined;
  if (!/^[\w-]{1,120}$/.test(value)) return invalid();
  let decoded: unknown;
  try { decoded = JSON.parse(Buffer.from(value, "base64url").toString("utf8")); }
  catch { return invalid(); }
  const cursor = object(decoded, ["id", "at"]);
  if (cursor.at !== null && (typeof cursor.at !== "number" || !Number.isSafeInteger(cursor.at))) return invalid();
  return { id: id(cursor.id), at: cursor.at };
}

async function actorFor(req: NextRequest, write: boolean): Promise<(KnowledgeActor & { mode: LedgerMode }) | null> {
  if (req.headers.has("authorization")) {
    const origin = process.env.THREADFLO_ENGINEERING_ORIGIN;
    if (!origin || !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(origin) || req.headers.get("host") !== new URL(origin).host ||
        req.headers.has("origin") || process.env.SATVASEEKR_APP_ENV !== "development" || process.env.VERCEL || process.env.VERCEL_ENV ||
        !process.env.THREADFLO_ENGINEERING_STATE_DIR) return null;
    const client = clientPrincipal(req.headers.get("authorization"));
    return client && { ...client, mode: "local" };
  }
  const founder = await requireControlRoomFounder();
  if (!founder) return null;
  if (write && !sameOriginEngineeringCommand(req, founder.origin)) throw new Error("origin_denied");
  return { id: founder.id, founder: true, mode: founder.mode };
}

// Hosted mode holds one ledger lock per write. Brain calls go over the network, so
// they stay on the local Control Room until they run outside that lock. Scope
// changes stay local too: hosted mode cannot see engineering handoffs.
function hostedCommand(body: Record<string, unknown>) {
  if (["refresh_brain", "sync", "authorize_brain_write"].includes(String(body.action))) throw new Error("brain_local_only");
  if (body.action === "edit" && body.input && typeof body.input === "object" &&
      ["components", "writable", "participants"].some(field => Object.hasOwn(body.input as object, field)))
    throw new Error("engineering_local_only");
}

export async function GET(req: NextRequest) {
  try {
    const actor = await actorFor(req, false);
    if (!actor) return reply({ error: "not_found" }, 404);
    const params = req.nextUrl.searchParams;
    const history = params.get("history");
    const keys = [...params.keys()];
    const inbox = params.get("inbox");
    if (inbox !== null) {
      if (!actor.founder) return reply({ error: "not_found" }, 404);
      if ((inbox !== "approvals" && inbox !== "threads") || new Set(keys).size !== keys.length ||
          keys.some(key => key !== "inbox" && key !== "after")) return invalid();
      const after = historyCursor(params.get("after") ?? "first");
      return await withKnowledge(actor.mode, false, store => {
        const page = store.founderInbox(inbox, session => sessionAccess(session, actor), after);
        return reply({ viewer: actor.id, items: page.items,
          next: page.next ? Buffer.from(JSON.stringify(page.next)).toString("base64url") : null,
        } satisfies InboxPage);
      });
    }
    const allowed = history === null ? ["session", "component", "componentDetail"] : ["history", "component"];
    if (keys.some(key => !allowed.includes(key)) || new Set(keys).size !== keys.length ||
        (history === null && keys.length > 1)) return invalid();
    const target = params.has("session") ? id(params.get("session")) : undefined;
    const node = params.has("component") ? component(params.get("component")) : undefined;
    if (node && !actor.founder && !actor.read?.includes(node)) throw new Error("not_found");
    const detail = params.has("componentDetail") ? component(params.get("componentDetail")) : undefined;
    const after = history === null ? undefined : historyCursor(history);
    return await withKnowledge(actor.mode, false, (store, goals) => {
      if (history !== null) {
        const page = store.decisionHistory(session => sessionAccess(session, actor), actor.session, node, after);
        return reply({
          decisions: page.decisions.map(summarizeDecision),
          next: page.next ? Buffer.from(JSON.stringify(page.next)).toString("base64url") : null,
        } satisfies DecisionHistory);
      }
      if (detail) return reply(componentKnowledge(store, goals, actor, componentRegistry(), detail));
      if (target) {
        const session = sessionFor(store, actor, target);
        return reply(sessionView(store, goals, actor, session, componentRegistry()));
      }
      const sessions = (actor.session ? [store.session(actor.session)] : store.sessions(node))
        .flatMap(session => session && sessionAccess(session, actor) && (!node || session.components.includes(node)) ? [session] : []);
      const decisions = sessions.flatMap(session => store.decisions(session.id).slice(0, 12)).slice(0, 40);
      // A bearer credential pinned to a session cannot browse the component catalog outside that session.
      const catalogScope = actor.session ? sessions.flatMap(item => item.components) : actor.read;
      const scope = node ? (catalogScope && !catalogScope.includes(node) ? [] : [node]) : catalogScope;
      return reply({ brain: brainStatus(store), indexed: indexedDecisions(store, scope),
        ...(node && { outputs: store.recentOutputs(node, session => sessionAccess(session, actor), actor.session) }),
        sessions: sessions.map(({ id, title, objective, components, status, updated, writable }) => ({ id, title, objective, components, status, updated, writable })),
        decisions: decisions.map(summarizeDecision) });
    });
  } catch (error) { return fail(error); }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await actorFor(req, true);
    if (!actor) return reply({ error: "not_found" }, 404);
    if (!req.headers.get("content-type")?.startsWith("application/json")) return invalid();
    const body = object(await readEngineeringCommand(req, 32 * 1024), ["key", "action", "session", "version", "input"]);
    const key = id(body.key);
    if (actor.mode === "hosted") hostedCommand(body);
    if (body.action === "refresh_brain" && body.session === undefined) {
      if (!actor.founder) throw new Error("scope_denied");
      object(body.input ?? {}, []);
      return await withKnowledge(actor.mode, true, async store => {
        await updateBrainIndex(store);
        return reply({ brain: brainStatus(store) });
      });
    }
    const sessionId = id(body.session);
    const registry = componentRegistry();
    return await withKnowledge(actor.mode, true, async (store, goals, root) => {
      if (body.action === "refresh_brain") {
        if (!actor.founder) throw new Error("scope_denied");
        object(body.input ?? {}, []);
        sessionFor(store, actor, sessionId);
        await updateBrainIndex(store);
        return reply(sessionView(store, goals, actor, sessionFor(store, actor, sessionId), registry));
      }
      if (body.action === "preview_transition" || body.action === "approve_transition") {
        if (!actor.founder) throw new Error("scope_denied");
        requireLocalEngineering(actor.mode);
        const session = sessionFor(store, actor, sessionId);
        const input = object(body.input, ["handoff", "finding", "digest"]);
        const handoff = id(input.handoff);
        const finding = short(input.finding, 16);
        const approval = body.action === "approve_transition";
        const reviewedDigest = approval ? revision(input.digest) : null;
        const suppliedVersion = version(body.version);
        const linked = goals.knowledgeHandoff(handoff);
        if (!linked || linked.session !== sessionId) throw new Error("scope_unsupported");
        const command = { action: "submit", key, objective: goals.viewWorkspace(handoff).objective,
          origin: {}, reviewedDigest, handoff, suppliedVersion };
        // Origination references come from the governed registry, never a caller-supplied path.
        const { preview, baseline, origin, knowledge } = engineeringTransition(goals, session, handoff, finding);
        command.origin = { id: origin.id, kind: origin.kind, digest: origin.digest, revision: origin.revision };
        const prior = approval ? goals.commandReceipt(actor.id, command) : null;
        if (prior) return reply({ goalId: prior });
        if (suppliedVersion !== session.version || contextChanges(store, session, registry).length ||
            (approval && preview.digest !== reviewedDigest)) throw new Error("revalidation_required");
        if (!approval) return reply({ transition: preview });
        try { await verifySessionDecisions(store, root, session.pinned); }
        catch { throw new Error("decision_changed"); }
        const goalId = goals.dispatch(actor.id, command, baseline, { ...origin, observation: null },
          { ...knowledge, transition: { source: handoff, checks: preview.checks } });
        return reply({ goalId });
      }
      if (body.action === "handoff") {
        object(body.input ?? {}, []);
        if (!actor.founder) throw new Error("scope_denied");
        requireLocalEngineering(actor.mode);
        const session = sessionFor(store, actor, sessionId);
        const requestVersion = version(body.version);
        const command = { action: "submit", key, objective: session.objective, session: sessionId, contextVersion: requestVersion };
        const prior = goals.commandReceipt(actor.id, command);
        if (prior) return reply({ goalId: prior });
        if (session.version !== requestVersion || session.status !== "active" || contextChanges(store, session, registry).length ||
            store.decisions(sessionId).some(item => item.status === "approved" && !item.goalChange && !session.decisions.some(ref => ref.id === item.id)))
          throw new Error("revalidation_required");
        try { await verifySessionDecisions(store, root, session.pinned); }
        catch { throw new Error("decision_changed"); }
        const pin = currentBaseline();
        const goalId = goals.dispatch(actor.id, command, pin, null, {
          session: sessionId, version: session.version,
          pinned: { ...session.pinned, completionCriteria: session.completionCriteria ?? [] },
          notes: handoffNotes(store, session),
        });
        return reply({ goalId });
      }
      if (body.action === "sync") {
        const input = object(body.input, ["id"]);
        await synchronizeDecision(store, root, actor, sessionId, id(input.id));
      } else {
        const receipt = sessionCommand(store, goals, actor, registry, body);
        if (receipt.decisionId && (body.action === "authorize_brain_write" ||
            (body.action === "approve" && store.decision(receipt.decisionId)?.approval?.authority === "fixture")))
          await synchronizeDecision(store, root, actor, sessionId, receipt.decisionId);
      }
      return reply(sessionView(store, goals, actor, sessionFor(store, actor, sessionId), registry));
    });
  } catch (error) { return fail(error); }
}
