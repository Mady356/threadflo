# 07 — File ingestion

The existing upload path is unchanged when no submission is supplied: CSV, XLSX, JSON and PDF still land on the `file.upload` connection, original bytes are kept, and the sha256 duplicate check still returns the existing document.

`FileSubmission` adds a declared source, a technical capability, a column map, an import version and an evidence class (`uploaded`, `provider_report`, or `manual`). `verified_provider` is false. A declared source that is a live provider id (`shopify`, `razorpay`, `shiprocket`, `delhivery`, `meta.ads`, `tally.bridge`, `zoho.books…`) is rejected, so an upload cannot wear a provider's identity.

The column map is checked against the header text. An identity column must exist. Duplicate identity values in one sheet fail the upload. Mapped fields are stored beside the original cells. The dataset descriptor records `businessCapabilities` with `support: "declared"`.

A spreadsheet or JSON upload uses one dataset key for the logical file: `sheet:<declared source or filename>:<sheet name>`, or `json:<declared source or filename>`. A later upload of different bytes for that same declared source updates the same dataset and adds a record version. The document sha256 stays the content identity. Uploading the same bytes again returns the existing document and does not create another dataset. The key is at most 200 characters.

On Connect, `file.upload` needs a consent row before ingest. Research deployments skip that check.

The merchant mapping screen is not in this change. Businesses with no provider can still upload a file and use the operational app as they do today; the upload is evidence of what the merchant submitted, not of what a provider asserted.

Provider-generated logistics reports continue to use the existing report ingestion path, which already requires the tenant consent reference.
