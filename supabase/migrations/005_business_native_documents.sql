create table if not exists job_issue_slips (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references production_jobs(id),
  slip_number text not null unique,
  issued_to_party_id uuid references external_parties(id),
  product_id uuid references products(id),
  component_id uuid references product_components(id),
  quantity numeric not null default 1,
  instructions text not null,
  expected_return_date date,
  issued_by uuid references users(id),
  issue_date date not null default current_date,
  printable_url text,
  created_at timestamptz not null default now()
);

create table if not exists job_receive_records (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references production_jobs(id),
  received_by uuid references users(id),
  received_date date not null default current_date,
  quantity_received numeric not null default 0,
  quantity_rejected numeric not null default 0,
  returned_slip_media_id uuid,
  returned_product_media_id uuid,
  quality_status text not null default 'needs_review',
  karigar_quoted_rate numeric not null default 0,
  owner_agreed_rate numeric not null default 0,
  rate_difference numeric generated always as (karigar_quoted_rate - owner_agreed_rate) stored,
  rate_cut_reason text,
  approved_by uuid references users(id),
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists alteration_requests (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid references sale_entries(id),
  product_id uuid not null references products(id),
  customer_id uuid references customers(id),
  request_type text not null,
  instructions text not null,
  media_id uuid,
  charging_decision text not null check (charging_decision in ('customer_pays','store_absorbs','production_fault_free')),
  status text not null default 'open',
  linked_production_job_id uuid references production_jobs(id),
  created_at timestamptz not null default now()
);

create table if not exists purchase_returns (
  id uuid primary key default gen_random_uuid(),
  purchase_entry_id uuid not null references purchase_entries(id),
  supplier_id uuid references external_parties(id),
  reason text not null,
  status text not null default 'draft',
  total_amount numeric not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists debit_credit_notes (
  id uuid primary key default gen_random_uuid(),
  note_type text not null check (note_type in ('debit','credit')),
  related_entity_type text not null,
  related_entity_id uuid,
  party_id uuid references external_parties(id),
  amount numeric not null default 0,
  reason text not null,
  gst_fields jsonb not null default '{}'::jsonb,
  status text not null default 'draft',
  created_at timestamptz not null default now()
);

create index if not exists job_issue_slips_job_idx on job_issue_slips(job_id);
create index if not exists job_receive_records_job_idx on job_receive_records(job_id);
create index if not exists alteration_requests_product_idx on alteration_requests(product_id);
create index if not exists purchase_returns_purchase_idx on purchase_returns(purchase_entry_id);
create index if not exists debit_credit_notes_party_idx on debit_credit_notes(party_id, note_type);
