begin;

-- Staff can join with a Google account instead of a code sent by SMS (Maadhavan, 26 Dec 2026).
-- A link without a phone number works once. Whoever opens it asks to join, and has no access until an
-- owner or admin lets them in. Links that carry a phone number keep the verified-phone path unchanged.

alter table business_invitations
  alter column phone_e164 drop not null,
  add column requested_by uuid references auth.users(id) on delete set null,
  add column requested_email text,
  add column requested_name text,
  add column requested_phone text,
  add column requested_at timestamptz,
  add column decided_by uuid references auth.users(id) on delete set null,
  add column decided_at timestamptz;

alter table business_invitations
  drop constraint business_invitations_role_check,
  add constraint business_invitations_role_check check (role in ('admin','manager','purchase','production','sales')),
  drop constraint business_invitations_status_check,
  add constraint business_invitations_status_check
    check (status in ('pending','requested','accepted','declined','revoked','expired'));

create index business_invitations_requested_by_idx on business_invitations(requested_by, requested_at desc)
  where requested_by is not null;

comment on column business_invitations.requested_phone is
  'As typed by the person. Nobody has verified it: never use it to sign in, to reset access or to send anything private.';

-- Kept here, not on user_profiles: every member of a business can read its user_profiles rows.
alter table business_memberships add column mobile_number text
  check (mobile_number is null or mobile_number ~ '^\+[0-9]{7,15}$');
comment on column business_memberships.mobile_number is
  'As typed by the person. Nobody has verified it: never use it to sign in, to reset access or to send anything private.';

-- What a new business has chosen on its setup screen. Businesses created before this have no row.
create table business_setup (
  business_id uuid primary key references businesses(id) on delete cascade,
  stock_choice text check (stock_choice in ('fresh','lists','team')),
  records_today text check (records_today in ('tally','vyapar','zoho','other','excel','paper')),
  chosen_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);
alter table business_setup enable row level security;
revoke all on business_setup from public, anon, authenticated;
grant select, insert, update, delete on business_setup to service_role;

-- The server verifies the signed-in account and its confirmed email before calling this command.
create function public.request_staff_invitation(p_token_hash text, p_actor uuid, p_email text, p_name text, p_phone text)
returns jsonb language plpgsql volatile security invoker set search_path = public, pg_temp as $$
declare
  invitation business_invitations%rowtype;
begin
  if p_actor is null or length(trim(coalesce(p_email,''))) = 0 then
    raise exception 'staff_request_identity' using errcode = '42501';
  end if;
  if coalesce(p_phone,'') !~ '^\+[0-9]{7,15}$' then
    raise exception 'staff_request_phone' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('staff-invite:'||p_actor::text, 0));
  select * into invitation from business_invitations where token_hash = p_token_hash for update;
  if not found then raise exception 'staff_invite_missing'; end if;
  -- A link made for one phone number still needs that phone.
  if invitation.phone_e164 is not null then raise exception 'staff_invite_phone' using errcode = '42501'; end if;

  if invitation.status in ('requested','accepted') then
    if invitation.requested_by is distinct from p_actor then raise exception 'staff_invite_used'; end if;
    if invitation.status = 'requested' then
      update business_invitations set requested_email = lower(trim(p_email)), requested_phone = p_phone,
        requested_name = nullif(left(trim(coalesce(p_name,'')),160),'') where id = invitation.id;
    end if;
    return jsonb_build_object('status', invitation.status);
  end if;

  if invitation.status <> 'pending' or invitation.expires_at <= statement_timestamp() then
    raise exception 'staff_invite_closed';
  end if;
  -- Someone already in the business does not use up a link meant for another person.
  if exists (select 1 from business_memberships where business_id = invitation.business_id and user_id = p_actor)
    or exists (select 1 from user_profiles where business_id = invitation.business_id and user_id = p_actor) then
    return jsonb_build_object('status', 'member');
  end if;

  update business_invitations set status = 'requested', requested_by = p_actor, requested_at = clock_timestamp(),
    requested_email = lower(trim(p_email)), requested_phone = p_phone,
    requested_name = nullif(left(trim(coalesce(p_name,'')),160),''), decided_by = null, decided_at = null
    where id = invitation.id;
  return jsonb_build_object('status', 'requested');
end $$;

-- Letting someone in creates membership, role and first branch access together, once.
create function public.decide_staff_request(p_business uuid, p_invitation uuid, p_requester uuid, p_actor uuid, p_let_in boolean)
returns jsonb language plpgsql volatile security invoker set search_path = public, pg_temp as $$
declare
  invitation business_invitations%rowtype;
  active_business uuid;
  active_role text;
  added boolean;
