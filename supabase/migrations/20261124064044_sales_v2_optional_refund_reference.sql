begin;
-- Optional external text is not the identity of an actual refund. Keep the
-- original operation/actor/source locks, explicit money-sent attestation and
-- the existing atomic refund command. No historical request is rewritten.
do $$declare definition text;anchor text;begin
 select pg_get_functiondef('public.sales_v2_adjust_amount(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb)'::regprocedure) into definition;
 anchor:='length(trim(coalesce(p_request->>''paymentReference'',''''))) not between 1 and 200';
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'optional_adjustment_refund_reference_anchor_missing';end if;
 definition:=replace(definition,anchor,'jsonb_typeof(p_request->''paymentReference'') is distinct from ''string'' or length(p_request->>''paymentReference'')>200');
 execute definition;
 -- The actual-return hook lives in this exact private finance wrapper after
 -- the fulfilment wrapper rename; patching the public delegator would not
 -- update the authoritative check.
 select pg_get_functiondef('public.sales_visit_before_v2_fulfilment(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into definition;
 anchor:='length(trim(coalesce(p_payload#>>''{actualRefund,reference}'',''''))) not between 1 and 200';
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'optional_return_refund_reference_anchor_missing';end if;
 definition:=replace(definition,anchor,'jsonb_typeof(p_payload#>''{actualRefund,reference}'') is distinct from ''string'' or length(p_payload#>>''{actualRefund,reference}'')>200');
 execute definition;
end $$;
create function public.sales_v2_optional_refund_reference_version() returns integer
 language sql stable security invoker set search_path='' as $$select 1$$;
revoke all on function public.sales_v2_optional_refund_reference_version() from public,anon,authenticated;
grant execute on function public.sales_v2_optional_refund_reference_version() to service_role;
notify pgrst,'reload schema';
commit;
