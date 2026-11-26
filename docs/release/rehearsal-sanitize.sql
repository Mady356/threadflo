-- RESTORED-COPY ONLY. Neutralises integrations on the isolated rehearsal copy immediately after restore and BEFORE
-- any application, worker or person connects. The only technical guard is a session flag
-- (`set app.rehearsal_copy = 'yes'`); production cannot be told apart by SQL alone, so the operator must run this
-- only in the copy project's SQL editor/connection. Without the flag nothing changes. Reports counts only.
create temporary table sanitize_report(step text, rows bigint);
do $$
declare n bigint;
begin
  -- Guard inside the same block: without the session flag nothing below runs, whatever the client's error mode.
  if current_setting('app.rehearsal_copy', true) is distinct from 'yes' then
    raise exception 'set app.rehearsal_copy = yes in this session first (rehearsal copy only)';
  end if;
  -- Accounting (Zoho) and ERP connections: tokens are ciphertext under the production key; also remove and disconnect.
  if to_regclass('public.accounting_connections') is not null then
    update public.accounting_connections set status = 'disconnected', access_token_ciphertext = null, encrypted_refresh_token = null, access_token_expires_at = null;
    get diagnostics n = row_count; insert into sanitize_report values ('accounting_connections disconnected', n);
  end if;
  if to_regclass('public.erp_connections') is not null then
    update public.erp_connections set status = 'disconnected', secret_ciphertext = null;
    get diagnostics n = row_count; insert into sanitize_report values ('erp_connections disconnected', n);
  end if;
  -- WhatsApp: disable every connection so nothing can send; drop pending outbound work.
  if to_regclass('public.comms_connections') is not null then
    update public.comms_connections set status = 'disabled', status_detail = 'rehearsal copy';
    get diagnostics n = row_count; insert into sanitize_report values ('comms_connections disabled', n);
  end if;
  if to_regclass('public.comms_outbox') is not null then
    update public.comms_outbox set status = 'failed', reason = 'rehearsal copy' where status in ('ready', 'submitting');
    get diagnostics n = row_count; insert into sanitize_report values ('comms_outbox ready/submitting → failed', n);
  end if;
  -- Bridge desktop agents and outbound accounting/financial queues.
  if to_regclass('public.bridge_devices') is not null then
    update public.bridge_devices set revoked_at = coalesce(revoked_at, now());
    get diagnostics n = row_count; insert into sanitize_report values ('bridge_devices revoked', n);
  end if;
  if to_regclass('public.bridge_cloud_outbox') is not null then
    update public.bridge_cloud_outbox set claim_token = null where claim_token is not null;
    get diagnostics n = row_count; insert into sanitize_report values ('bridge_cloud_outbox claims cleared', n);
  end if;
  -- Invitations: no email links from the copy can be redeemed.
  if to_regclass('public.business_invitations') is not null then
    update public.business_invitations set status = 'revoked' where status = 'pending';
    get diagnostics n = row_count; insert into sanitize_report values ('business_invitations revoked', n);
  end if;
end $$;
select jsonb_object_agg(step, rows) sanitized from sanitize_report;
