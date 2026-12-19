-- DRAFT. Not in supabase/migrations. Do not apply to a hosted project or the shared chain without
-- founder approval and migration-number coordination. Verified only against a throwaway local cluster
-- (scripts/vision/category-protocol-sql-tests.mjs) with stub tables that copy the 105–107 constraints.
--
-- Replaces the hardcoded saree CHECK lists in 105, 106 and 107 with protocol data.
-- saree-v1 is seeded with exactly the legacy values, so every existing row stays valid and the
-- saree pipeline accepts and rejects the same inputs as before.
-- Not touched here: 001 component_type (product side, Agent 3), 113 attribute_key (promotion vocabulary),
-- and the hardcoded view list inside attach_vision_capture_asset / review RPCs in 105. Those RPCs keep
-- refusing non-saree views until their effective bodies are snapshotted and replaced; that keeps this
-- change additive for saree and inert for other categories.
begin;

create table if not exists public.vision_protocols (
 protocol_id text primary key check (protocol_id ~ '^[a-z][a-z0-9_.-]{0,63}$'),
 category text not null check (category ~ '^[a-z][a-z0-9_.-]{0,63}$'),
 product_attribute_schema_id text not null check (product_attribute_schema_id ~ '^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+\.v[0-9]+$'),
 status text not null check (status in ('active','provisional','retired')),
 created_at timestamptz not null default now()
);

-- Versions are immutable documents. A new version may add vocabulary; it never removes it,
-- because historical rows cite values from earlier versions.
create table if not exists public.vision_protocol_versions (
 protocol_id text not null references public.vision_protocols(protocol_id),
 version text not null check (version ~ '^\d+\.\d+\.\d+$'),
 document jsonb not null,
 document_sha256 text not null check (document_sha256 ~ '^[0-9a-f]{64}$'),
 created_at timestamptz not null default now(),
 primary key (protocol_id, version)
);

create table if not exists public.vision_protocol_vocabulary (
 protocol_id text not null references public.vision_protocols(protocol_id),
 kind text not null check (kind in ('view','region')),
 value text not null check (value ~ '^[a-z][a-z0-9_]{0,39}$'),
 required boolean not null default false,
 introduced_in text not null,
 primary key (protocol_id, kind, value)
);

alter table public.vision_protocols enable row level security;
alter table public.vision_protocol_versions enable row level security;
alter table public.vision_protocol_vocabulary enable row level security;
revoke all on public.vision_protocols, public.vision_protocol_versions, public.vision_protocol_vocabulary from public, anon;
grant select on public.vision_protocols, public.vision_protocol_versions, public.vision_protocol_vocabulary to authenticated, service_role;
create policy vision_protocols_read on public.vision_protocols for select to authenticated using (true);
create policy vision_protocol_versions_read on public.vision_protocol_versions for select to authenticated using (true);
create policy vision_protocol_vocabulary_read on public.vision_protocol_vocabulary for select to authenticated using (true);

-- Legacy values, verbatim from 105:14, 105:34, 106:17, 107:14.
insert into public.vision_protocols(protocol_id, category, product_attribute_schema_id, status) values
 ('saree-v1','apparel.saree','apparel.saree.v1','active'),
 ('cap-v0','headwear.cap','headwear.cap.v1','provisional')
on conflict do nothing;
insert into public.vision_protocol_vocabulary(protocol_id, kind, value, required, introduced_in) values
 ('saree-v1','view','overview',true,'1.0.0'),
 ('saree-v1','view','body_detail',true,'1.0.0'),
 ('saree-v1','view','border_detail',true,'1.0.0'),
 ('saree-v1','view','pallu_detail',true,'1.0.0'),
 ('saree-v1','view','motif_detail',false,'1.0.0'),
 ('saree-v1','region','body',false,'1.0.0'),
 ('saree-v1','region','border',false,'1.0.0'),
 ('saree-v1','region','pallu',false,'1.0.0'),
 ('saree-v1','region','motif',false,'1.0.0'),
 ('cap-v0','view','front',true,'0.1.0'),
 ('cap-v0','view','side',false,'0.1.0'),
 ('cap-v0','view','rear',false,'0.1.0'),
 ('cap-v0','view','top',false,'0.1.0'),
 ('cap-v0','view','interior',false,'0.1.0'),
 ('cap-v0','view','detail',false,'0.1.0'),
 ('cap-v0','region','whole',false,'0.1.0'),
 ('cap-v0','region','crown',false,'0.1.0'),
 ('cap-v0','region','visor',false,'0.1.0'),
 ('cap-v0','region','closure',false,'0.1.0'),
 ('cap-v0','region','decoration',false,'0.1.0'),
 ('cap-v0','region','interior',false,'0.1.0')
