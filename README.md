# Satvaseekr OS

Satvaseekr is now an OS-first, photo-supported workflow system for Indian ethnic wear SMBs.

The source of truth is workflow: inward purchase, product movement, jobwork, sales, message boards, accounting side-effects, and activity/raw event logs. AI placeholders exist but the app works when they return empty values.

## OCR vision assist

Invoice OCR is optional and sits inside the Inward workflow. Add `OPENAI_API_KEY` and, optionally, `OPENAI_OCR_MODEL` in `.env.local` to enable OCR extraction from real invoice image URLs or data URLs. If no key/image is present, Satvaseekr returns a manual-review fallback and still lets the user confirm inward stock normally.

## Backend Data Layer

The canonical Supabase/PostgreSQL backbone lives in `supabase/migrations/004_backend_data_backbone.sql`. It is additive: old demo tables are preserved, while the long-term OS schema adds multi-entity structure, product lineage, media evidence, context threads, append-only inventory/events, accounting warnings, legacy lookup, vocabulary, and dashboard views.

Seed data for the canonical backend is generic Ambala Fashion demo data in `supabase/seed_backend.sql` and `supabase/seed_generic_store.sql`. The optional Palki/Advayam demo is kept separately in `supabase/seed_palki_demo.sql`.

Useful commands:

```bash
npm run backend:smoke
npm run build
npm run seed:generic-store
npm run seed:palki-demo
```

To apply against a Supabase project, run the migrations with your Supabase CLI or SQL editor, then run `supabase/seed_backend.sql`. The app still preserves the local mock store when Supabase env vars are not configured.

## Run

```bash
npm install
npm run dev
```

Open http://localhost:3000.

## Main modules

- Home / Needs Attention
- Inward & Purchase Entry
- Product Passport
- Inventory & Godown Movements
- Production work
- Sales & Catalogue
- Orders / Procurement
- Context threads
- Accounting / GST Export
- Old data lookup
- Insights
- Settings / Entities / Permissions

## Important files

- `lib/os-types.ts`
- `lib/os-data.ts`
- `lib/os-store.tsx`
- `lib/os-ai.ts`
- `lib/backend-types.ts`
- `services/`
- `app/api/ocr/invoice/route.ts`
- `supabase/migrations/003_os_first_workflow.sql`
- `supabase/migrations/004_backend_data_backbone.sql`
- `supabase/seed_backend.sql`
- `supabase/seed_generic_store.sql`
- `supabase/seed_palki_demo.sql`

Every meaningful action calls `logEvent(...)`, creating both `RawDataEvent` and `ActivityLog` rows.
