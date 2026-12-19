# Downstream consent

The projection worker reads the payload inside the same delivery it applies. `evidence_source` refuses that read when consent has expired, been revoked, or no longer matches purpose and subprocessors. Migration `021` adds `consentCheckedAt` as `statement_timestamp()` on the success path only. `deliveryAuthorization` accepts that stamp only when it parses and is within two minutes of the worker clock. A missing, unparseable, or older stamp is `consent_revoked`. The worker holds the delivery and does not project it. A stamp is not copied from the envelope, so an older queued observation is not a standing grant. When the transport implements `confirmAuthorization`, the worker calls it after the read and before the destination write. A revocation in that gap holds the delivery.

What the tests cover:

- A payload read with no stamp is held.
- A stamped read within two minutes of the worker clock can be applied. The same delivery is held when `confirmAuthorization` returns `consent_revoked` after that read.
- The Connect sim throws `consent_revoked` when the account is revoked or the tenant is purged, including a read that races an in-flight request.
- An older consent does not delete a connection that a newer consent still allows. That is migration `020`, already enforced.
- `privacy_purge` and `tenant_purge` remove the matching projected subjects and quarantine the account. A later observation for that account is `revocation_already_applied`.
- Restoring a pre-purge dump still requires `import_privacy_tombstones` and `reapply_privacy_tombstones`. The Connect enforcement test is that rehearsal.

The destination in this tree is still an in-memory stand-in. There is no distributed transaction between Connect and a canonical database. A crash after the destination write and before the acknowledgement leaves the delivery pending; the next poll acknowledges the same receipt. A consent change in the moment after the stamp and before the write is the remaining window. The stamp is checked immediately before the write, and a failed read never becomes `consent: granted`.
