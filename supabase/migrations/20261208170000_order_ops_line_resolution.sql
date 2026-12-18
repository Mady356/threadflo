begin;

-- Protect the whole case episode. A later shortage or missing line check
-- must not erase a previously observed allocation conflict.
do $$
declare
  definition text;
  anchor constant text := '      update order_ops_cases set status=''resolved'',outcome=item->''evidence'',revision=revision+1,updated_at=clock_timestamp()';
  guard constant text := $guard$
      if c.kind='stock_blocked' and exists (
        select 1 from order_ops_history h
        where h.case_id=c.id and h.created_at>=c.episode_started_at
          and h.event in ('detected','evidence_updated','recurred')
          -- Older cases did not distinguish line-scoped conflicts in the finding.
          and coalesce((h.snapshot->'finding'->>'requiresOrderLineCheck')::boolean,
            h.snapshot->'finding'->>'message'='The required stock has an allocation conflict.')
          and (
            item->>'orderLineId' is distinct from c.subject
            or exists (
              select 1 from jsonb_array_elements(h.snapshot->'finding'->'evidence') as e
              where (e->>'observedAt')::timestamptz > (item->'evidence'->>'observedAt')::timestamptz
            )
          )
      ) then continue; end if;
$guard$;
begin
  select pg_get_functiondef('public.order_ops_case_command(uuid,uuid,uuid,uuid,integer,text,uuid,integer,jsonb)'::regprocedure)
    into strict definition;
  if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then
    raise exception 'order_ops_stock_resolution_anchor_missing';
  end if;
  execute replace(definition,anchor,guard||anchor);
end;
$$;

commit;
