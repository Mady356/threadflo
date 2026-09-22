export type AiChatRole = "owner" | "satvaseekr" | "system";

export type AiEntityRef = {
  type: "product" | "customer" | "supplier" | "worker" | "job" | "report";
  id: string;
  label: string;
  href?: string;
};

export type AiSuggestedAction = {
  id: string;
  label: string;
  href: string;
  supported: boolean;
};

export type AiMessage = {
  id: string;
  conversation_id: string;
  role: AiChatRole;
  content: string;
  context_snapshot?: Record<string, unknown> | null;
  references?: AiEntityRef[];
  suggested_actions?: AiSuggestedAction[];
  created_at: string;
};

export type AiConversation = {
  id: string;
  business_id: string;
  user_id: string;
  project_id: string | null;
  title: string;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
};

export type AiProject = {
  id: string;
  business_id: string;
  user_id: string;
  name: string;
  description: string | null;
  shared_context?: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
};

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
    // persistence best-effort until Supabase tables are wired
  }
}

export function listProjects(businessId: string, userId: string): AiProject[] {
  return readJson<AiProject[]>(PROJ_KEY, [])
    .filter((p) => p.business_id === businessId && p.user_id === userId)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export function createProject(input: {
  businessId: string;
  userId: string;
  name: string;
  description?: string | null;
  sharedContext?: Record<string, unknown> | null;
}): AiProject {
  const now = new Date().toISOString();
  const project: AiProject = {
    id: `proj-${Date.now()}`,
    business_id: input.businessId,
    user_id: input.userId,
    name: input.name.trim() || "Untitled project",
    description: input.description || null,
    shared_context: input.sharedContext || null,
    created_at: now,
    updated_at: now,
  };
  writeJson(PROJ_KEY, [project, ...readJson<AiProject[]>(PROJ_KEY, [])]);
  return project;
}

export function renameProject(projectId: string, name: string) {
  const rows = readJson<AiProject[]>(PROJ_KEY, []).map((p) =>
    p.id === projectId ? { ...p, name: name.trim() || p.name, updated_at: new Date().toISOString() } : p,
  );
  writeJson(PROJ_KEY, rows);
}

export function archiveProject(projectId: string) {
  writeJson(
    PROJ_KEY,
    readJson<AiProject[]>(PROJ_KEY, []).filter((p) => p.id !== projectId),
  );
  // Detach conversations
  writeJson(
    CONV_KEY,
    readJson<AiConversation[]>(CONV_KEY, []).map((c) =>
      c.project_id === projectId ? { ...c, project_id: null, updated_at: new Date().toISOString() } : c,
    ),
  );
}

export function listConversations(businessId: string, userId: string, opts?: { projectId?: string | null; q?: string }) {
  let rows = readJson<AiConversation[]>(CONV_KEY, []).filter(
    (c) => c.business_id === businessId && c.user_id === userId && !c.archived_at,
  );
  if (opts?.projectId !== undefined) {
    rows = rows.filter((c) => c.project_id === opts.projectId);
  }
  if (opts?.q) {
    const q = opts.q.toLowerCase();
    rows = rows.filter((c) => c.title.toLowerCase().includes(q));
  }
  return rows.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export function getConversation(id: string) {
  return readJson<AiConversation[]>(CONV_KEY, []).find((c) => c.id === id) || null;
}

export function createConversation(input: {
  businessId: string;
  userId: string;
  title?: string;
  projectId?: string | null;
}): AiConversation {
  const now = new Date().toISOString();
  const conversation: AiConversation = {
    id: `conv-${Date.now()}`,
    business_id: input.businessId,
    user_id: input.userId,
    project_id: input.projectId || null,
    title: input.title || "New chat",
    created_at: now,
    updated_at: now,
    archived_at: null,
  };
  writeJson(CONV_KEY, [conversation, ...readJson<AiConversation[]>(CONV_KEY, [])]);
  return conversation;
}

export function renameConversation(id: string, title: string) {
  writeJson(
    CONV_KEY,
    readJson<AiConversation[]>(CONV_KEY, []).map((c) =>
      c.id === id ? { ...c, title: title.trim() || c.title, updated_at: new Date().toISOString() } : c,
    ),
  );
}

export function archiveConversation(id: string) {
  writeJson(
    CONV_KEY,
    readJson<AiConversation[]>(CONV_KEY, []).map((c) =>
      c.id === id ? { ...c, archived_at: new Date().toISOString(), updated_at: new Date().toISOString() } : c,
    ),
  );
}

export function moveConversationToProject(conversationId: string, projectId: string | null) {
  writeJson(
    CONV_KEY,
    readJson<AiConversation[]>(CONV_KEY, []).map((c) =>
      c.id === conversationId
        ? { ...c, project_id: projectId, updated_at: new Date().toISOString() }
        : c,
    ),
  );
}

export function listMessages(conversationId: string): AiMessage[] {
  return readJson<AiMessage[]>(MSG_KEY, [])
    .filter((m) => m.conversation_id === conversationId)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

export function appendMessage(message: Omit<AiMessage, "id" | "created_at"> & { id?: string; created_at?: string }) {
  const row: AiMessage = {
    id: message.id || `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    conversation_id: message.conversation_id,
    role: message.role,
    content: message.content,
    context_snapshot: message.context_snapshot || null,
    references: message.references,
    suggested_actions: message.suggested_actions,
    created_at: message.created_at || new Date().toISOString(),
  };
  writeJson(MSG_KEY, [...readJson<AiMessage[]>(MSG_KEY, []), row]);
  writeJson(
    CONV_KEY,
    readJson<AiConversation[]>(CONV_KEY, []).map((c) =>
      c.id === message.conversation_id
        ? {
            ...c,
            updated_at: row.created_at,
            title: c.title === "New chat" && message.role === "owner"
              ? message.content.slice(0, 48)
              : c.title,
          }
        : c,
    ),
  );
  return row;
}
