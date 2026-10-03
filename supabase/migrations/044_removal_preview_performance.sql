begin;
-- Read-only previews must not take write-blocking table locks. Confirmation
-- still performs the complete locked eligibility check; previews authorize nothing.
create or replace function manage_product_catalog(p_business uuid,p_group uuid,p_actor uuid,p_product uuid,p_apply boolean default false)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare p products%rowtype;history boolean;action text;
begin
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin','manager')) or not exists(select 1 from business_groups where id=p_group and (id=p_business or auth_business_id=p_business)) then raise exception 'catalog_access_denied';end if;
 -- Serialize eligibility with domain writes; do not zero stock or cancel work.
 if p_apply then
  lock table inventory_units,production_jobs,sales_visit_lines,purchase_line_items in share row exclusive mode;
  select * into p from products where id=p_product and business_group_id=p_group for update;
 else
  select * into p from products where id=p_product and business_group_id=p_group;
 end if;
 if not found then raise exception 'product_not_found';end if;
 if exists(select 1 from inventory_units where product_id=p_product and quantity>0 and status not in ('sold','written_off','archived'))
 or exists(select 1 from production_jobs where (product_id=p_product or workspace::text like '%'||p_product::text||'%') and status not in ('completed','closed','cancelled'))
 or exists(select 1 from sales_visit_lines l join sales_visits v on v.id=l.visit_id where l.product_id=p_product and v.status in ('active','confirmed') and l.handed+l.returned<l.quantity)
 then return jsonb_build_object('eligible',false,'reason','Active stock, customer allocations or open work must be resolved first.','productId',p_product);end if;
 history:=exists(select 1 from inventory_units where product_id=p_product) or exists(select 1 from purchase_line_items where product_id=p_product) or exists(select 1 from sales_visit_lines where product_id=p_product) or exists(select 1 from production_jobs where product_id=p_product) or exists(select 1 from inventory_movements where product_id=p_product);
 action:=case when history then 'archive' else 'discard' end;
 if p_apply and p.status<>'archived' then
  update products set status='archived',metadata=coalesce(metadata,'{}')||jsonb_build_object('catalog_action',action,'catalog_removed_at',now()),updated_at=now() where id=p_product;
  insert into product_catalog_events(product_id,business_id,actor_id,action) values(p_product,p_business,p_actor,action);
 end if;
 return jsonb_build_object('eligible',true,'action',action,'removed',p_apply,'productId',p_product,'historyPreserved',true);
end;$$;
commit;
