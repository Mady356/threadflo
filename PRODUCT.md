# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

The current app is an installable, phone-first PWA built with Next.js App Router, Supabase and Tailwind. The primary layout is 390px wide, with desktop support. Native iOS and Android apps are planned after the web app.

## Users

The primary users are staff working in retail and manufacturing shops. The current product focuses on Indian textile and fashion businesses, including stores, workshops and boutiques. Shop owners are the primary customers. They use the operational records staff create to run the business and review performance.

- **Owner / admin**: oversees daily operations, reviews analytics in Intelligence, and manages role presets and access.
- **Purchase / warehouse**: photographs supplier invoices, sets up new items, receives stock, transfers between godowns.
- **Production manager**: issues and receives job work to karigars, tailors, dyers, finishers.
- **Sales staff**: browses sellable items, builds carts, raises sale invoices and returns. Never sees supplier cost, production rates or margins.

External workers (karigars etc.) and suppliers/customers are tracked as Person Passports; they do not log in.

## Product Purpose

threadflo replaces notebooks, WhatsApp photos, paper job slips and disconnected accounting entry with one place where every operation is recorded on a phone. Success: staff record purchase, job work, transfers and sales quickly and correctly at the moment they happen, authorized users can find an item by code, barcode, supplier reference, stage or location and see its history, and owners can monitor shop operations and performance from the same records.

## Positioning

A photo-first phone app whose seven operational forms (vouchers) each write into a per-item **Product Passport**: the product's permanent identity and story across purchase, production, inventory and sales. Invoices are captured by camera and OCR-prefilled with visible per-field confidence. Tally remains the books of record; threadflo sends amendments for review instead of pushing changes.

## Operating Context

- Used on a phone on the shop floor, in godowns and workshops, often mid-task.
- The main tabs are Purchase, Production, Sales and More. Owners access Intelligence from More. Global search supports operational lookup.
- Seven forms sharing one grammar: Purchase entry, Purchase return, Job issue, Job receive, Godown transfer, Sale invoice, Sales return. Records reopen as the same form, read-only, with Share / Print / Edit / Return.
- Indian GST (CGST+SGST vs IGST by place of supply, reverse charge, TCS/TDS), HSN codes, e-way bills, LR numbers, rupee amounts.
- Sharing goes out through the device share sheet, mostly to WhatsApp. No in-app messaging module.
- Barcode/QR labels, printed slips and labels via the desktop Bridge agent.
- Users are in India; production DB is in Singapore, so network latency is real.

## Capabilities and Constraints

- Design work must preserve all existing features, workflows and access rules.
- Function access (not role names) is the authoritative permission layer; sensitive fields are hidden per person.
- Business product code, supplier item code and internal ID are distinct; codes follow the business's own coding rule.
- Edits after confirm are logged; Tally updates wait for user review.
- Offline queue with conflict handling is part of the plan.
- Public name is always lowercase **threadflo**; the assistant is **Ask threadflo**. Internal identifiers keep `satvaseekr*` for compatibility (see `docs/THREADFLO_REBRAND_REPORT.md`).
- Not decided: whether the handoff design system (below) is binding for future surfaces. Treat it as the incumbent, not a lock.

## Brand Commitments

- Name `threadflo`, lowercase, everywhere including sentence starts (`lib/branding.ts`).
- Operations system, not a messaging platform; no separate portals or inboxes for workers or customers.

## Evidence on Hand

- Design handoff: `design_handoff_threadflo_mobile/` (behavioural demo, 112 HiFi screens at 390×844, screen inventory, wireframes, `_ds/` tokens).
- Purchase invoice handoff: `design_handoff_purchase_invoice/`.
- Screenshots referenced in `README.md`; product and architecture docs in `docs/`.
- Demo seeds (`satvaseekr_demo_seed/`, `scripts/seed-*.ts`) contain fictional businesses. No real customer testimonials, metrics, pricing or case studies exist; do not invent them.

## Product Principles

1. **Record at the moment of work.** Every flow must be finishable one-handed on a phone, mid-task.
2. **The item is the center.** Every form writes into a Product Passport; nothing becomes a disconnected page.
3. **Show what was inferred.** OCR and autofill are always visible, with confidence, and corrections are logged.
4. **Right fields for the right person.** Function access decides what each role sees; cost and margin never leak to sales.
5. **The books stay trustworthy.** No silent changes to accounting; amendments wait for review.
