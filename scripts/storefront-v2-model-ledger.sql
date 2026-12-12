-- Local-only private fixture ledger; never applied to hosted infrastructure by this delivery.
create schema if not exists storefront_model_fixture;
create table if not exists storefront_model_fixture.grants (
 id text primary key,business_id text not null,entity_id text not null,approved_by text not null,
 grant_hash text not null,payload jsonb not null,max_calls integer not null check(max_calls>0),max_cost_micros bigint not null check(max_cost_micros>0),expires_at timestamptz not null,created_at timestamptz not null default now()
);
create table if not exists storefront_model_fixture.reservations (
 id uuid primary key,grant_id text not null references storefront_model_fixture.grants(id),business_id text not null,entity_id text not null,operation_id uuid not null,request_hash text not null,
 cost_ceiling_micros bigint not null check(cost_ceiling_micros>=0),input_ceiling integer not null check(input_ceiling>=0),output_ceiling integer not null check(output_ceiling>=0),
 status text not null check(status in ('reserved','completed','uncertain','rejected')),actual_input integer,actual_output integer,created_at timestamptz not null default now(),settled_at timestamptz,
 unique(grant_id,operation_id)
);
create table if not exists storefront_model_fixture.revocations (
 grant_id text primary key references storefront_model_fixture.grants(id),business_id text not null,entity_id text not null,revoked_by text not null,created_at timestamptz not null default now()
);
create or replace function storefront_model_fixture.immutable_grant() returns trigger language plpgsql as $$begin raise exception 'Model grants and revocations are append only';end$$;
drop trigger if exists immutable_model_grants on storefront_model_fixture.grants;
create trigger immutable_model_grants before update or delete on storefront_model_fixture.grants for each row execute function storefront_model_fixture.immutable_grant();
drop trigger if exists immutable_model_revocations on storefront_model_fixture.revocations;
create trigger immutable_model_revocations before update or delete on storefront_model_fixture.revocations for each row execute function storefront_model_fixture.immutable_grant();
create or replace function storefront_model_fixture.reservation_guard() returns trigger language plpgsql as $$begin
 if TG_OP='DELETE' then raise exception 'Model reservations cannot be deleted';end if;
 if (new.id,new.grant_id,new.business_id,new.entity_id,new.operation_id,new.request_hash,new.cost_ceiling_micros,new.input_ceiling,new.output_ceiling,new.created_at) is distinct from (old.id,old.grant_id,old.business_id,old.entity_id,old.operation_id,old.request_hash,old.cost_ceiling_micros,old.input_ceiling,old.output_ceiling,old.created_at) then raise exception 'Model reservation ceilings and identity are immutable';end if;
 if old.status<>'reserved' then raise exception 'Model settlement is immutable';end if;
 return new;
end$$;
drop trigger if exists immutable_model_reservations on storefront_model_fixture.reservations;
create trigger immutable_model_reservations before update or delete on storefront_model_fixture.reservations for each row execute function storefront_model_fixture.reservation_guard();
alter table storefront_model_fixture.grants enable row level security;
alter table storefront_model_fixture.reservations enable row level security;
alter table storefront_model_fixture.revocations enable row level security;
revoke all on schema storefront_model_fixture from public;
revoke all on all tables in schema storefront_model_fixture from public;
do $$begin
 if exists(select 1 from pg_roles where rolname='anon') then revoke all on schema storefront_model_fixture from anon;revoke all on all tables in schema storefront_model_fixture from anon;end if;
 if exists(select 1 from pg_roles where rolname='authenticated') then revoke all on schema storefront_model_fixture from authenticated;revoke all on all tables in schema storefront_model_fixture from authenticated;end if;
end$$;
