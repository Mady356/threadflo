begin;

-- A customer reference can be uploaded while its Sales Order is still a local draft.
-- Purchase product photographs continue to require their saved voucher line.
alter table public.capture_assets drop constraint capture_assets_target_type_check;
alter table public.capture_assets add constraint capture_assets_target_type_check check (
  target_type in ('draft', 'product') or (
    target_type = 'sales_order_reference' and mode = 'product' and capture_method = 'upload'
    and target_id ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    and line_id is not null
    and line_id ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    and page_id = id
  )
);

-- Preserve the group, entity, order, line, uploader, retention and stored-original
-- checks in the current command, including references saved by earlier releases.
do $$
declare
  definition text := pg_get_functiondef('public.sales_order_command(uuid,uuid,uuid,uuid,uuid,text,jsonb)'::regprocedure);
  anchor text := 'c.target_type=''draft'' and c.target_id=p_document->>''id'' and c.line_id=line->>''id''';
begin
  if position(anchor in definition) = 0 then
    raise exception 'sales_order_reference_scope_anchor_missing';
  end if;
  execute replace(definition, anchor,
    'c.target_type in (''draft'',''sales_order_reference'') and c.target_id=p_document->>''id'' and c.line_id=line->>''id''');
end $$;
commit;
