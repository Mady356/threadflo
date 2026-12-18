# 02 — Independent connector approaches

Researched 7 Dec 2026 from public docs, repositories and issue trackers. No library was installed or run, and no WhatsApp account was connected.

## The two families

1. **Official (Meta WhatsApp Business Platform / Cloud API).** These are authorized. They cover only what Meta exposes.
2. **Unofficial linked-device clients** (Baileys, whatsmeow, whatsapp-web.js and products built on them, such as Evolution API and Periskope). They see everything the phone sees. They are not authorized by WhatsApp's terms.

## Comparison

| | Cloud API (new number) | Cloud API + **Coexistence** (existing Business app number) | Groups API | Baileys / whatsmeow | whatsapp-web.js |
|---|---|---|---|---|---|
| Authorization | Authorized | Authorized; needs Tech Provider / Solution Partner + Embedded Signup v4 | Authorized; needs an Official Business Account | **Not authorized.** WhatsApp ToS bars unauthorized/automated access; Business App terms bar apps that "interact with our Business App Services without our prior written consent" | **Not authorized** (same) |
| Existing 1:1 chats | No (new number) | **Yes**, a one-time sync | n/a | Yes | Yes |
| Existing groups | No | **No**: "Group chats will not be synchronized" | **No**: API-created groups only, ≤ 8 participants, invite-link join, **not available on Business app numbers** | Yes | Yes |
| History completeness | None | Last 6 months, once, within 24 h of onboarding; media only within 14 days | n/a | Whatever the phone holds; the history flag is unreliable (Baileys #2441 reports) | Whatever WhatsApp Web loads |
| Messages sent from the phone | n/a | Yes (`smb_message_echoes`) | n/a | Yes | Yes |
| Edits / deletes | Yes (edit ≤ 15 min, revoke ≤ 2 days) | Yes for 1:1 | Not supported in groups | Yes | Yes |
| Reliability | Meta SLA-grade; webhooks retried by Meta | Same, with a 20 messages/s cap | Same | Breaks on protocol changes. Baileys shipped security release v7.0.2 (Dec 2026) for a handshake that accepted unsigned certificates | Breaks on WhatsApp Web DOM/JS changes (repeated fixes in v1.34.x) |
| Resources | Stateless webhooks: serverless is fine | Same | Same | One persistent WebSocket per number; maintainers publish no memory figures (**unmeasured**) | One headless Chromium per number (heavy; **unmeasured**) |
| Maintenance | Meta API version upgrades | Same, plus onboarding flow changes | Same | High: follow protocol changes and security releases | High |
| Credentials | System-user token; app secret for webhook HMAC | Same, plus a per-merchant token via Embedded Signup | Same | **Session keys equal full account takeover**; must be encrypted and isolated | Browser profile = full session |
| Licence | n/a | n/a | n/a | Baileys MIT, but its libsignal dependency is GPLv3 (maintainers migrating away); whatsmeow MPL-2.0 | Apache-2.0 |
| Suspension risk | Policy-based (spam, quality) | Same | Same | **Documented and unpredictable.** Baileys #2441 (maintainer confirmed error 463 = account restriction); #2850 ban after ~50 messages/day; #2805 "Instant Account Restriction upon QR Scan" (unconfirmed) | README: "not guaranteed you will not be blocked"; many restriction issues |
| Scales to 10k numbers | Yes | Yes | Yes | Needs a fleet of stateful workers and session storage; risk concentration on server IPs | Impractical (Chromium per number) |
| Fit with Threadflo | Good: reuses `lib/communications` Cloud adapter, webhook, worker | Good, plus onboarding work | Limited value | Needs a new containerized service; legal exposure | Poor |

## What the evidence does and does not show

- **Verified:** WhatsApp's consumer ToS and Business App terms prohibit unauthorized or automated access and apps that interact with the Business App without written consent. Meta's documented limits for coexistence and groups are verified from Meta's own pages.
- **Verified:** Baileys maintainers confirmed that error 463 is an account restriction (issue #2441). They attribute bans after bulk sending to WhatsApp's anti-spam, "regardless of the library" (#2850).
- **Anecdotal:** claims that read-only or low-volume use is "safe", and third-party "anti-ban" wrappers promoted in issue threads. Issue #2805 reports a restriction on QR scan alone, with no sending. **Read-only access does not remove account-level risk.** The risk attaches to the number, not to the action.
- **Unknown:** WhatsApp's actual detection logic. We will not research or implement evasion of it.

## Is there a supported path for what we need?

Partly.

| Need | Supported path? |
|---|---|
| 1:1 customer / supplier chats on an existing Business app number, including messages the shop sends from its phone | **Yes:** Coexistence (6 months of history, no groups) |
| New-number business messaging | Yes: Cloud API |
| Existing karigar / production **groups** | **No.** No official API reads existing groups. The Groups API cannot be used on Business app numbers and caps groups at 8 participants. |
| Personal WhatsApp numbers | No, and we should not want it. |

Production intelligence from groups has no authorized path today. The honest options are: (a) move production coordination into 1:1 chats on a coexistence number, (b) use Threadflo's existing share-sheet flow with structured replies, or (c) ask Meta for partner access. We do not recommend building an unofficial connector.

## Sources

[Meta Groups API](https://developers.facebook.com/docs/whatsapp/cloud-api/groups) · [Coexistence onboarding](https://developers.facebook.com/docs/whatsapp/embedded-signup/custom-flows/onboarding-business-app-users) · [Webhook components](https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks/components) · [Pricing](https://developers.facebook.com/docs/whatsapp/pricing) · [WhatsApp ToS](https://www.whatsapp.com/legal/terms-of-service) · [Business App terms](https://www.whatsapp.com/legal/WhatsApp-Terms-for-WhatsApp-Business-App) · [Business Platform terms](https://www.whatsapp.com/legal/WhatsApp-Terms-for-WhatsApp-Business-Platform) · [Baileys](https://github.com/WhiskeySockets/Baileys) ([#2441](https://github.com/WhiskeySockets/Baileys/issues/2441), [#2850](https://github.com/WhiskeySockets/Baileys/issues/2850), [#2309](https://github.com/WhiskeySockets/Baileys/issues/2309)) · [whatsapp-web.js](https://github.com/wwebjs/whatsapp-web.js) · [whatsmeow](https://github.com/tulir/whatsmeow) · [Evolution API](https://github.com/evolution-foundation/evolution-api)
