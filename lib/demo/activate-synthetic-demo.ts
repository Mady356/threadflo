/**
 * Idempotent load / guarded reset for the synthetic demo organization.
 * Never touches a real merchant tenant.
 */
import { buildSyntheticDemoBundle } from "@/lib/demo/map-synthetic-demo";
import {
  SYNTHETIC_DEMO_BUSINESS_ID,
  assertSyntheticDemoTenant,
  clearSyntheticDemoActive,
  isSyntheticDemoBusinessId,
  markSyntheticDemoActive,
} from "@/lib/demo/synthetic-tenant";
import type { AiConversation, AiMessage, AiProject } from "@/lib/owner/chat-store";
import {
  clearTemporaryLocalData,
  loadTemporaryLocalData,
  saveTemporaryLocalData,
  type TemporaryLocalData,
} from "@/services/data/temporaryLocalDataStore";
import fixture from "@/satvaseekr_demo_seed/satvaseekr_synthetic_demo.json";

const CONV_KEY = "satvaseekr-ai-conversations";
const MSG_KEY = "satvaseekr-ai-messages";
const PROJ_KEY = "satvaseekr-ai-projects";

function readJson<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // best-effort
  }
}

/** Seed Ask projects + user prompts only (no fabricated AI answers). */
function seedSyntheticAskFixtures(userId: string) {
  const projects: AiProject[] = ((fixture as { ai_projects?: Array<{ id: string; name: string; description?: string }> }).ai_projects || []).map(
    (p) => ({
      id: p.id,
      business_id: SYNTHETIC_DEMO_BUSINESS_ID,
      user_id: userId,
      name: p.name,
      description: p.description || null,
      shared_context: { is_synthetic: true },
      created_at: "2026-09-20T10:00:00.000Z",
      updated_at: "2026-09-20T10:00:00.000Z",
    }),
  );

  const conversations: AiConversation[] = [];
  const messages: AiMessage[] = [];
  for (const chat of (fixture as {
    ai_conversations?: Array<{
      id: string;
      project_id?: string | null;
      title: string;
      created_at: string;
      messages?: Array<{ role: string; content: string; created_at: string }>;
    }>;
  }).ai_conversations || []) {
    conversations.push({
      id: chat.id,
      business_id: SYNTHETIC_DEMO_BUSINESS_ID,
      user_id: userId,
      project_id: chat.project_id || null,
      title: chat.title,
      created_at: `${chat.created_at}T10:00:00.000Z`,
      updated_at: `${chat.created_at}T10:00:00.000Z`,
      archived_at: null,
    });
    for (const [index, msg] of Array.from((chat.messages || []).entries())) {
      if (msg.role !== "user") continue; // never seed AI answers as facts
      messages.push({
        id: `${chat.id}-m${index + 1}`,
        conversation_id: chat.id,
        role: "owner",
        content: msg.content,
        created_at: `${msg.created_at}T10:00:00.000Z`,
      });
    }
  }

  const otherProjects = readJson<AiProject[]>(PROJ_KEY, []).filter((p) => p.business_id !== SYNTHETIC_DEMO_BUSINESS_ID);
  const otherConvs = readJson<AiConversation[]>(CONV_KEY, []).filter((c) => c.business_id !== SYNTHETIC_DEMO_BUSINESS_ID);
  const keepConvIds = new Set(otherConvs.map((c) => c.id));
  const otherMsgs = readJson<AiMessage[]>(MSG_KEY, []).filter((m) => keepConvIds.has(m.conversation_id));

  writeJson(PROJ_KEY, [...projects, ...otherProjects]);
  writeJson(CONV_KEY, [...conversations, ...otherConvs]);
  writeJson(MSG_KEY, [...messages, ...otherMsgs]);
}

function clearSyntheticAskFixtures() {
  writeJson(
    PROJ_KEY,
    readJson<AiProject[]>(PROJ_KEY, []).filter((p) => p.business_id !== SYNTHETIC_DEMO_BUSINESS_ID),
  );
  const remaining = readJson<AiConversation[]>(CONV_KEY, []).filter((c) => c.business_id !== SYNTHETIC_DEMO_BUSINESS_ID);
  const keep = new Set(remaining.map((c) => c.id));
  writeJson(CONV_KEY, remaining);
  writeJson(
    MSG_KEY,
    readJson<AiMessage[]>(MSG_KEY, []).filter((m) => keep.has(m.conversation_id)),
  );
}

export function isSyntheticDemoLoaded(): boolean {
  const data = loadTemporaryLocalData();
  return Boolean(data?.isSyntheticDemo && isSyntheticDemoBusinessId(data.businessGroup?.id));
}

export function activateSyntheticDemo(opts?: { reload?: boolean }) {
  const bundle = buildSyntheticDemoBundle();
  assertSyntheticDemoTenant(bundle.businessGroup.id, "activateSyntheticDemo");
  if (!bundle.businessGroup.is_demo) {
    throw new Error("Refused activateSyntheticDemo: bundle missing is_demo");
  }

  const { businessGroup, companyEntities, locations, analyticsAsOf, manifest: _manifest, ...rest } = bundle;
  const payload: TemporaryLocalData = {
    ...rest,
    businessGroup,
    companyEntities,
    locations,
    analyticsAsOf,
    isSyntheticDemo: true,
  };
  saveTemporaryLocalData(payload);
  markSyntheticDemoActive();
  seedSyntheticAskFixtures(rest.activeUserId || "u-owner");

  if (opts?.reload !== false && typeof window !== "undefined") {
    window.location.reload();
  }
  return payload;
}

export function resetSyntheticDemo(opts?: { reload?: boolean }) {
  const data = loadTemporaryLocalData();
  const businessId = data?.businessGroup?.id || (data?.isSyntheticDemo ? SYNTHETIC_DEMO_BUSINESS_ID : null);
  if (!businessId || !isSyntheticDemoBusinessId(businessId)) {
    throw new Error(
      `Refused resetSyntheticDemo: only ${SYNTHETIC_DEMO_BUSINESS_ID} may be reset. Real merchant data is protected.`,
    );
  }
  assertSyntheticDemoTenant(businessId, "resetSyntheticDemo");
  clearTemporaryLocalData();
  clearSyntheticDemoActive();
  clearSyntheticAskFixtures();

  if (opts?.reload !== false && typeof window !== "undefined") {
    window.location.reload();
  }
}
