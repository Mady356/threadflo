# Merchant authorization and Agent 1 handoff

This checklist describes a future authorization gate. It is not consent, and checking it does not enable live access in these fixture adapters.

## Merchant authorization checklist

- Record the business owner, exact merchant/client/company accounts, provider, consent reference, authorized researcher, purpose, datasets, date windows, retention and deletion date in the shared research tenant/grant process.
- Obtain separate consent for a direct Delhivery account versus Shiprocket-mediated carrier evidence. Confirm that a token is authorized for the specific account, host and shipment cohort; possession of an AWB is not authorization.
- Use a dedicated restricted Shiprocket API user where supported, document enabled modules, and verify actual grants. The authentication login is a narrowly allowed credential exchange, never an operational POST. Obtain/store only the authorized token; never persist email/password through the non-OAuth credential form. Expiry requires a fresh transient login and reconnect, with no invented refresh-token API.
- For Delhivery, confirm production versus testing account/token, native client identity, account manager approved read access and permission to retrieve the requested AWBs. The static token can be write capable. Read-only scope introspection is not established; a write-capable exception would require explicit acceptance plus exact read endpoint guards before future live work.
- Implement and independently review the foundation's [worker-only credential design](../15-credential-isolation.md). Keep the web process unable to decrypt stored credentials, with a separately authorized isolated database and worker identities. This is a required existing gate, not implemented by Agent 4.
- Verify API versions, response envelopes, empty-account identity behavior, pagination ceilings, rate-limit headers, date filters and source history with consented samples. Compare fetched counts to authorized merchant exports before describing historical completeness.
- Minimize data before retrieval where possible. Justify necessary region granularity. Restrict customer names, addresses, contacts, GPS, POD signatures and financial account details; use shared masking, sensitive-view audit and export permissions. Raw original documents are unmasked downloads and need explicit authorized scope.
- For export alternatives, have an authorized merchant user supply existing reports/PDFs through shared upload. Preserve original filename, bytes, hash, report range/timezone, account and generating source in provenance/sidecar evidence. Do not scrape hidden endpoints, configure report schedules, fetch arbitrary signed URLs, or alter provider settings.
- Agree reconciliation review with merchant accounting evidence: delivery versus collection versus remittance versus bank receipt; wallet top-up versus fee; estimate versus actual charge; underlying courier versus aggregator invoice; RTO versus customer return. No canonical posting, automatic linking, operational stock or saleable status changes.

## Shared-contract issues for Agent 1

No shared collection, persistence, security, auth, profiling, comparison or Explorer file was modified. Only the permitted adapter registry receives registration lines. Provider fixtures use the shared services with an injected fixture transport.

| Issue | Current handling | Future owner decision |
|---|---|---|
| Credential isolation proposal remains incomplete | Fixture credentials only; synthetic hosts and production registry gate | Agent 1: implement/review worker-only lifecycle before live access |
| Conventional Delhivery lacks verified historical enumeration and self-account endpoint | Explicit known-AWB cohort; fail closed on missing/mismatched Client; no historical importer | Obtain authorized schema/account identity evidence, or extend contract only after review |
| Non-OAuth connect persists submitted credential fields verbatim | Shiprocket rejects password-bearing credentials; transient login returns token-only values | Agent 1: optional worker-side ephemeral auth operation, preserving contract version discipline |
| Delhivery MCP exposes both reads and operational exception updates | Discovery only; no MCP client, tool registration, server subprocess or credentials | Agent 1: reviewed tool-schema allowlists, pinned server/hosts, bounded pagination, account identity and read-body validation needed |
| Foundation dev transport knows only its original two simulators | Logistics review script injects fixture transports and seeds unchanged Explorer | Agent 1: optional agreed simulator registration seam; ordinary Explorer collect/health for logistics is currently unsupported |
| Document URLs can be dynamic/hosted elsewhere | No broad document GET rule or arbitrary URL fetch; exact-byte upload fallback tested | Agree fixed provider document hosts/paths and redirect/authorization semantics from authorized samples |
| Missing history/export provenance is not native API completeness | Explicit file-upload origin and synthetic labels | Consider optional dataset/report completeness metadata, without changing shared contract here |

The foundation PR remains [#45](https://github.com/Mady356/threadflo/pull/45); this PR is stacked against `codex/integration-research-foundation`. The outstanding issues are handed off in the PR and this document; no owner approval or shared-contract implementation is implied. Fixtures can be reviewed now. Live merchant work remains blocked on authorization and the credential-isolation implementation.
