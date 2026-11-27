# 15 Credential isolation: current state and worker-only proposal

**Status:** proposal. It must be implemented before any live merchant research. Nothing in this branch connects to a real provider.

## What is true today (verified by B10 and A22)

| Boundary | Enforced |
|---|---|
| Web role (`research_app`) reads `credential_ciphertext` | ✗ refused: the column is excluded from `research_app` SELECT privileges |
| Web role calls `research.connection_secret()` | ✗ refused: function execute is granted to `research_worker` only |
| Worker role decrypts for a researcher without `import` on that tenant | ✗ refused inside the function |
| Credentials in API responses, exports, audit or logs | ✗ none (A22, B10) |
| **A process holding `research_worker` decrypts for any researcher with `import`** | ✓ possible. **This is the gap.** |

The gap exists because the web process performs some operations that need plaintext credentials, and it does them by switching to `research_worker` (`lib/research/connections.ts → credentialsFor`):

- connect, which validates plaintext the researcher just submitted (no decryption needed);
- disconnect, which revokes at the provider;
- health checks;
- discovery;
- provider document retrieval.

If the web server is compromised, an attacker holding `RESEARCH_CREDENTIAL_KEY` and a database connection with `research_worker` can decrypt every credential of every tenant where any researcher has `import`.

## Proposed design: the web tier can seal but never open

1. **Asymmetric sealing.** Replace the symmetric `RESEARCH_CREDENTIAL_KEY` with an X25519 key pair. Envelope format: ephemeral X25519 key exchange, then HKDF-SHA256, then AES-256-GCM with the connection id as associated data. Node's `crypto` supports all of it, so no new dependency is needed.
   - The **public key** is in web configuration. The web process encrypts what the researcher submits (API keys, OAuth tokens it just received) and stores only ciphertext.
   - The **private key** exists only in the worker's environment or secret store. The web process cannot decrypt even if fully compromised.
   - Binding the connection id as associated data stops ciphertext being swapped between connections.
2. **Connection operations queue.** Add `research.connection_ops(id, tenant_id, connection_id, kind in ('health','disconnect_revoke','discover','fetch_document','refresh'), requested_by, status, result, …)` with the same RLS as `import_runs`.
   - The web process inserts an operation and polls its status.
   - The worker claims it with the same lease, fencing and audit pattern as imports.
   - Disconnect becomes two steps. The web process immediately sets `status = 'disconnected'` and cancels runs; the fence stops collection at once. It then queues the provider revoke and the ciphertext wipe for the worker.
3. **OAuth.** The callback still runs in the web tier, because the redirect lands there. It exchanges the code, seals the tokens with the public key and discards the plaintext. The PKCE verifier and state are sealed for the web tier's own short-lived use under a separate web-side key, which never touches provider credentials. The identity check (`validate`) moves to a queued `validate` operation, so the web tier never makes provider calls with stored credentials.
4. **Database roles.**
   - `research_web` (LOGIN) is granted `research_app` only. It has no `research_worker`, so `connection_secret()` cannot be executed at all.
   - `research_collector` (LOGIN, on worker hosts only) is granted `research_worker`.
   - Keep the current scope check inside `connection_secret()`, so the worker still acts only within its requester's grant.
5. **Key handling.** Generate the private key on the worker host and back it up offline. Rotate by re-sealing: the worker decrypts with the old key and seals with the new one, as a queued `rekey` operation. Log key ids, never key material.
6. **Tests to add** when this is implemented:
   - the web role cannot call `connection_secret` (permission denied);
   - the web process with only the public key cannot open stored credentials;
   - every lifecycle operation completes through the queue;
   - a swapped ciphertext fails authentication (associated-data mismatch);
   - disconnect blocks collection before the revoke operation runs.

## Interim rules until implemented

- No live merchant credentials are stored. This is already required by the live access gate in [12](12-agent-handoff.md#live-access-gate).
- Provider agents build against fixtures and the contract kit. Their adapters do not change when the credential path moves to the worker, because the `AdapterContext` shape stays the same.
