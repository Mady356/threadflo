-- What the agents on a shop's Zoho Books read (lib/server/connection-agents/books.ts). PROPOSED, NOT APPLIED ANYWHERE.
-- Needs 20270101090000_connection_agents. Nothing calls any of this until THREADFLO_CONNECTION_AGENTS names the business
-- and an owner or admin switches on one of the three agents about Zoho Books.
-- No new table: what was read is kept in accounting_financial_cache, the store the accounting reports already read, under
-- kinds of its own (books_invoice, books_bill, books_bank_line, books_reading). The reports look only for report_* rows.
-- Each function builds the stored record from named fields, so a name, an e-mail address or an account number that Zoho
-- sent cannot be kept by passing it along. Nothing here marks anything paid, changes a bill or queues a posting.
-- Additive only. Rollback: drop the six functions and the index below, then
--   delete from accounting_financial_cache where remote_type in ('books_invoice','books_bill','books_bank_line','books_reading');

create index if not exists accounting_financial_cache_books_local on public.accounting_financial_cache (business_id, remote_type, (normalized->>'localId'))
  where remote_type in ('books_invoice', 'books_bill');

-- As for a shop's other connections: a save waits for a disconnect, and a save after the disconnect is refused.
create function public.books_still_connected(p_business uuid, p_connection uuid, p_org text)
returns void language plpgsql set search_path = public as $$
begin
  perform 1 from accounting_connections where id = p_connection and business_id = p_business and provider = 'zoho_books' and status = 'connected'
    and provider_organization_id = p_org for share;
  if not found then raise exception 'books_not_connected'; end if;
end $$;

-- Null: another reading started less than p_gap seconds ago, so this one does not start. Otherwise where the last one got
-- to, and how many calls were made today.
create function public.begin_books_reading(p_business uuid, p_connection uuid, p_org text, p_at timestamptz, p_day date, p_gap integer)
returns jsonb language plpgsql set search_path = public as $$
declare held jsonb;
begin
  if p_at is null or p_day is null or p_gap is null then raise exception 'books_reading_invalid'; end if;
  perform books_still_connected(p_business, p_connection, p_org);
  insert into accounting_financial_cache (business_id, connection_id, provider, organization_id, remote_id, remote_type, retrieved_at, normalized)
  values (p_business, p_connection, 'zoho_books', p_org, 'state', 'books_reading', p_at, '{}'::jsonb)
  on conflict (business_id, provider, remote_type, remote_id) do nothing;
  select case when organization_id = p_org then normalized else '{}'::jsonb end into held from accounting_financial_cache
    where business_id = p_business and provider = 'zoho_books' and remote_type = 'books_reading' and remote_id = 'state' for update;
  if (held->>'startedAt')::timestamptz > p_at - make_interval(secs => p_gap) then return null; end if;
  held := held || jsonb_build_object('startedAt', p_at, 'day', p_day, 'calls', case when held->>'day' = p_day::text then coalesce((held->>'calls')::integer, 0) else 0 end);
  update accounting_financial_cache set normalized = held, retrieved_at = p_at, connection_id = p_connection, organization_id = p_org
    where business_id = p_business and provider = 'zoho_books' and remote_type = 'books_reading' and remote_id = 'state';
  return held;
end $$;

-- p_progress holds where each list got to. A reading that a later one has overtaken only adds its calls.
create function public.finish_books_reading(p_business uuid, p_started timestamptz, p_calls integer, p_progress jsonb, p_finished timestamptz)
returns void language plpgsql set search_path = public as $$
begin
  if p_calls is null or p_calls < 0 or jsonb_typeof(p_progress) is distinct from 'object' then raise exception 'books_reading_invalid'; end if;
  update accounting_financial_cache set normalized = normalized || jsonb_build_object('calls', coalesce((normalized->>'calls')::integer, 0) + p_calls)
    || case when (normalized->>'startedAt')::timestamptz = p_started then jsonb_build_object('progress', p_progress)
         || case when p_finished is null then '{}'::jsonb else jsonb_build_object('finishedAt', p_finished) end else '{}'::jsonb end
  where business_id = p_business and provider = 'zoho_books' and remote_type = 'books_reading' and remote_id = 'state';
end $$;

