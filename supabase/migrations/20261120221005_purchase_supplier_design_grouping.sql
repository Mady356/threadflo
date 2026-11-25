begin;

-- A supplier article is one design, even when its invoice rows have different
-- colours, sizes or OCR descriptions. Preserve all source financial rows and
-- physical receipt partitions; never merge historical product records here.
alter function public.preview_retail_purchase(uuid,uuid,jsonb)
  rename to preview_retail_purchase_before_article_grouping;

create function public.preview_retail_purchase(
  p_business uuid, p_group uuid, p_document jsonb
) returns jsonb
language plpgsql stable security invoker set search_path=public as $$
declare
  result jsonb;
  item jsonb;
  article text;
  chosen jsonb;
  identities jsonb := '{}';
  new_codes jsonb := '{}';
  article_units jsonb := '{}';
  unit_key text;
  mapped jsonb := '[]';
begin
  -- Retain installed supplier/business authorization, exact matching, archived
  -- mapping guards and validation of every explicit product selection.
  result := preview_retail_purchase_before_article_grouping(
    p_business, p_group, p_document
  );

  for item in select value from jsonb_array_elements(result->'lines') loop
    article := item_identity_key(item->>'supplierCode');
    if article = '' then continue; end if;
    unit_key := lower(trim(coalesce(nullif(item->>'unit',''),'pcs')));
    if unit_key in ('pc','pcs','piece','pieces') then unit_key := 'pcs'; end if;
    if article_units ? article and article_units->>article <> unit_key then
      raise exception 'item_unit_changed_review_again';
    end if;
    article_units := jsonb_set(article_units, array[article], to_jsonb(unit_key));
    if nullif(item->>'pid','') is null then continue; end if;
    chosen := identities->article;
    if chosen is not null and chosen->>'pid' <> item->>'pid' then
      raise exception 'same_article_selection_conflict';
    end if;
    identities := jsonb_set(identities, array[article], item);
  end loop;

  for item in select value from jsonb_array_elements(result->'lines') loop
    article := item_identity_key(item->>'supplierCode');
    chosen := identities->article;
    if article <> '' and chosen is not null then
      -- One reviewed historical choice applies to the same article's other rows,
      -- but only if that exact product is an authorized candidate for each row.
      if not exists(
        select 1 from jsonb_array_elements((item->>'matchCandidates')::jsonb) c
        where c->>'id' = chosen->>'pid'
      ) then raise exception 'selected_design_changed'; end if;
      item := item || jsonb_build_object(
        'pid', chosen->>'pid', 'code', chosen->>'code',
        'purchaseNewItem', false, 'purchaseMatch', 'exact', 'needsSetup', false
      );
    elsif article <> '' and item->>'purchaseMatch' = 'new' then
      -- The first source row provides a new design's naming basis. Another
      -- colour's inferred category must not mint a different business code.
      if new_codes ? article then
        item := jsonb_set(item, '{code}', new_codes->article);
      else
        new_codes := jsonb_set(new_codes, array[article], item->'code');
      end if;
    end if;
    mapped := mapped || jsonb_build_array(item);
  end loop;
  return jsonb_set(result, '{lines}', mapped);
end $$;

revoke all on function public.preview_retail_purchase(uuid,uuid,jsonb)
  from public,anon,authenticated;
grant execute on function public.preview_retail_purchase(uuid,uuid,jsonb)
  to service_role;
revoke all on function public.preview_retail_purchase_before_article_grouping(uuid,uuid,jsonb)
  from public,anon,authenticated;
grant execute on function public.preview_retail_purchase_before_article_grouping(uuid,uuid,jsonb)
  to service_role;

notify pgrst,'reload schema';
commit;
