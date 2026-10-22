# Windows signing handoff

The 0.3.0 candidate is an unsigned development installer. Merging its source
does not make it a signed public release. Automatic update downloads remain
disabled for development builds.

## What the publisher must provide

1. The legal publisher name and registration country, with the legal identity
   and address evidence requested by the signing provider.
2. A publicly trusted signing service or certificate. For an eligible publisher,
   Azure Artifact Signing needs an Azure subscription, Entra tenant, signing
   account, completed identity validation and a Public Trust certificate profile.
   Microsoft's current [eligibility list](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart)
   does not include India. An India-registered publisher should use a trusted
   CA's organization-validated certificate with a cloud HSM or hardware token.
3. Protected CI access scoped to signing this application. Prefer a supported
   federated identity integration; otherwise store the provider credential only
   in a protected GitHub environment. Never put private keys or passwords in
   source, build logs or chat.
4. The exact certificate publisher name and non-secret provider metadata. For
   Azure, this includes the tenant/client identifiers, account name, regional
   endpoint and certificate profile, with the certificate-profile signer role.

Azure eligibility and identity setup are documented in Microsoft's
[Artifact Signing quickstart](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart).
The [Windows signing comparison](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options)
explains the CA/HSM alternative and SmartScreen reputation. A new valid signature
does not guarantee that SmartScreen will immediately stop showing warnings;
an EV certificate should not be bought solely for that purpose.

## Repository integration after credentials exist

- Configure the installed electron-builder v26 signing integration. Its
  [Windows signing reference](https://www.electron.build/v26/docs/features/code-signing/code-signing-win/)
  documents `win.azureSignOptions` and the traditional SignTool path.
  Replace the current `win.signAndEditExecutable: false` development setting
  with the selected signing configuration.
- Sign the bundled Rust engine, Electron application and final NSIS installer
  with the same intended publisher, SHA-256 file digests and an RFC 3161
  timestamp. Verify each final Authenticode signature and certificate chain.
- Set `THREADFLO_BRIDGE_SIGNED_RELEASE=true` and
  `THREADFLO_BRIDGE_PUBLISHER` only in the actual signed release build. The
  publisher must exactly match the certificate and generated update metadata.
  These values generate the immutable application update policy; setting a
  flag does not sign anything.
- Publish the signed installer and corresponding `latest.yml`/blockmap to
  `https://updates.threadflo.in/bridge/electron/` only after acceptance. Preserve
  the existing publisher verification and development update restrictions.
- Test a signed clean install, an upgrade preserving pairing, a signed update,
  rejected wrong-publisher/unsigned updates and rollback/recovery. The existing
  Server 2025 VM can cover that environment; it does not establish Windows
  10/11 compatibility or physical printer acceptance.

No signing subscription or certificate was purchased, no credentials were
created, and no unsigned build was published to the update feed in this task.