-- Invoices or bills already tied to one of Threadflo's own. Safe to repeat; an older reading never replaces a newer one.
create function public.record_books_documents(p_business uuid, p_connection uuid, p_org text, p_kind text, p_at timestamptz, p_rows jsonb)
returns integer language plpgsql set search_path = public as $$
declare stored integer;
begin
  if p_kind is null or p_kind not in ('invoice', 'bill') or p_at is null or jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'books_documents_invalid'; end if;
  perform books_still_connected(p_business, p_connection, p_org);
  insert into accounting_financial_cache as f (business_id, connection_id, provider, organization_id, remote_id, remote_type, retrieved_at, currency, normalized)
  select p_business, p_connection, 'zoho_books', p_org, x.id, 'books_' || p_kind, p_at, 'INR',
    jsonb_build_object('localId', x."localId", 'tie', x.tie, 'number', x.number, 'state', x.state, 'total', x.total, 'due', x.due, 'paidOn', x."paidOn", 'paidAmount', x."paidAmount")
  from jsonb_to_recordset(p_rows) as x(id text, "localId" uuid, tie text, number text, state text, total numeric(14,2), due numeric(14,2), "paidOn" date, "paidAmount" numeric(14,2))
  where x.id ~ '^[0-9]{1,40}$' and x."localId" is not null and x.tie in ('link', 'reference', 'number') and x.state ~ '^[a-z_]{1,40}$' and coalesce(length(x.number), 0) <= 40
  on conflict (business_id, provider, remote_type, remote_id) do update set connection_id = excluded.connection_id, organization_id = excluded.organization_id, retrieved_at = excluded.retrieved_at, currency = excluded.currency,
    -- The invoice list says when it was last paid, not how much. An amount known for that same day stays.
    normalized = case when excluded.normalized->>'paidAmount' is null and excluded.normalized->>'paidOn' = f.normalized->>'paidOn'
      then excluded.normalized || jsonb_build_object('paidAmount', f.normalized->'paidAmount') else excluded.normalized end
  where excluded.retrieved_at >= f.retrieved_at;
  get diagnostics stored = row_count;
  return stored;
end $$;

-- Reviewed or posted ties whose Zoho record was never read: the ones to ask for one at a time.
create function public.books_documents_to_read(p_business uuid, p_connection uuid, p_kind text, p_limit integer)
returns table (remote_id text, local_id text) language sql stable set search_path = public as $$
  select l.remote_entity_id, l.local_entity_id from accounting_entity_links l
  where l.business_id = p_business and l.connection_id = p_connection and l.sync_status = 'synced' and l.remote_entity_id ~ '^[0-9]{1,40}$'
    and l.local_entity_type = case p_kind when 'invoice' then 'sales_invoice' when 'bill' then 'purchase_entry' end
    and not exists (select 1 from accounting_financial_cache f where f.business_id = p_business and f.provider = 'zoho_books' and f.remote_type = 'books_' || p_kind and f.remote_id = l.remote_entity_id)
  order by l.created_at desc, l.id limit least(greatest(p_limit, 0), 50)
$$;

-- The bank lines nobody has explained, whole: one that is no longer in the list has been matched in Zoho and goes.
create function public.replace_books_bank_lines(p_business uuid, p_connection uuid, p_org text, p_at timestamptz, p_rows jsonb)
returns integer language plpgsql set search_path = public as $$
declare stored integer;
begin
  if p_at is null or jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'books_bank_lines_invalid'; end if;
  perform books_still_connected(p_business, p_connection, p_org);
  perform pg_advisory_xact_lock(hashtextextended('books-bank-lines:' || p_business::text, 0));
  if exists (select 1 from accounting_financial_cache where business_id = p_business and provider = 'zoho_books' and remote_type = 'books_bank_line' and retrieved_at > p_at) then return 0; end if;
  -- The last guard of the rule on account numbers: a run of six or more digits is refused, whoever calls.
  if exists (select 1 from jsonb_to_recordset(p_rows) as x(words text) where x.words ~ '[0-9]{6,}' or length(x.words) > 120) then raise exception 'books_bank_lines_invalid'; end if;
  delete from accounting_financial_cache where business_id = p_business and provider = 'zoho_books' and remote_type = 'books_bank_line';
  insert into accounting_financial_cache (business_id, connection_id, provider, organization_id, remote_id, remote_type, retrieved_at, currency, normalized)
  select distinct on (x.id) p_business, p_connection, 'zoho_books', p_org, x.id, 'books_bank_line', p_at, 'INR',
    jsonb_build_object('on', x.day, 'amount', x.amount, 'way', x.way, 'words', x.words, 'reference', x.reference)
  from jsonb_to_recordset(p_rows) as x(id text, day date, amount numeric(14,2), way text, words text, reference text)
  where x.id ~ '^[0-9]{1,40}$' and x.day is not null and x.amount > 0 and (x.way is null or x.way in ('in', 'out')) and coalesce(length(x.reference), 0) <= 80;
  get diagnostics stored = row_count;
  return stored;
end $$;

revoke all on function public.books_still_connected(uuid, uuid, text), public.begin_books_reading(uuid, uuid, text, timestamptz, date, integer), public.finish_books_reading(uuid, timestamptz, integer, jsonb, timestamptz),
  public.record_books_documents(uuid, uuid, text, text, timestamptz, jsonb), public.books_documents_to_read(uuid, uuid, text, integer), public.replace_books_bank_lines(uuid, uuid, text, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.books_still_connected(uuid, uuid, text), public.begin_books_reading(uuid, uuid, text, timestamptz, date, integer), public.finish_books_reading(uuid, timestamptz, integer, jsonb, timestamptz),
  public.record_books_documents(uuid, uuid, text, text, timestamptz, jsonb), public.books_documents_to_read(uuid, uuid, text, integer), public.replace_books_bank_lines(uuid, uuid, text, timestamptz, jsonb) to service_role;
