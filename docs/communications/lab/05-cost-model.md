# 05 — Preliminary cost and scalability model

**Status: extrapolation.** The only measured inputs are the in-memory engine figures in [04](04-intelligence-and-reliability.md). Everything else is an assumption, labelled **A**. Change the assumptions and the numbers move linearly.

## Assumptions per connected number (Indian retail shop)

| | Value | Basis |
|---|---|---|
| A1 Messages / day | 300 (in + out) | Guess for a busy single-outlet shop; **measure in the pilot** |
| A2 Share with media | 15% | Guess |
| A3 Avg media size | 300 KB | Compressed WhatsApp photo or voice note; guess |
| A4 Stored bytes / message row incl. indexes | 1 KB | Typical Postgres text row; measure once persisted |
| A5 Media retention | 90 days | Proposed policy |
| A6 Message retention | 12 months | Proposed policy |

Derived per number: ~110k messages/year → **~110 MB DB/year**; media ~13.5 MB/day → **~1.2 GB held at 90-day retention**; ingress ~14 MB/day.

## Provider fees (per number per month)

| Path | Fee | Notes |
|---|---|---|
| Meta Cloud API / Coexistence, **read-only** | **$0** | Meta charges only for delivered business-sent messages; incoming is free; the first 1,000 service messages per number per month are free. Messages the shop sends from the Business app stay free. We send nothing in this phase. |
| Periskope Pro | **~$35** (first phone free, but API needs ≥1 Pro user at $35; each extra phone $35) | Per-seat on top if merchant staff log in to Periskope. Annual figures in their AI-facts page ($25) conflict with the pricing page; confirm. |
| Self-run linked-device | $0 fees | Excluded: not authorized (see [02](02-connector-comparison.md)) |

## Infrastructure by scale (Cloud API path, webhook + supervised worker)

| Numbers | Compute | Persistent connections | DB storage (yr 1) | Media storage (90 d) | Network / mo | Provider fees / mo |
|---|---|---|---|---|---|---|
| 1 | existing worker, ~0 | none | 0.1 GB | 1.2 GB | 0.4 GB | $0 (Periskope: $35) |
| 10 | existing worker | none | 1.1 GB | 12 GB | 4 GB | $0 ($350) |
| 100 | 1 small worker | none | 11 GB | 120 GB | 40 GB | $0 ($3.5k) |
| 1,000 | 2–4 workers + queue | none | 110 GB | 1.2 TB | 400 GB | $0 ($35k) |
| 10,000 | worker pool, partitioned tables | none | 1.1 TB | 12 TB | 4 TB | $0 ($350k) |

Load check: 10,000 numbers × 300 messages/day ≈ 35 events/s on average. The engine logic handles ~110k/s in memory, so ingestion CPU is not the constraint; **database writes and media storage are**. At 1,000+ numbers, media dominates cost. Shorter media retention, or storing only media linked to records, is the main lever.

A linked-device path (if ever authorized) adds one **persistent connection per number**: a stateful worker fleet, session-key storage and reconnection logic. Per-session memory is **unmeasured** (no maintainer figures); whatsapp-web.js additionally needs a Chromium per number.

## AI processing

Rules cost ~0. If an LLM classifies every message: 300 messages × ~300 tokens ≈ **2.7M input tokens per number per month** before batching or filtering. Multiply by the current per-token price of the chosen model. Pre-filtering with the rules (classify only messages from linked contacts or with trigger words) should cut this by an order of magnitude. Requires approval: message text leaves Threadflo.

## Monitoring and engineering

- Monitoring: reuse `lib/observability` signals (ingest lag, disconnected accounts, gap counts, blocked attachments). Marginal cost is small until 1,000+ numbers.
- Engineering (estimate): Coexistence onboarding as a Tech Provider and promotion of this foundation to persistence ≈ 4–6 engineer-weeks, then ~2–4 days/month for Meta API version changes. A linked-device connector would be continuous protocol maintenance plus incident handling, and is not recommended.

## Cost per connected business (Cloud / Coexistence, read-only)

Roughly **storage-bound: ~1.3 GB per number held, plus a small share of a worker**. That is low single-digit USD per month at typical object-storage and Postgres prices. It scales with numbers and volume, **not with employees**, which matches the preferred economics. Periskope at ~$35/number/month (≈ ₹3,000) is likely 10× or more of that, before any per-seat charges.
