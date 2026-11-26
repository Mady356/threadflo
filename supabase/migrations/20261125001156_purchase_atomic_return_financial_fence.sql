begin;

-- Check the reviewed financial revision once, after the existing inventory and
-- purchase locks and before any allocation is committed. Checking inside the
-- loop mistakes this atomic batch's own first return for a concurrent writer.
-- The installed replacement added the same fence both before and inside the
-- loop. Require both exact copies, remove them, then install one outer fence.
-- Per-allocation source, cursor, custody, quantity and value guards stay intact.
do $migration$
declare definition text;
  guard text := $guard$
 if p_basis is null then
  if exists(select 1 from purchase_amount_adjustments where purchase_id=p_purchase) then raise exception 'adjusted_purchase_requires_source_basis';end if;
 elsif p_basis->>'financialVersion' is distinct from (purchase_financial_state(p_business,p_group,p_actor,p.id)->>'version') then raise exception 'return_financial_basis_changed' using errcode='40001';end if;
 $guard$;
  anchor text := ' for line in select value from jsonb_array_elements(p_lines) loop';
begin
  select pg_get_functiondef('public.purchase_return_batch(uuid,uuid,uuid,uuid,uuid,date,text,jsonb,boolean,jsonb)'::regprocedure) into definition;
  if length(definition)-length(replace(definition,guard,'')) <> 2*length(guard)
    or length(definition)-length(replace(definition,anchor,'')) <> length(anchor)
  then raise exception 'review_installed_purchase_return_financial_fence'; end if;
  definition := replace(definition,guard,'');
  execute replace(definition,anchor,guard||anchor);
end $migration$;

notify pgrst,'reload schema';
commit;
