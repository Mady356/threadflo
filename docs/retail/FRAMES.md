# Approved frame mapping

These are contextual states of the existing application, not a new 37-step wizard. All paths below are relative to the repository root. Browser tests use isolated API fixtures; SQL and connected-service tests are separate evidence. A mapped state is not a claim of live provider/device validation.

| Frame | State | Active implementation | Behaviour | Evidence / limit |
| --- | --- | --- | --- | --- |
| P01 | Purchase home | PurchaseHome | Existing route, scan/upload/manual and recoverable worklist | Purchase browser |
| P02 | Invoice scanner | PurchaseCamera / invoice scanner | Continuous document capture retained | Capture tests; physical camera approval outstanding |
| P03 | Review pages | ScanPages | Retained original pages, reorder/retake/remove | Existing capture/photo suites |
| P04 | Adjust corners | PageCorners | Document-only corner correction retained | Existing capture suites |
| P05 | Read & match | ReadingProgress / PurchaseEntry | Real OCR/run status retained; no fabricated percentage | Existing capture/reading suites |
| P06 | Confirm a match | retail/PurchaseReview | Explicit candidate selection; stale choice rejected | Receipt SQL |
| P07 | Photograph new item | GuidedProductCamera / PurchaseEntry | New-design invoice sequence; existing designs skip capture | Receipt/photo sequence suites; camera browser |
| P08 | Review item photo | GuidedProductCamera | Use/retake/detail/gallery and retained-file retry | Camera browser |
| P09 | Review purchase | retail/PurchaseReview | Compact source invoice review and explicit physical receipt | Purchase browser + receipt SQL |
| P10 | Invoice details | PurchaseEntry editors | Existing supplier, invoice, line, tax and transport sheets | Purchase browser + calculation suites |
| P11 | Recorded purchase | retail/PurchaseReview | Same record; recorded versus accounting-pending receipt | Purchase browser + receipt SQL |
| P12 | Print labels | retail/PurchaseLabels | Original receipt barcodes, one initial batch and Bridge reprint review | Purchase browser + receipt SQL; transport suite |
| M01 | Existing product page | PassportOverview | Existing Item Master, photos/tabs and shared colour choices | Type/build; shared editor browser |
| M02 | Add a colour | retail/ColourEditor | Name, optional retained photograph, save | Sales/camera browser; SQL catalogue tests |
| S01 | Inventory first | SalesWorkspace / SalesCatalogue | Inventory landing, customer context and one existing visit/cart | Sales browser |
| S02 | Customer sign-in | retail/CustomerSignIn | Separate customer flow; walk-in always available | Sales browser; verification SQL |
| S03 | Verify customer | retail/CustomerSignIn | Real provider boundary; code delivery unavailable by default | Verification SQL; browser unavailable state |
| S04 | New customer | retail/CustomerSignIn | Verified new-customer minimal registration | Verification SQL; provider staging required |
| S05 | Recognised customer | SalesWorkspace customer-context sheet | Scoped current customer, interests, visits and permission | Sales browser; existing staff policy |
| S06 | Saved visits | retail/SavedVisits | Existing durable customer/store visits; explicit selection | SQL revision/switch tests; route fixtures |
| S07 | Recheck saved cart | SalesWorkspace resume sheet | Only changed rows; fresh stock/price/readiness check; no substitution | SQL stock/revision guards; implementation review |
| S08 | Visit details | VisitContextEditor | Optional context retained on existing visit | Existing Sales service suite |
| S09 | Switch customer | SalesWorkspace selectCustomer | Save previous context and create separate visit | Sales browser + PostgreSQL customer-switch guard |
| S10 | Unavailable item | SalesCatalogue / retail-stock | Custody, quality, reservation and location authority | Catalogue + Production + retail SQL suites |
| S11 | Scan a piece | ProductCodeScannerDialog / SalesWorkspace | Exact native barcode first; legacy label controlled lookup | SQL duplicate/exact identity tests; scanner retained |
| S12 | Choose colour | PiecePicker / ColourChoices | Stage unknown-piece choice; known colour skips | Sales browser + retail SQL |
| S13 | New colour at sale | retail/ColourEditor | Same optional-photo editor, preserving caller/cart/name | Sales camera-denial browser; retained-file tests |
| S14 | One editable cart | retail/Cart | Presentation of existing durable SalesVisit, no second cart | Sales browser |
| S15 | Identify selected piece | retail/PiecePicker | Explicit exact stock/lot selection; no arbitrary Add allocation | Sales browser + competing PostgreSQL allocation |
| S16 | Alteration for customer | SalesWorkspace item editor | Existing linked alteration and ready date/measurements | Connected Sales + retail SQL suites |
| S17 | Record payment | SalesWorkspace payment sheet | Paid walk-in; visible dock; staff-recorded payment truth | Sales browser + SQL paid-walk-in tests |
| S18 | Recorded sale | SalesWorkspace / SalesBill | Issued snapshots, receipts and existing contextual actions | Lost-response browser; connected Sales suite |
| S19 | Later collection | SalesCollection | Existing readiness/collection and original reservation | Connected Sales + retail SQL suites |
| S20 | Return on original sale | SalesReturns | Original-value return, held disposition and stable barcode | Connected Sales + retail SQL suites |
| S21 | Sales history | SalesHome at /sales/history | Secondary history, In progress / Completed | Existing connected home; type/build |
| X01 | Offline draft | useSalesVisit / purchase draft and photo outboxes | Device recovery, same pending operation, truthful unsynced state | Lost-response browser + capture + SQL replay |
| X02 | Stock changed | useSalesVisit / service and SQL revisions | Recoverable losing cart, no silent overwrite | Real PostgreSQL concurrent tests |
