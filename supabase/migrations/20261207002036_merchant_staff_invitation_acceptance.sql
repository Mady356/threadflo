begin;

-- The server verifies the phone with GoTrue before calling this command.
-- A verified invitation creates membership, role and initial branch access together.
create function public.accept_staff_phone_invitation(p_token_hash text,p_actor uuid,p_phone text)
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

revoke all on function public.accept_staff_phone_invitation(text,uuid,text) from public,anon,authenticated;
grant execute on function public.accept_staff_phone_invitation(text,uuid,text) to service_role;
notify pgrst,'reload schema';
commit;
