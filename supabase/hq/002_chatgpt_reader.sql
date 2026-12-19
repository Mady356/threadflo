-- Apply to the dedicated real HQ project only.
-- Provision the reader login separately.
begin;

create role threadflo_hq_snapshot_reader nologin;
grant usage on schema threadflo_hq to threadflo_hq_snapshot_reader;
grant select (slot, snapshot) on threadflo_hq.ledger to threadflo_hq_snapshot_reader;
create policy ledger_chatgpt_read on threadflo_hq.ledger for select to threadflo_hq_snapshot_reader using (slot);

commit;