begin
  if p_let_in is null or not exists (
    select 1 from user_profiles where user_id = p_actor and business_id = p_business and role in ('owner','admin')
  ) then raise exception 'staff_decision_denied' using errcode = '42501'; end if;
  -- The same lock the requester takes, before the row lock, so the two commands cannot deadlock.
  perform pg_advisory_xact_lock(hashtextextended('staff-invite:'||p_requester::text, 0));
  select * into invitation from business_invitations where id = p_invitation and business_id = p_business for update;
  if not found then raise exception 'staff_invite_missing'; end if;
  -- The decision is about the person who was on screen, not whoever holds the request now.
  if p_requester is null or invitation.requested_by is distinct from p_requester then
    raise exception 'staff_request_changed';
  end if;
  if invitation.status = 'accepted' and p_let_in then return jsonb_build_object('status','accepted'); end if;
  if invitation.status = 'declined' and not p_let_in then return jsonb_build_object('status','declined'); end if;
  if invitation.status <> 'requested' then raise exception 'staff_request_closed'; end if;

  if not p_let_in then
    update business_invitations set status = 'declined', decided_by = p_actor, decided_at = clock_timestamp()
      where id = invitation.id;
    return jsonb_build_object('status','declined');
  end if;

  -- Owners who signed up by email have a profile but no membership row. Without one they could not switch back.
  select business_id, role into active_business, active_role from user_profiles where user_id = p_requester;
  if active_business is not null and active_business <> p_business then
    insert into business_memberships(business_id, user_id, role) values (active_business, p_requester, active_role)
      on conflict (business_id, user_id) do nothing;
  end if;

  insert into business_memberships(business_id, user_id, role, mobile_number)
    values (p_business, p_requester, invitation.role, invitation.requested_phone)
    on conflict (business_id, user_id) do nothing;
  added := found;
  if added and invitation.role in ('sales','purchase','production') then
    insert into entity_access(user_id, company_entity_id, permissions)
      select p_requester, branch.id, '{"view":true}'::jsonb from (
        select e.id from company_entities e join business_groups g on g.id = e.business_group_id
        where (g.id = p_business or g.auth_business_id = p_business) and e.is_active is distinct from false
        order by e.created_at, e.id limit 1
      ) branch where not exists (
        select 1 from entity_access a where a.user_id = p_requester and a.company_entity_id = branch.id);
  end if;
  insert into user_profiles(user_id, business_id, full_name, role)
    values (p_requester, p_business, invitation.full_name, invitation.role) on conflict (user_id) do nothing;
  update business_invitations set status = 'accepted', accepted_by = p_requester, accepted_at = clock_timestamp(),
    decided_by = p_actor, decided_at = clock_timestamp() where id = invitation.id;
  return jsonb_build_object('status','accepted');
end $$;

-- Unchanged from 20261207002036 except the null check: a link without a phone number must never pass the phone
-- path, and comparing a number with null let any number through.
create or replace function public.accept_staff_phone_invitation(p_token_hash text,p_actor uuid,p_phone text)
returns jsonb language plpgsql volatile security invoker set search_path=public,pg_temp as $$
declare
  invitation business_invitations%rowtype;
  active_business uuid;
  active_role text;
  member_role text;
  display_name text;
begin
  if p_actor is null or length(regexp_replace(coalesce(p_phone,''),'[^0-9]','','g')) not between 7 and 15 then
    raise exception 'staff_invite_phone' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('staff-invite:'||p_actor::text,0));
  select * into invitation from business_invitations where token_hash=p_token_hash for update;
  if not found then raise exception 'staff_invite_missing'; end if;
  if invitation.phone_e164 is null then raise exception 'staff_invite_phone' using errcode='42501'; end if;
  if regexp_replace(invitation.phone_e164,'[^0-9]','','g')<>regexp_replace(p_phone,'[^0-9]','','g') then
    raise exception 'staff_invite_phone' using errcode='42501';
  end if;
  if invitation.status='accepted' then
    if invitation.accepted_by is distinct from p_actor then raise exception 'staff_invite_used'; end if;
  elsif invitation.status='pending' and invitation.expires_at>statement_timestamp() then
    select business_id,role into active_business,active_role from user_profiles where user_id=p_actor;
    member_role:=case when active_business=invitation.business_id then active_role else invitation.role end;
    insert into business_memberships(business_id,user_id,role)
      values(invitation.business_id,p_actor,member_role) on conflict (business_id,user_id) do nothing;
    if found and member_role in ('sales','purchase','production') then
      insert into entity_access(user_id,company_entity_id,permissions)
        select p_actor,branch.id,'{"view":true}'::jsonb from (
          select e.id from company_entities e join business_groups g on g.id=e.business_group_id
          where (g.id=invitation.business_id or g.auth_business_id=invitation.business_id) and e.is_active is distinct from false
          order by e.created_at,e.id limit 1
        ) branch where not exists(select 1 from entity_access a where a.user_id=p_actor and a.company_entity_id=branch.id);
    end if;
    update business_invitations set status='accepted',accepted_by=p_actor,accepted_at=clock_timestamp()
      where id=invitation.id;
  else
    raise exception 'staff_invite_closed';
  end if;
  select role into member_role from business_memberships where user_id=p_actor and business_id=invitation.business_id;
  if member_role is null then raise exception 'staff_invite_closed'; end if;
  insert into user_profiles(user_id,business_id,full_name,role)
    values(p_actor,invitation.business_id,invitation.full_name,member_role) on conflict (user_id) do nothing;
  select business_id into active_business from user_profiles where user_id=p_actor;
  select name into display_name from businesses where id=invitation.business_id;
  return jsonb_build_object('businessId',invitation.business_id,'businessName',display_name,'role',member_role,
    'needsSwitch',active_business<>invitation.business_id,'activeBusinessId',active_business);
end $$;

revoke all on function public.request_staff_invitation(text,uuid,text,text,text) from public, anon, authenticated;
revoke all on function public.decide_staff_request(uuid,uuid,uuid,uuid,boolean) from public, anon, authenticated;
grant execute on function public.request_staff_invitation(text,uuid,text,text,text) to service_role;
grant execute on function public.decide_staff_request(uuid,uuid,uuid,uuid,boolean) to service_role;
notify pgrst, 'reload schema';
commit;
