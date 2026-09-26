-- Versioned visual decomposition primitives. Model output is append-only and
-- remains separate from human corrections and accepted product values.
begin;
do $guard$
begin
  if to_regclass('public.businesses') is null then
    raise exception '016 requires public.businesses. Apply migration 001 first.';
  end if;
  if to_regclass('public.products') is null then
    raise exception '016 requires public.products. Apply migration 001 first.';
  end if;
  if to_regclass('public.vision_documents') is null then
    raise exception '016 requires public.vision_documents. Apply migration 009 first.';
  end if;
  if to_regprocedure('public.vision_business_id()') is null then
    raise exception '016 requires public.vision_business_id(). Apply migration 009 first.';
  end if;
end
$guard$;

create extension if not exists vector with schema extensions;

create table public.visual_model_artifacts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid references public.businesses(id),
  model_key text not null,
  version text not null,
  kind text not null check (kind in ('classical_cv', 'pretrained', 'human')),
  provider text,
  license text,
  weights_hash text,
  configuration jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique nulls not distinct (business_id, model_key, version)
);

create table public.visual_product_images (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  product_id uuid references public.products(id),
  vision_document_id uuid references public.vision_documents(id),
  original_object_path text not null,
  original_sha256 text not null,
  mime_type text not null,
  width integer not null check (width > 0),
  height integer not null check (height > 0),
  color_profile text,
  exif jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (business_id, original_sha256)
);

create table public.visual_pipeline_runs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  image_id uuid not null references public.visual_product_images(id),
  pipeline_version text not null,
  status text not null check (status in ('queued', 'processing', 'ready', 'needs_review', 'failed')),
  parameters jsonb not null default '{}'::jsonb,
  stages jsonb not null default '[]'::jsonb,
  error text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.visual_regions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  pipeline_run_id uuid not null references public.visual_pipeline_runs(id),
  image_id uuid not null references public.visual_product_images(id),
  parent_region_id uuid references public.visual_regions(id),
  kind text not null,
  component_class text,
  semantic_status text not null,
  bbox_original jsonb not null,
  bbox_normalized jsonb not null,
  polygon_original jsonb,
  mask_object_path text,
  visibility text not null,
  confidence double precision,
  model_artifact_id uuid references public.visual_model_artifacts(id),
  created_at timestamptz not null default now()
);

create table public.visual_landmarks (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  pipeline_run_id uuid not null references public.visual_pipeline_runs(id),
  region_id uuid not null references public.visual_regions(id),
  label text not null,
  point_original jsonb not null,
  point_normalized jsonb not null,
  confidence double precision,
  model_artifact_id uuid references public.visual_model_artifacts(id),
  created_at timestamptz not null default now()
);

create table public.visual_attribute_definitions (
  id text not null,
  version integer not null check (version > 0),
  namespace text not null check (namespace in ('primitive', 'measurement', 'semantic')),
  name text not null,
  description text not null,
  value_type text not null check (value_type in (
    'scalar',
    'vector',
    'categorical',
    'boolean',
    'distribution',
    'point',
    'polygon',
    'mask_reference',
    'histogram',
    'embedding_reference',
    'graph_relationship'
  )),
  applicable_entity_types text[] not null,
  unit text,
  schema_definition jsonb not null default '{}'::jsonb,
  aliases text[] not null default '{}',
  deprecated boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (id, version)
);

create unique index visual_attribute_definition_normalized_name
  on public.visual_attribute_definitions (
    namespace,
    lower(regexp_replace(name, '[^a-zA-Z0-9]+', '', 'g')),
    version
  );

create table public.visual_observations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  pipeline_run_id uuid not null references public.visual_pipeline_runs(id),
  subject_type text not null check (subject_type in ('image', 'region', 'landmark')),
  subject_id uuid not null,
  attribute_id text not null,
  attribute_version integer not null,
  value_type text not null,
  value_json jsonb,
  value_object_path text,
  unit text,
  coordinate_space text,
  source_image_id uuid not null references public.visual_product_images(id),
  source_region_id uuid references public.visual_regions(id),
  extraction_method text not null,
  model_artifact_id uuid references public.visual_model_artifacts(id),
  observability text not null check (observability in ('observed', 'estimated', 'unknown', 'not_applicable')),
  confidence double precision,
  uncertainty double precision,
  verification_status text not null check (verification_status in ('automated', 'needs_review', 'human_verified', 'rejected')),
  supersedes_observation_id uuid references public.visual_observations(id),
  created_at timestamptz not null default now(),
  foreign key (attribute_id, attribute_version) references public.visual_attribute_definitions(id, version),
  check (value_json is not null or value_object_path is not null or observability in ('unknown', 'not_applicable'))
);

