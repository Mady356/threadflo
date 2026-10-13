# threadflo

**A product-passport operating system for textile businesses.**

Purchase/inventory release: [Supabase handoff for Madhavan](docs/PURCHASE_INVENTORY_SUPABASE_HANDOFF.md) — exact SQL files 061–063, application order and release verification. Database changes must be applied separately before releasing this workflow.

threadflo is an internal business workspace for textile stores, workshops, and boutiques that need to track every product from intake to sale. Instead of treating purchase, production, inventory, and sales as disconnected ERP pages, threadflo treats every item as a living **Product Passport**.

<p align="center">
  <img src="./satvaseekr-inventory-passport-gallery.png" alt="threadflo Product Passport gallery" width="100%" />
</p>

threadflo is built around a simple idea:

> Every product has a story. The app should preserve that story across purchase, production, inventory, sales, customer interactions, visual evidence, and barcode/QR lookup.

---

## What threadflo Solves

Textile businesses often manage operations across a mix of notebooks, WhatsApp photos, supplier invoices, job-work slips, barcode labels, staff memory, and disconnected accounting tools.

That creates recurring problems:

- Staff cannot quickly find a product by code, barcode, supplier reference, worker, stage, or location.
- Purchase invoices are attached to paper records instead of item-level product histories.
- Job work is difficult to reconcile when one issue slip contains multiple fabrics/products.
- Photos are mixed together without knowing whether they are intake photos, production evidence, catalogue images, or design details.
- Sales staff may see operational details they should not see, while missing customer-facing readiness.
- Customer likes, rejects, carts, alterations, and purchases are not connected back to the product story.
- Barcode and QR labels exist, but they are not tied to a secure internal passport.

threadflo is designed to make the product itself the center of the operating system.

---

## Screenshots

### Product Passport Gallery

<img src="./satvaseekr-inventory-passport-gallery.png" alt="Inventory Product Passport gallery" width="100%" />

### Role-Based Operations Desk

<img src="./satvaseekr-flow-role-desk.png" alt="threadflo role-based operations desk" width="100%" />

### Inventory Master / Product Intake

<img src="./satvaseekr-inventory-master-functional-pass.png" alt="Inventory master product intake workflow" width="100%" />

### Purchase OCR / Invoice Review

<img src="./satvaseekr-purchase-ocr-review.png" alt="Purchase invoice OCR review workflow" width="100%" />

---

## Core Concepts

### Product Passport

A **Product Passport** is the permanent operational identity of a product or item.

It stores:

- product name
- business product code
- barcode / QR code identity
- supplier item reference
- current stage
- current location
- quantity and unit
- current status
- version history
- linked purchase records
- production records
- inventory movements
- customer-facing sales status
- visual fingerprint / design evidence
- activity history

The passport is not a static product page. It is the product's full operational memory.

### Product Version

A **Product Version** represents a stage of a product over time.

Examples:

- Version 1 · Raw Fabric
- Version 2 · Dyed Fabric
- Version 3 · Embroidered Fabric
- Version 4 · Stitched Garment
- Version 5 · Ready for Sale
- Version 6 · Sold / Returned

Old versions remain visible so the business can understand the full journey.

### Lens-Based Operations

The same Product Passport can be viewed through different operational contexts:

- **Purchase**: supplier, invoice, intake, purchase return
- **Production**: issue slip, receive work, QC, correction, finished tagging
- **Inventory**: location, stock, transfers, barcode, movements
- **Sales**: customer-facing readiness, cart, customer interactions, sale history
- **Visual Fingerprint**: design attributes, components, catalogue photos, evidence

The product remains one object. Only the current action context changes.

### Person Passport

A **Person Passport** represents workers, staff, suppliers, karigars, tailors, dyers, finishers, salespeople, and customers as operational actors.

It answers:

- who is this person?
- what is assigned to them?
- what is overdue?
- which products are linked to them?
- what work have they completed?
- what payment/rate history exists?

### Customer Passport

A **Customer Passport** stores customer context for internal sales:

- identity and contact details
- preferences
- budget
- occasions
- carts / shortlists
- liked and rejected products
- sales history
- alterations and returns

The future customer-facing app can be built on this foundation, but threadflo is currently an internal business workspace.

---

## Main Modules

### Purchase

Purchase is item-first.

Key capabilities:

- create Product Passports from intake
- upload supplier invoice
- review invoice header and line items
- map invoice lines to Product Passports
- create new Product Passports from invoice lines
- link existing Product Passports to invoice lines
- split one invoice line across multiple products
- store supplier item code separately from business product code
- add purchase returns
- link supplier documents

Purchase does not own job work. It can initiate sending newly purchased products to production, but the resulting record is a Production job issue.

### Production

Production is a work-control surface built around Product Passports.

Key capabilities:

