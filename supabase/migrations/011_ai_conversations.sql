-- Persistent Ask Satvaseekr conversations and projects (Owner Workspace)

create table if not exists ai_projects (
  id text primary key,
  business_id text not null,
  user_id text not null,
  name text not null,
  description text,
  shared_context jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists ai_conversations (
  id text primary key,
  business_id text not null,
  user_id text not null,
  project_id text references ai_projects(id) on delete set null,
  title text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

create table if not exists ai_messages (
  id text primary key,
  conversation_id text not null references ai_conversations(id) on delete cascade,
  role text not null check (role in ('owner', 'satvaseekr', 'system')),
  content text not null,
  context_snapshot jsonb,
  created_at timestamptz not null default now()
);

create index if not exists ai_conversations_user_idx on ai_conversations (business_id, user_id, updated_at desc);
create index if not exists ai_messages_conversation_idx on ai_messages (conversation_id, created_at);
create index if not exists ai_projects_user_idx on ai_projects (business_id, user_id, updated_at desc);