on conflict do nothing;
-- vision_protocol_versions documents are inserted by the deploy step from lib/vision/category
-- (JSON + sha256), so the database copy is the same bytes the application validated.

create or replace function public.vision_protocol_allows(p_protocol text, p_kind text, p_value text)
returns boolean language sql stable security invoker set search_path = public as $$
 select exists(select 1 from public.vision_protocol_vocabulary where protocol_id = p_protocol and kind = p_kind and value = p_value);
$$;

-- Drop only the three legacy vocabulary checks, located by definition so generated names do not matter.
do $$
declare r record;
begin
 for r in
  select c.conrelid::regclass as tbl, c.conname from pg_constraint c
  where c.contype = 'c' and (
   (c.conrelid = 'public.vision_capture_sessions'::regclass and pg_get_constraintdef(c.oid) like '%protocol%saree-v1%')
   or (c.conrelid = 'public.vision_capture_session_assets'::regclass and pg_get_constraintdef(c.oid) like '%view_role%overview%')
   or (c.conrelid in ('public.vision_region_observations'::regclass, 'public.vision_region_specialist_evidence'::regclass) and pg_get_constraintdef(c.oid) like '%region_type%pallu%'))
 loop
  execute format('alter table %s drop constraint %I', r.tbl, r.conname);
 end loop;
end $$;

alter table public.vision_capture_sessions
 add constraint vision_capture_sessions_protocol_fk foreign key (protocol) references public.vision_protocols(protocol_id);

-- A view or region is valid for the session's protocol. Same refusal codes callers already handle.
create or replace function public.vision_protocol_vocabulary_guard() returns trigger
language plpgsql security invoker set search_path = public as $$
declare v_protocol text;
begin
 select protocol into v_protocol from public.vision_capture_sessions where id = new.session_id;
 if tg_table_name = 'vision_capture_session_assets' then
  if not public.vision_protocol_allows(v_protocol, 'view', new.view_role) then raise exception 'invalid_view' using errcode = '23514'; end if;
 elsif not public.vision_protocol_allows(v_protocol, 'region', new.region_type) then
  raise exception 'invalid_region' using errcode = '23514';
 end if;
 return new;
end $$;

drop trigger if exists vision_capture_session_assets_vocabulary on public.vision_capture_session_assets;
create trigger vision_capture_session_assets_vocabulary before insert or update of view_role, session_id on public.vision_capture_session_assets
 for each row execute function public.vision_protocol_vocabulary_guard();
drop trigger if exists vision_region_observations_vocabulary on public.vision_region_observations;
create trigger vision_region_observations_vocabulary before insert or update of region_type, session_id on public.vision_region_observations
 for each row execute function public.vision_protocol_vocabulary_guard();
drop trigger if exists vision_region_specialist_evidence_vocabulary on public.vision_region_specialist_evidence;
create trigger vision_region_specialist_evidence_vocabulary before insert or update of region_type, session_id on public.vision_region_specialist_evidence
 for each row execute function public.vision_protocol_vocabulary_guard();

-- A session's protocol cannot change after assets are attached.
create or replace function public.vision_capture_session_protocol_frozen() returns trigger
language plpgsql security invoker set search_path = public as $$
begin
 if new.protocol is distinct from old.protocol and exists(select 1 from public.vision_capture_session_assets where session_id = old.id) then
  raise exception 'protocol_frozen' using errcode = '23514';
 end if;
 return new;
end $$;
drop trigger if exists vision_capture_sessions_protocol_frozen on public.vision_capture_sessions;
create trigger vision_capture_sessions_protocol_frozen before update of protocol on public.vision_capture_sessions
 for each row execute function public.vision_capture_session_protocol_frozen();

-- Vocabulary is append-only so historical rows never lose their meaning.
create or replace function public.vision_protocol_vocabulary_append_only() returns trigger
language plpgsql security invoker set search_path = public as $$
begin raise exception 'vocabulary_append_only' using errcode = '23514'; end $$;
drop trigger if exists vision_protocol_vocabulary_append_only on public.vision_protocol_vocabulary;
create trigger vision_protocol_vocabulary_append_only before update or delete on public.vision_protocol_vocabulary
 for each row execute function public.vision_protocol_vocabulary_append_only();

commit;