create table public.visual_embeddings (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  pipeline_run_id uuid not null references public.visual_pipeline_runs(id),
  subject_type text not null,
  subject_id uuid not null,
  hierarchy_level text not null,
  collection_key text not null,
  model_artifact_id uuid references public.visual_model_artifacts(id),
  model_key text not null,
  model_version text not null,
  dimension integer not null check (dimension > 0),
  preprocessing jsonb not null,
  source_box jsonb not null,
  normalization text not null,
  embedding extensions.vector not null,
  created_at timestamptz not null default now(),
  check (extensions.vector_dims(embedding) = dimension)
);

create table public.visual_spatial_relationships (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  pipeline_run_id uuid not null references public.visual_pipeline_runs(id),
  source_region_id uuid not null references public.visual_regions(id),
  target_region_id uuid not null references public.visual_regions(id),
  relationship_type text not null,
  quantitative_properties jsonb not null default '{}'::jsonb,
  confidence double precision,
  extraction_method text not null,
  created_at timestamptz not null default now(),
  check (source_region_id <> target_region_id)
);

create table public.visual_human_corrections (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  subject_type text not null,
  subject_id uuid not null,
  correction_type text not null,
  previous_value jsonb,
  corrected_value jsonb not null,
  source_observation_id uuid references public.visual_observations(id),
  corrected_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create index visual_pipeline_runs_image_created_idx
  on public.visual_pipeline_runs (image_id, created_at desc);

create index visual_regions_run_parent_idx
  on public.visual_regions (pipeline_run_id, parent_region_id);

create index visual_observations_subject_attribute_idx
  on public.visual_observations (subject_type, subject_id, attribute_id, created_at desc);

create index visual_embeddings_collection_idx
  on public.visual_embeddings (business_id, collection_key, model_key, model_version);

create index visual_relationships_source_idx
  on public.visual_spatial_relationships (pipeline_run_id, source_region_id);

alter table public.visual_model_artifacts enable row level security;
alter table public.visual_product_images enable row level security;
alter table public.visual_pipeline_runs enable row level security;
alter table public.visual_regions enable row level security;
alter table public.visual_landmarks enable row level security;
alter table public.visual_observations enable row level security;
alter table public.visual_embeddings enable row level security;
alter table public.visual_spatial_relationships enable row level security;
alter table public.visual_human_corrections enable row level security;

create policy visual_model_artifacts_read
  on public.visual_model_artifacts
  for select to authenticated
  using (business_id is null or business_id = public.vision_business_id());

create policy visual_product_images_read
  on public.visual_product_images
  for select to authenticated
  using (business_id = public.vision_business_id());

create policy visual_pipeline_runs_read
  on public.visual_pipeline_runs
  for select to authenticated
  using (business_id = public.vision_business_id());

create policy visual_regions_read
  on public.visual_regions
  for select to authenticated
  using (business_id = public.vision_business_id());

create policy visual_landmarks_read
  on public.visual_landmarks
  for select to authenticated
  using (business_id = public.vision_business_id());

create policy visual_observations_read
  on public.visual_observations
  for select to authenticated
  using (business_id = public.vision_business_id());

create policy visual_embeddings_read
  on public.visual_embeddings
  for select to authenticated
  using (business_id = public.vision_business_id());

create policy visual_relationships_read
  on public.visual_spatial_relationships
  for select to authenticated
  using (business_id = public.vision_business_id());

create policy visual_corrections_read
  on public.visual_human_corrections
  for select to authenticated
  using (business_id = public.vision_business_id());

grant select on public.visual_attribute_definitions to authenticated;

grant select on public.visual_model_artifacts,
  public.visual_product_images,
  public.visual_pipeline_runs,
  public.visual_regions,
  public.visual_landmarks,
  public.visual_observations,
  public.visual_embeddings,
  public.visual_spatial_relationships,
  public.visual_human_corrections
to authenticated;

grant all on public.visual_attribute_definitions,
  public.visual_model_artifacts,
  public.visual_product_images,
  public.visual_pipeline_runs,
  public.visual_regions,
  public.visual_landmarks,
  public.visual_observations,
  public.visual_embeddings,
  public.visual_spatial_relationships,
  public.visual_human_corrections
to service_role;

commit;
