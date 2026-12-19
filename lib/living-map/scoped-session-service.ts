import { createHash, timingSafeEqual } from "node:crypto";
import { containsPrivateMaterial } from "@/scripts/engineering-control-plane/phase2/profiles.mjs";
import { WorkspaceStore, followUpFor } from "@/scripts/engineering-control-plane/phase4/state.mjs";
import { engineeringGoalId } from "@/lib/observability/engineering-goals";
import { containsOrigin, type ComponentRegistry } from "./component-workspace";
import { itemGoal } from "./directory-items";
import { journeyByComponent } from "./journeys";
import { journeyFrames, journeyPullRequests, nextCheck } from "./journey-links";
import { assessmentRevision, goalRevision, verifiedAssessment } from "./assessment-revision";
import { noteChange } from "./component-notes";
import { SharedKnowledge } from "./shared-knowledge";
import { authorityMode, canRefreshBrainIndex, syncDecision } from "./decision-authority";
import { component, decisionRef, id, invalid, link, list, object, short, version } from "./scoped-session-schema";
import type { ApprovedAssessment, BrainReadStatus, Decision, GoalAssessment, HandoffNote, ItemGoal, ProvenDecision, ScopedSession, SessionContext, SessionGoal, SessionView } from "./scoped-session";

export type KnowledgeActor = { id: string; founder: boolean; read?: string[]; write?: string[]; session?: string };
const subset = (items: string[], scope: string[]) => items.every(item => scope.includes(item));
const stamp = () => new Date().toISOString();
const principal = /^(?:[0-9a-f-]{36}|client:[a-z0-9][a-z0-9-]{0,30})$/;
const statuses = ["active", "paused", "archived"];
const stable = (items: string[]) => [...new Set(items)].sort();

function liveClientGrants(raw: string | undefined, now = Date.now()) {
  if (!raw || raw.length > 8192) return [];
  try {
    const entries = list(JSON.parse(raw), 16, entry => object(entry, ["id", "sha256", "read", "write", "session", "expires"]));
    if (new Set(entries.map(entry => entry.sha256)).size !== entries.length) return [];
    return entries.flatMap(grant => {
      if (typeof grant.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(grant.sha256) ||
          typeof grant.id !== "string" || !grant.id.startsWith("client:") || !principal.test(grant.id) ||
          typeof grant.expires !== "string" || !(Date.parse(grant.expires) > now)) return [];
      const read = list(grant.read, 8, component);
      const write = list(grant.write, 8, component);
      if (!read.length || !subset(write, read)) return [];
      const actor: KnowledgeActor = { id: grant.id, founder: false, read, write,
        ...(grant.session ? { session: id(grant.session) } : {}) };
      return [{ sha256: grant.sha256, actor }];
    });
  } catch { return []; }
}

export function clientPrincipal(header: string | null, raw = process.env.THREADFLO_SCOPED_CLIENTS) {
  if (!header || !/^Bearer [A-Za-z0-9_-]{43,100}$/.test(header)) return null;
  const presented = createHash("sha256").update(header.slice(7)).digest();
  return liveClientGrants(raw).find(grant => timingSafeEqual(Buffer.from(grant.sha256, "hex"), presented))?.actor ?? null;
}

// An assignment is a participant on one knowledge session. It neither issues a
// credential nor authorizes an engineering transition. Never combine grants.
export function agentDirectory(raw = process.env.THREADFLO_SCOPED_CLIENTS) {
  const grants = liveClientGrants(raw);
  return (scope: string, session?: string) => stable(grants.flatMap(({ actor }) =>
    (!actor.session || actor.session === session) && actor.read?.includes(scope) &&
      actor.write?.includes(scope) ? [actor.id] : []));
}

export function eligibleAgents(scope: string, session?: string) {
  return agentDirectory()(scope, session);
}

function assignAgent(session: ScopedSession, value: unknown, actor: KnowledgeActor) {
  if (!actor.founder || session.components.length !== 1 || session.writable[0] !== session.components[0])
    throw new Error("scope_denied");
  const agent = value === null ? null : short(value, 40);
  if (agent && (!eligibleAgents(session.components[0], session.id).includes(agent)
    || agent === session.creator || session.participants.includes(agent)))
    throw new Error("scope_denied");
  if (session.assignee) session.participants = session.participants.filter(id => id !== session.assignee);
  delete session.assignee;
  if (agent) {
    if (session.participants.length >= 12) throw new Error("scope_denied");
    session.assignee = agent;
    session.participants = [...session.participants, agent];
  }
}

export function scopedClientSetup(raw = process.env.THREADFLO_SCOPED_CLIENTS) {
  return liveClientGrants(raw).length > 0 ? "grant_ready" : "setup_required";
}

export function sessionAccess(session: ScopedSession, actor: KnowledgeActor) {
  return (session.creator === actor.id || session.participants.includes(actor.id)) &&
    (actor.founder || ((!actor.session || actor.session === session.id) && subset(session.components, actor.read ?? [])));
}

function noteScope(session: ScopedSession, actor: KnowledgeActor) {
  return session.status === "active" ? session.writable.filter(item => actor.founder || actor.write?.includes(item)) : [];
}

