-- The logistics interpreter writes one derived-file event; raw-original
-- disclosure is independently audited by research.original_document().
create policy audit_logistics_interpretation on research.audit_events for insert to research_app
with check (actor=research.actor() and action='logistics_report_interpreted'
  and research.can(tenant_id,'read') and research.can(tenant_id,'import') and research.can(tenant_id,'sensitive'));
update research.store_meta set value='12' where key='schema_version';
