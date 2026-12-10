begin;

alter table public.order_ops_cases add column allocation_state jsonb not null default '[]'::jsonb;

-- Recheck all affected pairs in the transaction that owns the order's case
-- history. A clean result from an earlier run never substitutes for a missing
-- or partial check in the run that would resolve the case.
do $$
declare
  definition text;
  reopen constant text := '          outcome=null,revision=revision+1,updated_at=clock_timestamp()';
  before_outcomes constant text := '    for item in select value from jsonb_array_elements(p_data->''outcomes'') loop';
  before_resolution constant text := '      update order_ops_cases set status=''resolved'',outcome=item->''evidence'',revision=revision+1,updated_at=clock_timestamp()';
  reconcile constant text := $hook$
    if jsonb_typeof(p_data->'allocationReviews')='array' then
      declare
        review jsonb;
        updated_allocations jsonb;
      begin
        for c in select * from order_ops_cases
          where business_id=p_business and entity_id=p_entity and order_id=p_order
            and kind='stock_blocked' and status<>'resolved' for update
        loop
          select value into review from jsonb_array_elements(p_data->'allocationReviews')
            where value->>'subject'=c.subject;
          with previous as (
            select value row, value->>'reservationId' reservation, value->>'stockId' stock
            from jsonb_array_elements(c.allocation_state)
          ), checks as (
            select value row, value->>'reservationId' reservation, value->>'stockId' stock,
              (value->>'observedAt')::timestamptz observed_at
            from jsonb_array_elements(coalesce(review->'checks','[]'))
            where (value->>'observedAt')::timestamptz <= clock_timestamp()
          ), affected as (
            select reservation, stock from previous
            union
            select reservation, stock from checks where jsonb_array_length(row->'reasons')>0
          ), assessments as (
            select pair.reservation, pair.stock, p.row prior, x.row observed, x.observed_at,
              x.observed_at >= coalesce((p.row->>'observedAt')::timestamptz,'-infinity') current_check
            from affected pair
            left join previous p using (reservation,stock)
            left join checks x using (reservation,stock)
          )
          select coalesce(jsonb_agg(jsonb_build_object(
            'reservationId',reservation,'stockId',stock,
            'observedAt',case when current_check then observed->'observedAt' else prior->'observedAt' end,
            'lastConflictAt',case when current_check and jsonb_array_length(observed->'reasons')>0
              then observed->'observedAt' else prior->'lastConflictAt' end,
            'reasons',case when current_check then observed->'reasons' else prior->'reasons' end,
            'state',case
              when current_check and jsonb_array_length(observed->'reasons')>0 then 'conflict'
              when current_check and review->>'complete'='true' and jsonb_array_length(observed->'reasons')=0
                and observed_at > coalesce((prior->>'lastConflictAt')::timestamptz,'-infinity') then 'verified'
              else 'unverified' end
          ) order by reservation,stock),'[]') into updated_allocations from assessments;

          if updated_allocations is distinct from c.allocation_state then
            update order_ops_cases set allocation_state=updated_allocations,revision=revision+1,updated_at=clock_timestamp()
              where id=c.id returning * into c;
            insert into order_ops_history(case_id,revision,actor_id,event,snapshot)
              values(c.id,c.revision,p_actor,'allocation_reviewed',to_jsonb(c));
            changed:=changed+1;
          end if;
        end loop;
      end;
    end if;
$hook$;
  guard constant text := $guard$
      if c.allocation_state<>'[]'::jsonb and (
        item->>'orderLineId' is distinct from c.subject or not (p_data ? 'allocationReviews') or
        exists (select from jsonb_array_elements(c.allocation_state) allocation where allocation.value->>'state'<>'verified')
      ) then continue; end if;
$guard$;
begin
  select pg_get_functiondef('public.order_ops_case_command(uuid,uuid,uuid,uuid,integer,text,uuid,integer,jsonb)'::regprocedure)
    into strict definition;
  if (length(definition)-length(replace(definition,reopen,'')))/length(reopen)<>1 or
     (length(definition)-length(replace(definition,before_outcomes,'')))/length(before_outcomes)<>1 or
     (length(definition)-length(replace(definition,before_resolution,'')))/length(before_resolution)<>1 then
    raise exception 'order_ops_allocation_pair_anchor_missing';
  end if;
  definition:=replace(definition,reopen,
    '          allocation_state=case when status=''resolved'' then ''[]''::jsonb else allocation_state end,'||chr(10)||reopen);
  definition:=replace(definition,before_outcomes,reconcile||before_outcomes);
  execute replace(definition,before_resolution,guard||before_resolution);
end;
$$;

commit;