export function sessionFor(store: SharedKnowledge, actor: KnowledgeActor, sessionId: string) {
  const session = store.session(sessionId);
  if (!session || !sessionAccess(session, actor)) throw new Error("not_found");
  return session;
}

export function handoffNotes(store: SharedKnowledge, session: ScopedSession) {
  return session.notes.flatMap(ref => {
    const note = store.note(ref.component, ref.id);
    return note && note.status === "open" && !containsPrivateMaterial(note.text)
      ? [{ id: note.id, version: note.version, component: note.component, text: note.text }] : [];
  }).slice(0, 12);
}

function safeText(value: unknown, max: number) {
  const text = short(value, max);
  if (containsPrivateMaterial(text)) return invalid();
  return text;
}

// Keep labels readable in component history and pinned handoffs, which store plain text.
function captureNoteText(kind: unknown, value: unknown) {
  if (kind === undefined) return safeText(value, 2000);
  if (kind !== "idea" && kind !== "observation" && kind !== "question") return invalid();
  const prefix = kind[0].toUpperCase() + kind.slice(1) + " · ";
  return prefix + safeText(value, 2000 - prefix.length);
}

const proven = (decision: Decision): ProvenDecision => {
  const { id, text, criteria, components, rationale, previous, authority } = decision;
  const assessment = decision.assessment && verifiedAssessment(decision, authorityMode() === "fixture");
  return { id, text, criteria, components, rationale, previous: assessment ? null : previous, authority,
    ...(assessment && { assessment }) };
};

export function publishedItemGoals(store: SharedKnowledge, item?: string) {
  const fixture = authorityMode() === "fixture";
  const goals: Record<string, ItemGoal> = {};
  for (const decision of store.approvedItemGoals(fixture, item)) {
    if (decision.goalChange?.fixture === fixture && decision.approval?.authority === "ledger" &&
        decision.authority?.mode === "ledger" && decision.authority.revision === goalRevision(decision)) {
      goals[decision.goalChange.item] = { text: decision.text, revision: decision.authority.revision };
    }
  }
  return goals;
}

function currentItemGoal(store: SharedKnowledge, item: ComponentRegistry["components"][number]): ItemGoal | null {
  const registered = itemGoal(item);
  return registered ? publishedItemGoals(store, item.id)[item.id] ?? { text: registered, revision: null } : null;
}

function goalMatches(assessment: GoalAssessment, goal: ItemGoal | null) {
  return goal?.text === assessment.goal && goal.revision === (assessment.goalRevision ?? null);
}

export function publishedAssessments(store: SharedKnowledge, actor: KnowledgeActor, registry: ComponentRegistry) {
  const fixture = authorityMode() === "fixture";
  const goals = publishedItemGoals(store);
  const assessments: Record<string, ApprovedAssessment> = {};
  for (const decision of store.approvedAssessments(fixture)) {
    const record = verifiedAssessment(decision, fixture);
    if (!record) continue;
    const source = store.session(decision.sessionId);
    const item = registry.components.find(item => item.id === record.assessment.item);
    const goal = item && (goals[item.id] ?? { text: itemGoal(item) ?? "", revision: null });
    if (source && sessionAccess(source, actor) && item && goal && goalMatches(record.assessment, goal))
      assessments[item.id] = record;
  }
  return assessments;
}

function sessionApprovedAssessments(store: SharedKnowledge, sessionId: string, fixture: boolean) {
  return store.decisions(sessionId).filter(item => item.status === "approved" && verifiedAssessment(item, fixture));
}

export function brainStatus(store: SharedKnowledge): BrainReadStatus {
  const index = store.brainIndex();
  return { checkedAt: index?.observedAt ?? null, connection: index?.connection ?? "unavailable",
    sectionReady: index?.sectionReady ?? false, refreshAvailable: canRefreshBrainIndex(), unavailable: index?.unavailable ?? [] };
}

export function indexedDecisions(store: SharedKnowledge, components?: string[]): ProvenDecision[] {
  return (store.brainIndex()?.records ?? []).filter(item => !components || subset(item.components, components));
}

export function captureSessionContext(store: SharedKnowledge, session: ScopedSession, registry: ComponentRegistry): SessionContext {
  const components = registry.components.filter(item => session.components.includes(item.id));
  const itemGoals = Object.fromEntries(components.flatMap(item => {
    const goal = currentItemGoal(store, item);
    return goal ? [[item.id, goal]] : [];
  }));
  const decisionMode = authorityMode() === "fixture" ? "fixture" : "brain";
  const indexed = indexedDecisions(store, session.components);
  const decisions = session.decisions.map(ref => {
    const historical = indexed.find(item => item.id === ref.id && item.authority?.revision === ref.revision);
    if (historical) return historical;
    const decision = store.decision(ref.id);
    if (!decision || decision.authority?.revision !== ref.revision ||
        (decision.authority.mode !== decisionMode && (decision.sessionId !== session.id ||
          !verifiedAssessment(decision, decisionMode === "fixture"))) ||
        decision.status !== "approved" || !subset(decision.components, session.components)) throw new Error("decision_changed");
    return proven(decision);
  });
  const knownDecisions = [...indexed, ...store.relatedDecisions(session.components, decisionMode)
    .filter(item => item.status === "approved"),
    ...sessionApprovedAssessments(store, session.id, decisionMode === "fixture")].flatMap(item => item.authority ? [{ id: item.id, revision: item.authority.revision }] : []);
  const findings = registry.findings.filter(item => session.findings.includes(item.id));
  return {
    schemaVersion: 1, repository: registry.revision, registry: registry.graphVersion,
    components: stable(session.components), itemGoals, knownDecisions, decisions: decisions.sort((a, b) => a.id.localeCompare(b.id)),
    findings: findings.map(item => ({ id: item.id, title: item.summary, status: item.status })),
    evidence: components.flatMap(item => item.verification.map(record => ({ id: record.id, revision: record.revision,
      result: record.result, freshness: record.freshness.state }))).sort((a, b) => a.id.localeCompare(b.id)).slice(0, 32),
    constraints: ["Working notes are observations", "Separate engineering approval is required", "Model calls are disabled for scoped sessions"],
    verification: [...findings.map(item => item.acceptance), ...decisions.flatMap(item => item.criteria)].slice(0, 24),
  };
}

