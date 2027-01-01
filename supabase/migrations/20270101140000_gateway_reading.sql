-- Online payments (20 of the agents on a shop's connections): keeps each amount Razorpay says it sent to the bank as a
-- line of its own, because a payment's line cannot say what else Razorpay took out of that amount.
-- PROPOSED, NOT APPROVED, NOT APPLIED. Needs 20270101090000_connection_agents. Additive only: one more word is allowed
-- in gateway_lines.kind. No table, column or function is added, and who may read the table does not change.
-- Rollback: delete from public.gateway_lines where kind = 'settlement'; then put the check back without 'settlement'.
alter table public.gateway_lines drop constraint gateway_lines_kind_check;
alter table public.gateway_lines add constraint gateway_lines_kind_check check (kind in ('payment', 'refund', 'dispute', 'settlement'));

comment on column public.gateway_lines.kind is 'payment, refund, dispute (a payment a bank is questioning) or settlement (one amount sent to the bank)';