- search production-relevant items
- select one or multiple products
- create multi-item job issue slips
- issue work to karigar, tailor, dyer, finisher, or internal worker
- receive work line by line
- create new Product Versions on receive
- preserve old versions
- manage QC and correction
- approve rates separately from quoted rates
- tag finished goods
- print issue slips

### Inventory

Inventory is the physical stock/location view of Product Passports.

Key capabilities:

- search by product code, barcode, location, stage, status, supplier reference, or visual attributes
- scan QR/barcode labels
- transfer stock
- print barcode labels
- view movements
- track stock state

Inventory does not show job issue as a primary action. Work issue belongs to Production.

### Sales

Sales is a product browsing and cart workspace for staff.

Key capabilities:

- browse sellable Product Passports
- use only approved customer-facing images
- show catalogue photo needed when no approved image exists
- add products to cart
- connect cart and interactions to Customer Passport
- view customer context
- find similar products using deterministic attributes
- checkout from cart when sale flow is available

Sales does not expose supplier cost, production rates, margins, or internal purchase details to salesperson roles.

### Visual Fingerprint

Visual Fingerprint is the product's design identity.

It stores:

- product type
- category
- fabric
- colour palette
- work type
- motif type
- occasion
- style tags
- components such as body, border, pallu, blouse, dupatta, skirt, motifs, texture
- typed visual evidence
- catalogue photo approval
- customer-facing readiness

This is not fake AI. It is structured visual data that can support future learning and recommendations.

---

## Business Product Codes

threadflo separates internal IDs, supplier item codes, and business-facing product codes.

### Internal Product Passport ID

Used by the app/database.

Example:

```text
PRD-ADV-SAR-0001
```

### Supplier Item Code

Original code from supplier invoice or supplier system.

Example:

```text
UP1-442
```

### Business Product Code

The standardized human-facing code used by staff, labels, barcode, and search.

Format:

```text
SUPPLIER-DESIGNER-CATEGORY-DESIGNNO-PIECE
```

Example:

```text
RJ-AV-SAR-1042-001
```

Where:

- `RJ` = supplier code
- `AV` = designer code
- `SAR` = category code
- `1042` = design number
- `001` = physical piece serial

The barcode encodes the business product code exactly.

---

## Product Labels and Scanning

Printed product labels include:

- product name
- human-readable business product code
- short code where useful
- QR code that opens the Product Passport
- barcode that encodes the business product code

QR scans deep-link into protected internal routes:

```text
/scan?code=RJ-AV-SAR-1042-001
```

If the user is not logged in, they are sent to:

```text
/login?next=/scan?code=RJ-AV-SAR-1042-001
```

After login, the user returns to the scan route and opens the correct Product Passport.

---

## PWA Support

threadflo is designed as an **online-first PWA**.

Users should be able to:

1. open the threadflo URL
2. log in
3. use the app normally
4. install it from browser controls
5. reopen it from the device home screen / desktop launcher

Implemented PWA foundations:

- `manifest.json`
- app icons
- maskable icon
- service worker
- safe offline page
- install prompt
- update banner

Security principle:

> threadflo does not aggressively cache private business data.

The service worker is intentionally conservative. It may cache static app assets, icons, manifest, and the offline page. It should not cache Product Passport records, invoices, customer data, purchase records, production records, inventory data, or sales data.

---

## Authentication and Security

threadflo is an internal business operating system. Product Passport data should not be public.

Authentication direction:

- Supabase Auth when configured
- login/signup/logout routes
- protected internal routes
- preserved `next` redirect for deep links
- no production fake auth
- no plaintext passwords
- no public Product Passport exposure

Public routes:

- `/login`
- `/signup`
- `/manifest.json`
- `/sw.js`
- `/offline.html`
- `/icons/*`
- static assets

Protected routes include:

- `/`
- `/purchase`
- `/production`
- `/inventory`
- `/sales`
- `/profiles`
- `/settings`
- `/products/*`
- `/scan`
- internal print and operating routes

Role foundations:

- owner
- admin
- manager
- purchase
- production
- inventory
- sales
- viewer

Future hardening should include full Supabase SSR session verification, business-scoped Row Level Security, and server-verified role access.

---

## Architecture Overview

threadflo is built as a Next.js application with modular workspaces.

High-level structure:

```text
app/
  login/
  signup/
  scan/
  purchase/
  production/
  inventory/
  sales/
  profiles/
  products/[id]/
  print/

components/
  master/
  os/
  product-passport/
  production/
  pwa/
  auth/

lib/
  auth
  os-store
  product-search
  product-labels
  business-product-codes
  visualFingerprint
  designDna
  customerFacingImages
  rolePermissions

public/
  manifest.json
  sw.js
  offline.html
  icons/
```

Core helpers include:

- `searchProductPassports`
- `resolveProductByCode`
- `generateBusinessProductCode`
- `getNextPieceSerial`
- `getCustomerFacingProductImage`
- `getDesignDnaReadiness`
- `getRequiredVisualEvidence`
- `getBulkActionsForSelectedPassports`

---

## Data Model Direction