export function contextChanges(store: SharedKnowledge, session: ScopedSession, registry: ComponentRegistry) {
  const mode = authorityMode() === "fixture" ? "fixture" : "brain";
  const indexed = indexedDecisions(store, session.components);
  const changed = session.pinned.decisions.flatMap(decision => {
    if (decision.indexed) return indexed.some(item => item.id === decision.id && item.authority?.revision === decision.authority?.revision)
      ? [] : [{ id: decision.id, reason: "The reviewed wording in the Brain changed or could not be identified." }];
    const latest = store.decision(decision.id);
    return latest?.status !== "approved" || latest.authority?.revision !== decision.authority?.revision ||
      (latest.authority?.mode !== mode && !verifiedAssessment(latest, mode === "fixture"))
      ? [{ id: decision.id, reason: "An attached decision was superseded or its authority changed." }] : [];
  });
  if (session.pinned.knownDecisions) {
    const known = session.pinned.knownDecisions;
    const newlyApproved = [...store.relatedDecisions(session.components, mode),
      ...sessionApprovedAssessments(store, session.id, mode === "fixture")].some(item =>
      item.status === "approved" && !known.some(ref => ref.id === item.id && ref.revision === item.authority?.revision));
    if (newlyApproved || indexed.some(item => !known.some(ref => ref.id === item.id && ref.revision === item.authority?.revision))) changed.push({ id: "decisions", reason: "A newer approved decision covers this scope. Review it before pinning the context again." });
  }
  if (session.pinned.repository !== registry.revision || session.pinned.registry !== registry.graphVersion)
    changed.push({ id: "repository", reason: "The source or component registry changed since this context was pinned." });
  for (const item of registry.components.filter(item => session.components.includes(item.id))) {
    const before = session.pinned.itemGoals?.[item.id];
    const current = currentItemGoal(store, item);
    if ((before && (before.text !== current?.text || before.revision !== current.revision)) || (!before && current?.revision)) {
      changed.push({ id: item.id, reason: `The goal for ${item.name} changed. Review it before pinning the context again.` });
    }
  }
  return changed;
}

export function readSessionGoals(goals: WorkspaceStore, session: ScopedSession, actorId: string, limit = 24): SessionGoal[] {
  const rows = goals.all(`SELECT goal,context FROM workspace_knowledge_handoffs WHERE session=? ORDER BY rowid DESC LIMIT 24`, session.id) as { goal: string; context: string }[];
  const attached = new Map(rows.map(row => [row.goal, JSON.parse(row.context) as { pinned: SessionContext; notes: HandoffNote[]; transition?: { source: string; checks: string[] } }]));
  return [...new Set([...attached.keys(), ...session.linkedGoals])].filter(goal => goals.canReadKnowledgeHandoff(goal, actorId)).slice(0, limit).map(goalId => {
    const view = goals.viewWorkspace(goalId);
    const result = followUpFor(view);
    const integrated = result?.integration?.status === "verified" ? result.integration.receipt?.revision ?? null : null;
    const verification = result?.state ?? null;
    const transition = attached.get(goalId)?.transition;
    const executionScope = transition ? { pathCeiling: view.origin?.reviewed.paths ?? [],
      checks: transition.checks, planApproved: Boolean(view.approved) } : undefined;
    return { id: goalId, title: view.objective, status: view.status, stage: view.stage, promotedFrom: transition?.source, executionScope, candidate: result?.candidateRevision ?? null,
      integrated, verification, context: attached.get(goalId)?.pinned ?? null, supportingNotes: attached.get(goalId)?.notes ?? [] };
  });
}

