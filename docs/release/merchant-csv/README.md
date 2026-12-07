# Merchant CSV import and product export

The workflow lives under **More → Settings → Import / export**. The existing settings page and its address remain available. Owners and admins can download templates, review a file, confirm the rows and retrieve its saved result. The API and database both check the signed-in business, role and selected branch. Supplier and customer creation also uses the contact and Sales scope checks.

## Import contract

| List | Columns | Creation authority |
| --- | --- | --- |
| Items | Name, Code, Category, Fabric, Colour, Size, HSN, Unit, Price, Parent code, Supplier name, Supplier GSTIN, Supplier article code | Item Master catalogue command and products |
| Suppliers | Name, Phone, City, GSTIN, State, Notes | More contact command and external parties |
| Customers | Name, Phone, City, GSTIN, State, Type, Notes | Customer Master command and Sales customers |

Name is required. Files may contain up to 500 nonblank data rows and 2,000,000 bytes. The parser accepts UTF-8 with an optional BOM, quoted fields, commas, doubled quotes and multiline values. Unknown headers and malformed quoting fail review. Cell-count mismatches and invalid fields are row corrections. Original field strings and physical CSV line numbers are retained with the import.

Item prices are INR catalogue defaults, inclusive of GST, with up to two decimals. The parser accepts standard and Indian digit grouping and an optional INR marker. Code and HSN remain text. For example, `00042` and `052010` retain their zeros. A supplied HSN remains a catalogue reference. The item tax review still establishes the classification used to issue invoices. The defaults for missing item category and unit are Uncategorised and pcs. A blank code uses the existing pending-code workflow. A variant can reference the business code or retained alias of a previously saved active design in the selected branch. It needs colour or size. Named designs are distinct from their variants and physical pieces. To receive a design using a supplier article, first create or import the supplier. Enter its saved name or GSTIN and the article code on the design row. Threadflo checks the saved supplier and article against the same product identities that Purchase uses. Variants inherit their design context and do not assign a second supplier article.

Supplier phones retain their entered formatting and use the shared normalization for identity checks. Customer mobiles use the existing Sales format. GSTIN and state use the existing contact validation. City maps to the supplier location or customer address. Customer type defaults to Retail. The existing contact and customer tables remain independent because historical external-party IDs and canonical Sales customer IDs represent different workflows.

The review shows rows ready for creation, identical existing records and conflicts. Conflicts sharing an identity in the submitted file require correction. During confirmation, PostgreSQL rechecks each row against current Masters. An unchanged existing record is reported separately. An identity conflict leaves the affected master untouched. Import creates catalogue and directory records without stock, pieces, opening balances, barcodes or transaction postings.

### Import requests

- `POST /api/workspace/master-imports?entity=<branch>&kind=<kind>&id=<uuid>&action=review&file=<filename>` accepts raw CSV bytes and returns the durable review. The input hash binds the operation ID to that file. Kinds are `items`, `supplier` and `customer`.
- `POST /api/workspace/master-imports?entity=…&kind=…&id=…&action=confirm` records up to 20 rows. Canonical writes and their row receipts share the transaction. Existing command locks protect interactive writers as well as competing imports. A retry reuses the recorded import and row operation identities.
- `GET /api/workspace/master-imports?entity=…&kind=…&id=…` reads the original result. The response includes the file, whether confirmation has started, and rows with physical line, display name, state, reason and canonical master ID when available. A pending row remains unconfirmed.
- The same GET with `download=corrections` downloads confirmed correction rows as UTF-8 CSV. It includes the input columns, original record-start line, reason and any extra cells. Spreadsheet formula-like text is escaped. Correction files can be edited and reviewed under a new import identity.

The browser retains the latest import ID in this browser for the signed-in actor and branch. After a lost confirmation response, **Check import** reads that ID. If rows remain pending, **Resume import** picks up the same job. Recovery can also use the original ID through the authenticated GET after a browser change.

## Export contract

`GET /api/workspace/product-export?entity=<authorised branch>` downloads the signed-in business catalogue across its authorised branches and includes unassigned catalogue records in that business. Explicit per-branch visibility restrictions apply, and archived products are excluded. The requesting branch establishes access. Each record includes its product ID, design ID, design or variant label, branch, business and retained codes, supplier article code, catalogue barcode, category, common attributes, HSN reference, unit, available default prices and linked legacy master ID where present. The retained aliases column contains a JSON array. Blank price fields represent unavailable defaults.

The export covers catalogue records and price defaults. Stock, pieces, valuations and transactions are outside that file. Pagination uses immutable product IDs and requests 250 records per page until exhausted. Each page is read at request time. The route verifies all pages before returning the download. The CSV uses a UTF-8 BOM, CRLF, compatible quoting and formula protection. To retain leading zeros in spreadsheet applications that infer types, import Code and HSN as text columns.

