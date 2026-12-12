-- Apply to the isolated merchant staging database only. These reads support
-- authenticated status screens without exposing device secrets or ERP tokens.
begin;
do $guard$
begin
  if not exists (select 1 from public.businesses where name = 'Palitu Founder Acceptance') then
    raise exception 'Expected synthetic staging workspace';
  end if;
end
$guard$;
grant select (id,business_id,location_id,name,os,os_version,bridge_version,revoked_at,paired_at,last_seen_at,health,discovered_printers,discovered_at,discovery_requested_at) on public.bridge_devices to service_role;
grant select (id,business_id,provider,display_name,is_primary,status,connection_mode,device_id,config,last_sync_at,last_health_at,last_error_code,created_at,disconnected_at) on public.erp_connections to service_role;
grant select (business_id,settings) on public.bridge_settings to service_role;
grant select on public.printers to service_role;
grant select (id,business_id,status,kind,template_snapshot,printer_id,error_code,quantity,labels_printed,started_at,created_at) on public.print_jobs to service_role;
grant select (id,business_id,status,title,connection_id,device_id,is_idempotent,error_code,category,started_at,created_at,operation,completed_at) on public.sync_jobs to service_role;
grant select (business_id,company_entity_id,connection_id,connection_scope,enabled) on public.bridge_automation to service_role;
grant select (business_id,id,provider,status,provider_organization_id,provider_organization_name) on public.accounting_connections to service_role;
grant select (business_id,company_entity_id,connection_id,organization_id,enabled,reviewed_at) on public.bridge_cloud_settings to service_role;
grant select (business_id,connection_id,connection_scope,record_id,status,error,sync_job_id) on public.bridge_financial_outbox to service_role;
grant select (business_id,connection_id,connection_scope,visit_id,status,sync_job_id,error) on public.bridge_sale_outbox to service_role;
grant select (business_id,connection_id,organization_id,record_id,kind,status,error) on public.bridge_cloud_outbox to service_role;
grant select (connection_scope,entity_id,entity_type,error_message) on public.sync_jobs to service_role;
commit;