export function sessionView(store: SharedKnowledge, goals: WorkspaceStore, actor: KnowledgeActor, session: ScopedSession,
    registry: ComponentRegistry): SessionView {
  const write = noteScope(session, actor);
  const visible = new Set(session.components);
  const mode = authorityMode();
  const allowedAuthority = mode === "fixture" ? "fixture" : "brain";
  return {
    session: { ...session, linkedGoals: session.linkedGoals.filter(goal => goals.canReadKnowledgeHandoff(goal, actor.id)) },
    read: session.components, write, founder: actor.founder,
    ...(actor.founder && session.components.length === 1 && session.writable.includes(session.components[0]) && {
      eligibleAgents: eligibleAgents(session.components[0], session.id)
        .filter(id => id !== session.creator && (id === session.assignee || !session.participants.includes(id))),
    }),
    components: registry.components.filter(item => session.components.includes(item.id)).map(item => {
      const { id, name, summary } = item;
      const goal = currentItemGoal(store, item);
      // Reading a session never grants access to the rest of the branch.
      // The current design and review links are advisory, separate from pinned approvals.
      const entry = journeyByComponent[id];
      const references = entry && {
        nextCheck: nextCheck(entry),
        designs: journeyFrames(entry, visible).map(({ title, href }) => ({ title, href })),
        pullRequests: journeyPullRequests(entry).filter(pr => !pr.inherited).map(({ title, href }) => ({ title, href })),
      };
      return { id, name, summary, ...(references && { references }),
        ...(goal && { goal: goal.text, ...(goal.revision && { goalRevision: goal.revision }) }) };
    }),
    findings: registry.findings.filter(item => session.findings.includes(item.id)).map(({ id, summary }) => ({ id, title: summary })),
    notes: session.notes.flatMap(ref => {
      const note = store.note(ref.component, ref.id);
      return note && (actor.founder || !containsPrivateMaterial(note.text)) ? [note] : [];
    }),
    decisions: store.decisions(session.id).slice(0, 40).map(decision => {
      if ((!decision.assessment && !decision.goalChange) || !decision.previous) return decision;
      const previous = store.decision(decision.previous.id);
      const source = previous && store.session(previous.sessionId);
      return source && sessionAccess(source, actor) ? decision : { ...decision, previous: null };
    }),
    goals: readSessionGoals(goals, session, actor.id), activity: store.activity(session.id),
    changed: contextChanges(store, session, registry), sync: mode, brain: brainStatus(store),
    available: [...sessionApprovedAssessments(store, session.id, mode === "fixture").map(proven), ...indexedDecisions(store, session.components),
      ...store.relatedDecisions(session.components, allowedAuthority).filter(item => item.status === "approved").slice(0, 25).map(proven)],
  };
}

export function componentKnowledge(store: SharedKnowledge, goals: WorkspaceStore, actor: KnowledgeActor,
    registry: ComponentRegistry, nodeId: string) {
  const selected = registry.components.find(item => item.id === nodeId);
  const pinned = actor.session ? sessionFor(store, actor, actor.session) : null;
  if (!selected || (!actor.founder && !actor.read?.includes(nodeId)) ||
      (pinned && !pinned.components.includes(nodeId))) throw new Error("not_found");
  const sessions = (pinned ? [pinned] : store.sessions(nodeId).filter(item => sessionAccess(item, actor))).slice(0, 12);
  const { id, name, kind, summary, status, state, verification } = selected;
  const goal = currentItemGoal(store, selected);
  const records = sessions.flatMap(session => store.decisions(session.id).filter(item => item.components.includes(nodeId))).slice(0, 30);
  const notes = [...new Set(sessions.flatMap(session => session.notes.filter(note => note.component === nodeId).map(note => note.id)))]
    .slice(0, 30).flatMap(id => {
      const note = store.note(nodeId, id);
      return note && !containsPrivateMaterial(note.text) ? [note] : [];
    });
  const linked = sessions.flatMap(session => readSessionGoals(goals, session, actor.id, 2));
  const uniqueGoals = [...new Map(linked.map(item => [item.id, item])).values()];
  return {
    component: { id, name, kind, summary, status, verificationState: state, ...(goal && { goal }) },
    revision: registry.revision, verification: verification.slice(0, 15),
    brain: brainStatus(store),
    indexedDecisions: indexedDecisions(store, [nodeId]),
    decisions: records.map(({ id, text, status, authority, sessionId, assessment }) =>
      ({ id, text, status, authority, sessionId, ...(assessment && { assessment }) })),
    observations: notes,
    outputs: store.recentOutputs(nodeId, session => sessionAccess(session, actor), actor.session),
    sessions: sessions.map(({ id, title, objective, status, version }) => ({ id, title, objective, status, version })),
    findings: registry.findings.filter(item => selected.findings.includes(item.id)).slice(0, 15)
      .map(({ id, summary, status }) => ({ id, summary, status })),
    goals: uniqueGoals.map(({ id, title, status, stage, candidate, integrated, verification }) =>
      ({ id, title, status, stage, candidate, integrated, verification })),
    engineeringAuthority: "Separate founder authorization and engineering approval required",
  };
}

