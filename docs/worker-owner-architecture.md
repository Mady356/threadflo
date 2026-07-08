# Worker Execution and Owner Analytics Architecture

Satvaseekr has two user-facing layers backed by one operational data model.

## Worker execution layer

Workers use **My Work**, Master Search, barcode scanning, and familiar forms. They do not need to understand Product Passport internals to complete daily work.

Each worker form is registered in `lib/operational-form-registry.ts`. The registry defines:

- required function access;
- primary and linked record types;
- the existing store handler that performs the transaction;
- the operational event emitted after success;
- analytics/passport targets;
- the next workflow rule.

`submitOperationalForm` in the OS store runs the shared pipeline. It validates access and required fields, calls the existing real transaction handler, writes a structured operational event, links the submission to passports/masters/people, and creates the next persisted work item when the registry declares a handoff.

## Owner and operations layer

Owners and operational heads continue to use:

- Product Ledger and Product Passports;
- Item Master and supplier relationships;
- Person and Customer Passports;
- module ledgers, exceptions, approvals, and analytics.

These views consume the same records and operational events created by worker forms. They are not a separate data entry system.

## Current form mappings

| Form | Primary record | Background links | Next handoff |
| --- | --- | --- | --- |
| Purchase Entry | Purchase entry | Invoice lines, Item Master, Product Passport, inward movement | Barcode/inward task for Inventory |
| Invoice Review | Purchase entry | Invoice lines, Item Master | Unmapped-line review when applicable |
| Barcode Printing | Barcode label event | Product Passport, Item Master | Production review for eligible material |
| Godown Transfer | Inventory movement | Product Passport, Item Master | None |
| Job Issue | Job issue/slip | Lines, Product Passport, person, movements | Receive-work task |
| Job Receive | Job receive | Issue, Product Passport, product version, movement | QC task |
| QC Check | QC record | Product Passport, job, person | Route according to QC result |
| Add to Cart | Customer cart item | Product Passport, Customer Passport, interaction | None |
| Checkout | Sale entry | Sale lines, Product Passport, Customer Passport, sale movement | After-sales when created |
| Item Master Edit | Item Master | Supplier and linked Product Passports | None |
| Item Reorder | Work item | Item Master and supplier | Purchase role owns task |

## Function access

Roles are presets. The effective access layer is function-based and can be overridden through the existing entity-access permission record. UI forms are only shown when the user has a required function, and the pipeline repeats the same check at submission time.

## Master Search and scan

Master Search indexes real Product Passports, Item Masters, customers, suppliers, invoices, job issues, and locations. Results expose only role-appropriate records and function-allowed actions. Barcode/manual scan resolves physical-product codes to Product Passports and repeatable supplier-item codes to Item Master records.

## Extension rule

New worker forms should be added by:

1. implementing or reusing a real store transaction handler;
2. registering the form and its mappings;
3. submitting through `submitOperationalForm`;
4. defining a next-workflow rule only when a real persisted handoff exists;
5. keeping owner analytics derived from records and events rather than creating parallel UI state.

