-- Owner-only approval templates for the research database (migration 015).
-- Run with psql as the research owner, supplying every :'value' out of band, after the deployment row exists.
-- Each provider also needs the matching research.live_provider_approvals row and RESEARCH_LIVE_PROVIDERS entry.
-- Leave research_connection_id null; bind it only after you confirm the enrolled account in the provider console:
--   update research.trial_provider_approvals set research_connection_id = :'connection_id' where id = :'approval_id';

-- Shopify: shop GID from Admin → Settings → (or the identity call), origin is the exact myshopify host.
insert into research.trial_provider_approvals (deployment_id,environment_id,build_digest,tenant_id,provider,approval_reference,adapter_version,
  external_account_id,provider_origin,identity_origin,datasets,collection_start,collection_end,enroll_until,expires_at)
values (:'deployment_id',:'env_id',:'image_digest',:'tenant_id','shopify.research',:'approval_ref','0.2.0',
  :'shop_gid','https://threadflo-test-textiles.myshopify.com','https://threadflo-test-textiles.myshopify.com',
  '{shop,orders}',:'seed_day'::date,(:'seed_day'::date + 1),now()+interval '30 minutes',now()+interval '1 day');

-- Razorpay: merchant account ID acc_…; collection_end is the exclusive day after the payment day.
insert into research.trial_provider_approvals (deployment_id,environment_id,build_digest,tenant_id,provider,approval_reference,adapter_version,
  external_account_id,provider_origin,identity_origin,datasets,collection_start,collection_end,enroll_until,expires_at)
values (:'deployment_id',:'env_id',:'image_digest',:'tenant_id','razorpay.research',:'approval_ref','0.2.0',
  :'merchant_account_id','https://api.razorpay.com','https://auth.razorpay.com',
  '{payments}',:'payment_day'::date,(:'payment_day'::date + 1),now()+interval '30 minutes',now()+interval '1 day');

-- Shiprocket: numeric company ID; the exception reference must equal the one recorded in your chat approval.
insert into research.trial_provider_approvals (deployment_id,environment_id,build_digest,tenant_id,provider,approval_reference,adapter_version,
  external_account_id,provider_origin,datasets,collection_start,collection_end,enroll_until,expires_at,broad_credential_exception)
values (:'deployment_id',:'env_id',:'image_digest',:'tenant_id','shiprocket',:'approval_ref','0.2.0',
  :'company_id','https://apiv2.shiprocket.in','{orders}',:'seed_day'::date,:'seed_day'::date,
  now()+interval '30 minutes',now()+interval '1 day',:'exception_ref');

-- Delhivery staging: account ID from the report authorization; cohort comes from the uploaded staging report.
insert into research.trial_provider_approvals (deployment_id,environment_id,build_digest,tenant_id,provider,approval_reference,adapter_version,
  external_account_id,provider_origin,datasets,enroll_until,expires_at,broad_credential_exception)
values (:'deployment_id',:'env_id',:'image_digest',:'tenant_id','delhivery.staging',:'approval_ref','0.2.0',
  :'account_id','https://staging-express.delhivery.com','{known_awb_tracking}',
  now()+interval '30 minutes',now()+interval '1 day',:'exception_ref');

-- Meta: act_… sandbox ad account; structure datasets are full reads, Insights uses the exact inclusive day.
insert into research.trial_provider_approvals (deployment_id,environment_id,build_digest,tenant_id,provider,approval_reference,adapter_version,
  external_account_id,provider_origin,datasets,collection_start,collection_end,enroll_until,expires_at)
values (:'deployment_id',:'env_id',:'image_digest',:'tenant_id','meta.ads',:'approval_ref','0.1.0',
  :'ad_account_id','https://graph.facebook.com','{ad_account,campaigns,insights_account_daily}',
  :'seed_day'::date,:'seed_day'::date,now()+interval '30 minutes',now()+interval '1 day');

-- Emergency stop for any provider: irreversible; replace with a new row to resume.
-- update research.trial_provider_approvals set revoked_at = now() where id = :'approval_id';

-- Zoho Books US (first trial, Student Edition organization). Identity stage first: datasets {invoices}, connection null.
-- After the owner confirms the enrolled organization, bind it (the trigger requires the settings-only grant).
insert into research.trial_provider_approvals (deployment_id,environment_id,build_digest,tenant_id,provider,approval_reference,adapter_version,
  external_account_id,provider_origin,identity_origin,datasets,collection_start,collection_end,enroll_until,expires_at)
values (:'deployment_id',:'env_id',:'image_digest',:'tenant_id','zoho.books.com',:'approval_ref',:'zoho_adapter_version',
  :'organization_id','https://www.zohoapis.com','https://accounts.zoho.com','{invoices}',:'seed_day'::date,:'seed_day'::date,
  now()+interval '30 minutes',now()+interval '1 day');

-- Meta app sandbox (only after the owner approves META-SBX-2026-11-001). The waiver must equal 'meta-sandbox:' || account.
insert into research.trial_provider_approvals (deployment_id,environment_id,build_digest,tenant_id,provider,approval_reference,adapter_version,
  external_account_id,provider_origin,datasets,collection_start,collection_end,enroll_until,expires_at,business_check_exception)
values (:'deployment_id',:'env_id',:'image_digest',:'tenant_id','meta.ads',:'approval_ref','0.1.0',
  'act_1549531426935220','https://graph.facebook.com','{ad_account,campaigns,insights_account_daily}',
  :'seed_day'::date,:'seed_day'::date,now()+interval '30 minutes',now()+interval '1 day','meta-sandbox:act_1549531426935220');