function approve(store: SharedKnowledge, actor: KnowledgeActor, decision: Decision, registry: ComponentRegistry): Decision {
  if (!actor.founder || decision.status !== "awaiting_approval") throw new Error("approval_required");
  const fixture = authorityMode() === "fixture";
  if (decision.goalChange) {
    const { item: itemId, previousGoal } = decision.goalChange;
    const item = registry.components.find(item => item.id === itemId);
    const actual = item && currentItemGoal(store, item);
    if (decision.goalChange.fixture !== fixture || !actual || actual.text !== previousGoal.text ||
        actual.revision !== previousGoal.revision) throw new Error("decision_changed");
    const [current] = store.approvedItemGoals(fixture, itemId);
    if ((current?.id ?? null) !== (decision.previous?.id ?? null) ||
        (current?.authority?.revision ?? null) !== (decision.previous?.revision ?? null)) throw new Error("decision_conflict");
    if (current) {
      store.saveDecision({ ...current, status: "superseded", version: current.version + 1, updated: stamp() });
      store.sessionEvent(current.sessionId, actor.id, "decision.superseded", current.id);
    }
    const next: Decision = { ...decision, status: "approved", version: decision.version + 1, updated: stamp(),
      approval: { by: actor.id, at: stamp(), version: decision.version, authority: "ledger" } };
    return { ...next, authority: { mode: "ledger", reference: null, revision: goalRevision(next) } };
  }
  if (decision.assessment) {
    const assessment = decision.assessment;
    const item = registry.components.find(item => item.id === assessment.item);
    if (!item || !goalMatches(assessment, currentItemGoal(store, item)) || assessment.fixture !== fixture) throw new Error("decision_changed");
    const [current] = store.approvedAssessments(fixture, assessment.item);
    if ((current?.id ?? null) !== (decision.previous?.id ?? null) ||
        (current?.authority?.revision ?? null) !== (decision.previous?.revision ?? null)) throw new Error("decision_conflict");
    if (current) {
      const source = store.session(current.sessionId);
      if (!source || !sessionAccess(source, actor) || !verifiedAssessment(current, fixture)) throw new Error("decision_conflict");
      store.saveDecision({ ...current, status: "superseded", version: current.version + 1, updated: stamp() });
      store.sessionEvent(current.sessionId, actor.id, "decision.superseded", current.id);
    }
    const next: Decision = { ...decision, status: "approved", version: decision.version + 1, updated: stamp(),
      approval: { by: actor.id, at: stamp(), version: decision.version, authority: "ledger" } };
    return { ...next, authority: { mode: "ledger" as const, reference: null, revision: assessmentRevision(next) } };
  }
  const previous = decision.previous && store.decision(decision.previous.id);
  if (decision.previous && (!previous || previous.status !== "approved" || store.successor(previous.id) ||
      previous.authority?.revision !== decision.previous.revision ||
      previous.authority.mode !== (authorityMode() === "fixture" ? "fixture" : "brain"))) throw new Error("decision_conflict");
  return { ...decision, version: decision.version + 1, updated: stamp(), status: "sync_pending" as const,
    approval: { by: actor.id, at: stamp(), version: decision.version,
      authority: authorityMode() === "fixture" ? "fixture" as const : "brain" as const } };
}

export async function synchronizeDecision(store: SharedKnowledge, root: string, actor: KnowledgeActor, sessionId: string, decisionId: string) {
  const session = sessionFor(store, actor, sessionId);
  const current = store.decision(decisionId);
  if (!actor.founder || session.status !== "active" || current?.sessionId !== sessionId || !current.approval) throw new Error("approval_required");
  if (current.status === "approved" || current.status === "superseded") return;
  if (current.approval.authority === "brain" && !current.writeAuthorization) throw new Error("approval_required");
  if (!["sync_pending", "sync_failed"].includes(current.status) || !subset(current.components, session.components)) throw new Error("invalid_transition");
  let authority: Decision["authority"] = null;
  let syncError: string | null = null;
  try { authority = await syncDecision(root, current); }
  catch (error) {
    const code = error instanceof Error ? error.message : "";
    syncError = /^brain_[a-z_]+$/.test(code) ? code : "brain_unavailable";
  }
  store.transaction(() => {
    const latest = store.decision(decisionId);
    if (!latest || latest.status === "approved" || latest.status === "superseded") return;
    const next = { ...latest, version: latest.version + 1, updated: stamp(), authority, syncError,
      status: authority ? "approved" as const : "sync_failed" as const };
    store.saveDecision(next);
    store.sessionEvent(sessionId, actor.id, authority ? "decision.synchronized" : "decision.sync_failed", decisionId);
    if (authority && next.previous) {
      const previous = store.decision(next.previous.id);
      if (!previous || previous.status !== "approved") throw new Error("decision_conflict");
      store.saveDecision({ ...previous, updated: stamp(), version: previous.version + 1, status: "superseded" });
      store.sessionEvent(previous.sessionId, actor.id, "decision.superseded", previous.id);
    }
  });
}

