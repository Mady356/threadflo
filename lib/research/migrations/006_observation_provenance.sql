-- Dedicated research store: retain the collection context of every observation without duplicating native content versions.
-- Historical metadata cannot be reconstructed honestly from the first observation stored in record_versions.
alter table research.record_observations
  add column provenance jsonb not null default '{}'::jsonb check (jsonb_typeof(provenance) = 'object'),
  add column api_version text,
  add column source_version text,
  add column source_created_at timestamptz,
  add column source_updated_at timestamptz,
  add column metadata_hash text not null default 'legacy' check (metadata_hash = 'legacy' or metadata_hash ~ '^[0-9a-f]{64}$'),
  add column metadata_state text not null default 'legacy_unavailable' check (metadata_state in ('captured','legacy_unavailable'));
alter table research.record_observations drop constraint record_observations_version_id_run_id_key;
alter table research.record_observations add constraint record_observations_version_run_metadata_key unique(version_id, run_id, metadata_hash);
create index record_observations_record_history on research.record_observations(record_id, observed_at desc, id desc);
-- Observation metadata is append-only evidence, like the immutable content version it refers to.
create trigger record_observations_immutable before update or delete on research.record_observations for each row execute function research.guard_immutable();
update research.store_meta set value = '6' where key = 'schema_version';
