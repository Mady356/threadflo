# Protected merchant admission

The live gate stays closed. `connect_pilot_gate` is inserted as `closed`. An enrollment row is not collectable until an owner sets that value to `owner-enabled` and sets `owner_enabled` on that one row. Neither an environment variable nor a web request can do that.

`pilotDecision` in `lib/research/pilot-admission.ts` is the decision. It reads stored facts. The request may name a business, account, dataset, operation, window and host. A dataset, permission or host that is not on the row is refused. Empty account, dataset or capability lists authorize nothing.

Stages are `requested`, `verified_account`, `approved_collection`, and `active_access`. Collection is refused before `active_access`. OAuth is not that stage. `runAdmitted` records one bounded session and returns a ticket for that account, dataset and host. `assertProviderPermitted` still throws for a non-synthetic Connect provider. The ticket does not open egress. A call for a different account is refused.

`research_app` cannot update an enrollment. `pilot_emergency_stop` sets the gate to `stopped` and cancels running sessions. Only `research_worker` can execute it.

File evidence uses the existing upload path. A `file.upload` enrollment uses the logical dataset key (`sheet:<declared source>:<sheet>` or `json:<logical file>`), purpose `documents.files`, and host `file:local`. The Purchase invoice extractor is not part of this path.
