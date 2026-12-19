begin;

-- Keep a physical observation separate from the native submission status.
alter table public.print_jobs
  add column operator_outcome text check (operator_outcome in ('printed', 'missing', 'closed')),
  add column operator_reviewed_at timestamptz,
  add column operator_reviewed_by uuid references auth.users(id);

create index print_jobs_desktop_order_idx
  on public.print_jobs (business_id, printer_id, created_at desc, id desc);

commit;