threadflo's long-term backend should be business-scoped.

Important tables/entities:

- businesses
- user_profiles
- product_passports
- product_versions
- product_media
- purchase_entries
- purchase_line_items
- purchase_line_item_allocations
- job_issues
- job_issue_line_items
- job_receives
- job_receive_lines
- inventory_movements
- customer_passports
- customer_interactions
- customer_carts
- customer_cart_items
- person_passports / profiles
- visual_fingerprints
- visual_attributes
- visual_components

Business-scoped records should include `business_id` and be protected by Row Level Security in production.

---

## Visual and Product Rules

threadflo uses a warm textile-ledger visual direction.

Current palette direction:

```text
paper:   #F7F3EA
card:    #FFFFFF
surface: #F0EADD
border:  #D8CDBC
ink:     #211E19
muted:   #776F63
sage:    #3F6F5A
brass:   #9A7A43
urgent:  #963A2F
```

Product card direction:

- record-first
- compact horizontal cards
- small real thumbnail
- no fake textile poster dominance
- one primary action
- minimal badges
- business product code visible

Photo rules:

- operational photos are internal
- catalogue photos require approval
- AI previews, if added later, require approval
- Sales uses approved customer-facing images only
- if no approved image exists, Sales shows “Catalogue photo needed”

---

## Setup

> The full code application is expected to run as a Next.js project.

Install dependencies:

```bash
npm install
```

Run local development:

```bash
npm run dev
```

Run on a specific port:

```bash
npm run dev -- -p 3001
```

Typecheck:

```bash
npx tsc --noEmit --incremental false
```

Lint:

```bash
npm run lint
```

Build:

```bash
npm run build
```

---

## Environment Variables

Required for production auth:

```bash
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
```

Server-only if needed for backend-only operations:

```bash
SUPABASE_SERVICE_ROLE_KEY=
```

Never expose `SUPABASE_SERVICE_ROLE_KEY` to the browser.

Optional OCR integration:

```bash
OPENAI_API_KEY=
OPENAI_OCR_MODEL=
```

OCR should be treated as an enhancement. Invoice mapping should not pretend OCR is configured when no provider exists.

---

## Production Security Checklist

Before using threadflo with real business data:

- configure real Supabase Auth
- remove any development-only auth fallback from production
- verify middleware/session checks use server-verified auth
- add business/user profile tables
- add business-scoped Row Level Security
- verify all private APIs require auth
- verify product/customer/purchase/production/sales records are not publicly cached
- verify `/scan?code=` routes never expose Product Passport data before login
- verify logout clears session and prevents back-button access to cached private data
- use durable media storage such as Supabase Storage, S3, or Cloudinary
- do not rely on local file storage for production product photos

---

## Current Project Status

Implemented or actively designed:

- Product Passport-first operating model
- lens/context-specific Product Passport tabs
- compact product record cards
- product lookup and barcode/QR scan route
- business product code generation
- supplier/designer/category code autofill
- purchase invoice reader and line mapping direction
- multi-item production job issue slips
- line-based job receive direction
- sales cart and customer-aware sales direction
- Visual Fingerprint / Design DNA infrastructure
- PWA manifest, icons, install prompt, service worker, offline message
- login/signup/logout foundation

Important non-goals:

- no fake AI generation
- no fake embeddings
- no fake barcode/scan success
- no complex offline sync yet
- no public Product Passport access
- no generic ERP dashboard direction

---

## Roadmap

### Phase 1: Operating Foundation

- Product Passport core
- Product Version journey
- Purchase intake
- Inventory records
- Production job issue/receive
- Sales workspace
- Customer Passport
- Person Passport
- Visual Fingerprint manual data
- Barcode/QR lookup

### Phase 2: Backend Hardening

- Supabase Auth SSR hardening
- business/user profile tables
- business-scoped RLS
- durable media storage
- audit logs
- role permissions
- production-safe signup/invite flow

### Phase 3: Operational Depth

- multi-line purchase returns
- production rate approval
- correction workflows
- sale checkout/final invoice
- alteration slips
- transfer slips
- stronger print flows

### Phase 4: Intelligence Layer

- deterministic similar products
- richer Visual Fingerprint attributes
- approved catalogue image rules
- optional real AI extraction if provider exists
- no fake AI or fake ML claims

### Phase 5: Customer Portal

- separate customer-facing app
- customer login
- customer cart/shortlist
- customer-safe product catalogue
- approved customer-facing images only

---

## Design Principle

threadflo should feel like:

- a calm internal operating system
- a premium textile ledger
- a searchable product archive
- a workflow control surface
- a living memory of products, people, and customers

threadflo should not feel like:

- a generic ERP
- an ecommerce storefront
- a fake AI demo
- a decorative dashboard
- a public catalogue exposing internal data

---

## Name

**threadflo** combines the feeling of a careful textile archive with a modern operating system: a place where every fabric, product, person, customer, and decision can be found, understood, and acted on.