The previous client-store transaction JSON and business snapshot downloads display **Unavailable**. They were incomplete and provided no restore capability.

## Release handoff

Apply the three forward migrations in order on the release agent's isolated target copy:

1. `20261206235247_merchant_master_csv.sql` adds the tenant- and actor-scoped import ledger, row confirmation commands and export paging. It depends on the Item Master catalogue, colour aliases, More contact audit, shared customer master and Purchase supplier registration commands in the pilot chain.
2. `20261207000504_merchant_branch_registration_review.sql` extends the existing Business details transaction and receipt. The owner or admin can record the branch registration type after reviewing the saved GSTIN and billing address. Existing IRP and turnover data are preserved on a re-review of the same GSTIN and registration type. Initial turnover remains unknown and existing e-invoice review gates still apply.
3. `20261207002036_merchant_staff_invitation_acceptance.sql` makes a verified staff acceptance, membership receipt and initial branch grant atomic. The invitation page uses an invitation-specific OTP request. Operational staff get access to the initial branch after accepting, subject to existing permissions. Authorized staff can sign in using their accepted link and verified phone while their membership is active. Owners still verify through email when creating an organization.

Rebuild the target-specific release manifest from the approved target snapshot before promotion. The historical manifest is unchanged. The fresh operational replay now includes forward migrations appended to its reviewed chain. The application change and all three migrations should be promoted together after release approval. This task uses isolated data only.

## Evidence

The [baseline browser run](evidence/baseline.json) used the reviewed pilot SHA `621489132bd0aa7e1841e19a71ccb6779d9ecf2c`. The item and supplier screens reported success with zero matching PostgreSQL records. The item appeared in the importing tab and disappeared from the fresh session. Sales could retrieve a canonical product omitted from the old product CSV.

The [authenticated browser results](evidence/acceptance.json) cover a newly registered synthetic merchant on isolated Supabase. Imported records survived reload and a fresh authenticated browser session. Masters, Purchase and Sales could retrieve them. The test also covered a dropped confirmation response, concurrent and repeated requests, a spreadsheet-safe correction file, tenant and staff access, and unchanged stock and balances during import. An export of 1,009 product rows matched the product IDs in PostgreSQL exactly. The additional catalogue rows were generated through authenticated imports.

The merchant completed email verification and password reset through Mailpit, then configured a branch and godown. The merchant invited a Sales staff member, who accepted with a local test OTP and switched between two businesses. The same merchant journey posted a Purchase and receipt, issued and paid a Sale, processed a return, completed a Production issue and receipt, and signed out. The browser reported zero page errors.

TypeScript, the production build, workspace and onboarding regressions, Sales posting and Production receipt regressions passed. Lint reported zero errors and 181 warnings. A fresh Supabase PostgreSQL 17.6 rehearsal applied all 212 migrations and checked the gated schemas and operational RPC contracts. A native PostgreSQL rollback regression also checked variant and parent identities, retained aliases, leading-zero codes, attributes, price, unit, stock isolation and direct database grants.

The browser screenshots use Threadflo's task headers, notice and button tokens, and compact navigation rows. The local app shows its Local preview marker. The partial result adds a row outcomes disclosure for reviewing individual records. The screenshots are available for founder review.

| State | Browser screenshot | Figma frame |
| --- | --- | --- |
| Complete | [390 × 844](evidence/complete.png) | [3040:39809](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=3040-39809) |
| Partial | [390 × 844](evidence/partial.png) | [3040:39833](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=3040-39833) |
| Interrupted | [390 × 844](evidence/interrupted.png) | [3040:39882](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=3040-39882) |

Run the browser acceptance script against a disposable local Supabase instance with GoTrue, PostgREST and Mailpit. Set the site URL to `http://127.0.0.1:3271`, allow its auth callback paths, require email confirmation and apply the full migration tree. Hosted email, SMS delivery and IRP registration require separate acceptance. Local staff acceptance uses the reserved NANP test number `12025550104` in the Supabase `auth.sms.test_otp` map and the matching value in `LOCAL_STAFF_TEST_OTP`. The disposable stack uses placeholder SMS provider configuration for the fixed test number. Set `LOCAL_STAFF_TEST_PHONE` to another mapped, reserved 202-555-0100 through 0109 number when repeating the test. [Supabase local auth testing](https://supabase.com/docs/guides/auth/testing-auth-flows)

```sh
node scripts/integration/real-auth-server.mjs 3271 <local-status.json>
node --import tsx scripts/integration/merchant-csv-acceptance.cjs <local-status.json> <evidence-directory>
```
