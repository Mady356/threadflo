# Contract compatibility

| Contract | Value on this branch | Source |
| --- | --- | --- |
| Canonical contract | `1.1.0` | `lib/canonical/registry.ts` `CANONICAL_CONTRACT_VERSION` |
| Connect envelope | `1.2` | `registry.connectEnvelope` and `CONNECT_CONTRACT_VERSION` in `lib/research/contract.ts` |
| Research contract | `1` | `RESEARCH_CONTRACT_VERSION` |
| Research schema | `20` | end of `lib/research/migrations/020_connect_contract_closure.sql` |
| Registry baseline pin | `97dbef19b78060b70f8da083f1afc51437d716eb` | historical capture, not this tip |
| Registry Connect pin | `647ff7a76d2c1b7452280c1b6f55e38a78966e9e` | historical capture inside #59, not the Connect tip |

`EvidenceEnvelope` requires `evidenceOrigin` (`synthetic_adapter`, `fixture_transport`, `provider`, or null) and `purpose`. Synthetic origin and `synthetic: true` stay paired. `buildEvidenceEnvelope` does not emit `contractVersion`, `schemaVersion`, `chronology`, or `modelTraining`.

`ProjectionState.currentBySubject` replaces `currentByNormalizer`. The key is `projectionSubjectKey` of identity material, normalizer id, and normalizer version. Equal `sourceUpdatedAt` on the same `recordId` is ordered by `versionNo` (`lineage_version`). Different record ids at the same instant are not ordered by version number. `canonicalInstant` writes UTC timestamps with milliseconds.

`DocumentResult` is the Connect 1.2 shape: `filename`, `mediaType`, `bytes`, and an optional sha256 or md5 checksum. Vision re-exports that type.

Provider acceptance on this tree checks Connect 1.2 envelopes, synthetic labelling, payload hash, normalized kinds, account-scoped identity, idempotent projection, golden report figures, out-of-order versions, the stock conflict above, normalizer upgrade pointers, and revocation and purge. It does not claim merchant accuracy.

The canonical verification suite still asserts that its captured fixture was taken at Connect `647ff7a7` and emitted by `research.evidence_outbox`. That pin was left in place. See remaining defects for Agent 2.