export function sessionCommand(store: SharedKnowledge, goals: WorkspaceStore, actor: KnowledgeActor,
    registry: ComponentRegistry, value: unknown) {
  const raw = object(value, ["action", "key", "session", "version", "input"]);
  const action = short(raw.action, 40);
  const key = id(raw.key);
  const sessionId = id(raw.session);
  const input = raw.input ?? {};
  if (!actor.founder && !actor.write?.length) throw new Error("scope_denied");
  return store.once(actor.id, key, raw, () => {
    if (action === "create") {
      const fields = object(input, ["title", "objective", "completionCriteria", "components", "writable", "participants", "notes", "assignee"]);
      if (raw.version !== undefined || store.session(sessionId)) throw new Error("session_conflict");
      const components = list(fields.components, 8, component);
      const writable = list(fields.writable ?? [], 8, component);
      const participants = list(fields.participants ?? [], 12, value => {
        const name = short(value, 40);
        return principal.test(name) ? name : invalid();
      });
      if (!components.length || !subset(writable, components) ||
          (!actor.founder && (participants.length || actor.session || !subset(components, actor.read ?? []) || !subset(writable, actor.write ?? []))))
        throw new Error("scope_denied");
      // Validate every selected revision in the same transaction as the session.
      // Store links only, so readers see later edits under the existing note policy.
      if (fields.notes !== undefined && !actor.founder) throw new Error("scope_denied");
      const selected = fields.notes === undefined ? [] : list(fields.notes, 40, value => {
        const ref = object(value, ["id", "component", "expectedVersion"]);
        const key = component(ref.component);
        const expected = version(ref.expectedVersion);
        if (!writable.includes(key)) throw new Error("scope_denied");
        const note = store.note(key, id(ref.id));
        if (!note || note.version !== expected || note.status !== "open") throw new Error("note_conflict");
        if (containsPrivateMaterial(note.text)) throw new Error("scope_denied");
        return { id: note.id, component: key };
      });
      const notes = [...new Map(selected.map(note => [note.id, note])).values()];
      const session: ScopedSession = { id: sessionId, version: 1, creator: actor.id, participants, created: stamp(), updated: stamp(),
        title: safeText(fields.title, 100), objective: safeText(fields.objective, 850),
        completionCriteria: list(fields.completionCriteria ?? [], 8, value => safeText(value, 350)), components, writable, status: "active",
        decisions: [], findings: [], notes, linkedGoals: [], pinned: {} as SessionContext, budget: { modelCalls: 0 } };
      if (fields.assignee !== undefined) assignAgent(session, fields.assignee, actor);
      session.pinned = captureSessionContext(store, session, registry);
      store.saveSession(session);
      store.sessionEvent(session.id, actor.id, "session.created", null);
      if (session.assignee) store.sessionEvent(session.id, actor.id, "assign", session.assignee);
      for (const note of notes) store.sessionEvent(session.id, actor.id, "attach_note", note.id);
      return { sessionId, decisionId: null };
    }
    const session = sessionFor(store, actor, sessionId);
    if (session.version !== version(raw.version)) throw new Error("session_conflict");
    const next = { ...session, version: session.version + 1, updated: stamp() };
    let reference: string | null = null;
    let decisionId: string | null = null;
    if (action === "status") {
      const fields = object(input, ["status"]);
      if (!actor.founder || session.status === "archived" || !statuses.includes(String(fields.status)) || fields.status === session.status)
        throw new Error("invalid_transition");
      next.status = fields.status as ScopedSession["status"];
      reference = next.status;
    } else {
      if (session.status !== "active") throw new Error("invalid_transition");
      const writable = noteScope(session, actor);
      switch (action) {
        case "assign": {
          const fields = object(input, ["assignee"]);
          assignAgent(next, fields.assignee, actor);
          reference = next.assignee ?? null;
          break;
        }
        case "edit": {
          if (!actor.founder && !writable.length) throw new Error("scope_denied");
          const fields = object(input, ["title", "objective", "completionCriteria", "components", "writable", "participants"]);
          if (fields.title !== undefined) next.title = safeText(fields.title, 100);
          if (fields.objective !== undefined) next.objective = safeText(fields.objective, 850);
          if (fields.completionCriteria !== undefined) {
            next.completionCriteria = list(fields.completionCriteria, 8, value => safeText(value, 350));
          }
          if (fields.components !== undefined || fields.writable !== undefined || fields.participants !== undefined) {
            if (!actor.founder) throw new Error("scope_denied");
            next.components = list(fields.components ?? session.components, 8, component);
            next.writable = list(fields.writable ?? session.writable, 8, component);
            const used = [...session.notes.map(note => note.component), ...(session.outputs ?? []).map(output => output.component),
              ...session.pinned.decisions.flatMap(item => item.components),
              ...store.decisions(session.id).flatMap(item => item.components)];
            if (!next.components.length || !subset(next.writable, next.components) || !subset(used, next.components) ||
                ((session.linkedGoals.length || storeHasHandoffs(goals, session.id) || session.findings.length) &&
                  !subset(session.components, next.components))) throw new Error("scope_denied");
            if (fields.participants !== undefined) next.participants = list(fields.participants, 12, item => {
              const name = short(item, 40);
              return principal.test(name) ? name : invalid();
            });
            if (next.assignee && !next.participants.includes(next.assignee)) delete next.assignee;
            if (next.assignee && (next.components.join() !== session.components.join()
              || next.writable.join() !== session.writable.join())) throw new Error("scope_denied");
            if (next.components.join() !== session.components.join()) next.pinned = captureSessionContext(store, next, registry);
          }
          break;
        }
        case "note": {
          const { kind, ...fields } = object(input, ["id", "component", "expectedVersion", "text", "status", "kind"]);
          if (kind !== undefined && fields.expectedVersion !== 0) return invalid();
          const change = noteChange({ ...fields, text: captureNoteText(kind, fields.text), status: fields.status ?? "open", links: {} });
          const attached = session.notes.some(note => note.id === change.id && note.component === change.component);
          if (!writable.includes(change.component) || (!attached && (change.expectedVersion || session.notes.length >= 40)) ||
              (!actor.founder && change.expectedVersion && store.note(change.component, change.id)?.createdBy !== actor.id)) throw new Error("scope_denied");
          // The same key is replayed by store.once. Catch another attempt with a fresh ID too.
          if (kind !== undefined && session.notes.some(ref => {
            if (ref.component !== change.component) return false;
            const prior = store.note(ref.component, ref.id);
            return prior?.createdBy === actor.id && prior.status === "open" && prior.text === change.text;
          })) throw new Error("note_conflict");
          const { note, conflict } = store.save(actor.id, change, false);
          if (conflict || !note) throw new Error("note_conflict");
          if (!attached) next.notes = [...session.notes, { id: note.id, component: note.component }];
          reference = note.id;
          break;
        }
        case "attach_note": {
          const fields = object(input, ["id", "component"]);
          if (!actor.founder) throw new Error("scope_denied");
          const noteComponent = component(fields.component);
          const note = store.note(noteComponent, id(fields.id));
          if (!note || !session.components.includes(noteComponent) || containsPrivateMaterial(note.text) ||
              session.notes.some(item => item.id === note.id) || session.notes.length >= 40) throw new Error("scope_denied");
          next.notes = [...session.notes, { id: note.id, component: note.component }];
          reference = note.id;
          break;
        }
        case "record_output": {
          const fields = object(input, ["id", "component", "title", "summary", "source"]);
          const outputId = id(fields.id);
          const itemId = component(fields.component);
          if (!writable.includes(itemId)) throw new Error("scope_denied");
          const outputs = session.outputs ?? [];
          if (outputs.length >= 24 || outputs.some(output => output.id === outputId)) throw new Error("session_conflict");
          next.outputs = [...outputs, {
            id: outputId, sessionId, component: itemId, title: safeText(fields.title, 100),
            summary: safeText(fields.summary, 900), source: fields.source == null ? null : link(safeText(fields.source, 500)),
            recordedAt: stamp(), author: actor.id, goal: session.pinned.itemGoals?.[itemId] ?? null,
            repository: session.pinned.repository,
            target: { objective: session.objective, completionCriteria: session.completionCriteria ?? [] },
          }];
          reference = outputId;
          break;
        }
        case "propose_goal_change": {
          const fields = object(input, ["id", "item", "goal", "goalRevision", "wording", "rationale", "evidence"]);
          decisionId = id(fields.id);
          const itemId = component(fields.item);
          if (!writable.includes(itemId)) throw new Error("scope_denied");
          const item = registry.components.find(item => item.id === itemId);
          const goal = item && currentItemGoal(store, item);
          if (!goal || goal.text !== fields.goal || goal.revision !== (fields.goalRevision ?? null)) throw new Error("decision_changed");
          const text = safeText(fields.wording, 850);
          if (goal.text === text) return invalid();
          if (store.decision(decisionId) || store.decisions(sessionId).length >= 40) throw new Error("decision_conflict");
          const fixture = authorityMode() === "fixture";
          const [current] = store.approvedItemGoals(fixture, itemId);
          const previous = current?.authority ? { id: current.id, revision: current.authority.revision } : null;
          const created = stamp();
          store.saveDecision({ id: decisionId, sessionId, version: 1, status: "proposed",
            text, rationale: safeText(fields.rationale, 900), goalChange: { item: itemId, previousGoal: goal, fixture },
            components: [itemId], criteria: [], evidence: list(fields.evidence ?? [], 8, value => link(safeText(value, 500))),
            discussion: [], author: actor.id, created, updated: created, previous,
            sources: [], approval: null, authority: null, syncError: null });
          reference = decisionId;
          break;
        }
        case "propose_assessment": {
          const fields = object(input, ["id", "item", "goal", "goalRevision", "score", "rationale", "evidence", "milestone"]);
          decisionId = id(fields.id);
          const itemId = component(fields.item);
          if (!writable.includes(itemId)) throw new Error("scope_denied");
          const item = registry.components.find(item => item.id === itemId);
          const goal = item && currentItemGoal(store, item);
          if (!goal || fields.goal !== goal.text || goal.revision !== (fields.goalRevision ?? null)) throw new Error("decision_changed");
          if (store.decision(decisionId) || store.decisions(sessionId).length >= 40) throw new Error("decision_conflict");
          const score = fields.score;
          if (score !== 1 && score !== 2 && score !== 3 && score !== 4 && score !== 5) return invalid();
          if (score === 5 && fields.milestone != null) return invalid();
          const evidence = list(fields.evidence, 8, value => link(safeText(value, 500)));
          if (!evidence.length) return invalid();
          const fixture = authorityMode() === "fixture";
          const assessment: GoalAssessment = { item: itemId, goal: goal.text, score, fixture,
            ...(goal.revision && { goalRevision: goal.revision }),
            milestone: score === 5 ? null : safeText(fields.milestone, 350) };
          const [current] = store.approvedAssessments(fixture, itemId);
          const previous = current?.authority ? { id: current.id, revision: current.authority.revision } : null;
          const created = stamp();
          store.saveDecision({ id: decisionId, sessionId, version: 1, status: "proposed", assessment,
            text: `Goal progress · ${score} / 5 · ${item.name}`, rationale: safeText(fields.rationale, 900),
            components: [itemId], criteria: [], evidence, discussion: [], author: actor.id, created, updated: created, previous,
            sources: [], approval: null, authority: null, syncError: null });
          reference = decisionId;
          break;
        }
        case "propose": {
          const fields = object(input, ["id", "text", "rationale", "criteria", "components", "evidence", "discussion", "previous", "draft", "notes"]);
          decisionId = id(fields.id);
          const components = list(fields.components, 8, component);
          const previous = fields.previous === undefined ? null : decisionRef(fields.previous);
          const existing = previous && store.decision(previous.id);
          if (!components.length || !subset(components, writable) || (!actor.founder && previous) ||
              (previous && (!existing || existing.assessment || existing.goalChange || existing.status !== "approved" || existing.authority?.revision !== previous.revision ||
                stable(existing.components).join() !== stable(components).join())) ||
              (fields.draft !== undefined && typeof fields.draft !== "boolean") ||
              store.decision(decisionId) || store.decisions(session.id).length >= 40) throw new Error("decision_conflict");
          const sources = list(fields.notes ?? [], 8, id).map(noteId => {
            const ref = session.notes.find(note => note.id === noteId && components.includes(note.component));
            const note = ref && store.note(ref.component, ref.id);
            if (!note || containsPrivateMaterial(note.text)) throw new Error("scope_denied");
            return { id: note.id, component: note.component, version: note.version };
          });
          const created = stamp();
          store.saveDecision({ id: decisionId, sessionId, version: 1, status: fields.draft ? "draft" : "proposed",
            text: safeText(fields.text, 1500), rationale: safeText(fields.rationale, 900), components,
            criteria: list(fields.criteria ?? [], 8, item => safeText(item, 350)),
            evidence: list(fields.evidence ?? [], 8, item => link(safeText(item, 500))),
            discussion: list(fields.discussion ?? [], 8, item => link(safeText(item, 500))), author: actor.id, created, updated: created, previous, sources,
            approval: null, authority: null, syncError: null });
          reference = decisionId;
          break;
        }
        case "submit_decision":
        case "authorize_brain_write":
        case "approve": {
          const fields = object(input, ["id", "version"]);
          decisionId = id(fields.id);
          const decision = store.decision(decisionId);
          if (!decision || decision.sessionId !== sessionId || decision.version !== version(fields.version)) throw new Error("decision_conflict");
          if (decision.goalChange && !writable.includes(decision.goalChange.item)) throw new Error("scope_denied");
          if (action === "approve") store.saveDecision(approve(store, actor, decision, registry));
          else if (action === "authorize_brain_write") {
            if (!actor.founder || decision.approval?.authority !== "brain" ||
                !["sync_pending", "sync_failed"].includes(decision.status) || decision.writeAuthorization)
              throw new Error("approval_required");
            store.saveDecision({ ...decision, version: decision.version + 1, updated: stamp(),
              writeAuthorization: { founder: actor.id, approvedVersion: decision.approval.version, at: stamp() } });
          } else {
            if (!actor.founder && !subset(decision.components, writable)) throw new Error("scope_denied");
            if (!["draft", "proposed"].includes(decision.status) || (!actor.founder && decision.author !== actor.id))
              throw new Error("invalid_transition");
            store.saveDecision({ ...decision, version: decision.version + 1, updated: stamp(), status: "awaiting_approval" });
          }
          reference = decisionId;
          break;
        }
        case "pin": {
          const fields = object(input, ["decisions"]);
          if (!actor.founder) throw new Error("scope_denied");
          next.decisions = list(fields.decisions, 12, decisionRef);
          if (new Set(next.decisions.map(item => item.id)).size !== next.decisions.length) return invalid();
          next.pinned = captureSessionContext(store, next, registry);
          break;
        }
        case "attach_finding": {
          const fields = object(input, ["id"]);
          reference = short(fields.id, 24);
          if (!registry.components.some(item => session.components.includes(item.id) && item.findings.includes(reference!)) ||
              session.findings.length >= 12) throw new Error("scope_denied");
          next.findings = stable([...session.findings, reference]);
          next.pinned = captureSessionContext(store, next, registry);
          break;
        }
        case "attach_goal": {
          const fields = object(input, ["id"]);
          reference = id(fields.id);
          if (!engineeringGoalId.test(reference) || session.linkedGoals.length >= 12) return invalid();
          if (!goals.canReadKnowledgeHandoff(reference, actor.id)) throw new Error("scope_denied");
          const origin = goals.origin(reference)?.captured;
          if (!origin || !registry.components.some(item => session.components.includes(item.id) && containsOrigin(item, origin)))
            throw new Error("scope_denied");
          next.linkedGoals = stable([...session.linkedGoals, reference]);
          break;
        }
        default: return invalid();
      }
    }
    store.saveSession(next);
    store.sessionEvent(sessionId, actor.id, action, reference);
    return { sessionId, decisionId };
  });
}

function storeHasHandoffs(goals: WorkspaceStore, sessionId: string) {
  return Boolean(goals.one("SELECT goal FROM workspace_knowledge_handoffs WHERE session=? LIMIT 1", sessionId));
}
