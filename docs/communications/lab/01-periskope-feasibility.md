# 01 — Periskope feasibility and authorization

Researched 7 Dec 2026 from public pages only (no account, no trial, no API key, no terms accepted). Sources at the end. Status: **confirmed** (stated in docs), **limited** (stated with caveats), **unavailable**, **unverified** (not stated anywhere we could read).

## What Periskope is

A shared WhatsApp inbox that connects an existing WhatsApp or WhatsApp Business **app** number by scanning a QR code as a **linked device**. It is not a Meta Business Platform product. Its own terms call it "an independently developed, unofficial tool" not endorsed by WhatsApp or Meta. They also state that use "may potentially be in violation of WhatsApp's" terms, and that the customer accepts that numbers "could be blocked or banned".

## Capabilities

| Capability | Status | Notes |
|---|---|---|
| Connect existing WhatsApp / WA Business app numbers | Confirmed | QR scan as linked device. WhatsApp Business **API** numbers cannot be linked. |
| Existing 1:1 chats and groups | Confirmed | "Syncs all chats and groups that this number is part of." Group management API exists; bulk group actions need admin. |
| Historical sync depth | **Unverified** | No stated depth. A `resync` endpoint exists. |
| Real-time incoming events | Confirmed | `message.created` webhook. |
| Outgoing events (sent from phone) | Confirmed | Same event, `from_me`. |
| Delivery / read status | Confirmed | `message.ack.updated`, ack −1…5; group delivered/read counts. Read depends on recipient privacy settings. |
| Photos, video, documents | Confirmed | Media served from Periskope URLs. **Public URLs by default**; tokenised links only if "Media Privacy" is turned on. |
| Voice notes | Limited | Audio and "played" ack documented; voice notes not named explicitly. |
| Contact and group metadata | Confirmed | Contacts, members, roles; `chat.notification.created` for group changes. |
| Replies (quoted) | Confirmed | `quoted_message_id`. |
| Reactions | Confirmed | `reaction.created/updated`. |
| Edits | Limited | `message.updated` documented; not stated whether edits by **other** people fire events. |
| Deletions | Limited | `message.deleted` exists; not stated whether deletions on the phone or by others fire events. |
| Multiple numbers | Confirmed | `x-phone` header per request. |
| Webhooks | Confirmed | HMAC signature. The doc sample signs re-serialised JSON, not raw bytes. Test this before relying on it. |
| Webhook retries / replay / ordering | **Unverified** | Nothing documented. Plan for loss and reorder (the engine already does). |
| Connection health | Confirmed | `org.phone.connected/disconnected/qr/updated`. No reason codes. No webhook for WhatsApp restrictions (only shown in their UI). |
| Data export | Confirmed (Pro+) | CSV up to 100k rows by email. Media bytes not stated. |
| Data deletion | Limited | On request. The privacy policy has conflicting idle-account retention (15 days vs 12 months). Backups kept 7 days. |
| Access control | Confirmed | Admin sees all chats; Member sees labelled chats only; number masking; audit logs. **This is inside Periskope: Periskope itself still reads every chat on the number.** |
| API rate limits | **Unverified** | None published (the OpenAPI spec was not read). Their *pacing advice* (e.g. 50 messages/day for new numbers) is guidance, not a limit. |

## Commercial terms

- **API requires Pro or Enterprise.** Starter has no API or webhooks. There is a 7-day trial.
- **Pricing is per user AND per phone.** Users are people who log in; phones are connected numbers. The first phone is free; each extra phone costs the same as a user ($25 Starter / $35 Pro per month, monthly billing). The AI-facts page lists lower annual prices ($15 / $25), and a blog cites $20, so the sources conflict. Confirm in writing. No per-message fees.
- Enterprise has a minimum of 50 users or phones.
- No reseller, partner or white-label programme is published.

## Terms that matter for us

- **Section 5 (Prohibited Activities)** bars using the Site "as part of any effort to compete with us", systematic retrieval to compile a database without written permission, and reverse engineering. **Evaluating Periskope while we intend to build our own communication layer falls squarely within "effort to compete".** We must not start a trial or API evaluation without written permission from Periskope.
- Section 20: the customer bears all ban risk; no refunds for downtime caused by WhatsApp changes.
- Section 21: the customer indemnifies Periskope.
- Liability is capped at fees paid.
- Section 14: Periskope may terminate "for any reason or for no reason".
- Hosting is in the US. An Indian entity (Hashlabs India, Gurugram arbitration) applies to Indian billing addresses.
- AI features use Google Gemini. The privacy policy does not say whether WhatsApp content is used for AI.

## Assessment

Periskope is a well-documented webhook surface over a linked-device session. For our purposes:

- **Hard to reproduce:** operating linked-device sessions at scale, keeping up with WhatsApp Web protocol changes, and absorbing restriction incidents.
- **Not a moat:** shared inbox, labels, roles and exports. Threadflo's value is in the operational context, which Periskope does not have.
- **Platform risk is unchanged.** Periskope moves the engineering burden but not the account risk; its own terms push that risk onto the merchant.
- **Cost does not fit our target merchants.** It scales with seats *and* numbers. See [05-cost-model.md](05-cost-model.md).

**Recommendation:** treat Periskope as a possible, written-permission-only, single-number pilot provider. Do not adopt it as the merchant path. Do not trial it until a founder approves and Periskope agrees in writing.

## Questions for Periskope (send only with founder approval)

1. **Partnership.** We build operations software for Indian retailers and are exploring communication intelligence, possibly including our own connectors. Can we evaluate Periskope as a temporary integration under written permission, given section 5's "effort to compete" clause?
2. **Single-number pilot.** Can we get API and webhook access for one dedicated test number, with no extra users, during a pilot?
3. **Number-based pricing.** Is there pricing per connected number for a platform that serves many merchants, with no per-seat charge for merchant staff who never log in to Periskope?
4. **Data.** Who owns message data and media? Can we get a full export including media? What is the retention period for active accounts? How long after a deletion request does data leave backups? Is any WhatsApp content used for AI features or training?
5. **Webhooks.** What are the retry policy, ordering guarantees, replay options and published rate limits? Is the signature computed over raw bytes?
6. **Suspensions.** How many connected numbers have been restricted or banned in the last 12 months, and why? What is the mitigation and support process? Is there a webhook for restriction status?
7. **Protocol changes.** What is your history of outages caused by WhatsApp Web changes (dates, duration, data loss), and how is history recovered after a disconnect?
8. **Access scope.** Can the connection be limited so that Periskope does not store or sync chats the merchant has not selected?
9. **Data residency.** Is India hosting available? Who are your sub-processors? Can you share the DPA?

## Sources

[Pricing](https://periskope.app/pricing) · [AI facts](https://periskope.app/ai-info) · [Docs index](https://docs.periskope.app/llms.txt) · [Connect WhatsApp](https://docs.periskope.app/get-started/connect-whatsapp.md) · [Best practices](https://docs.periskope.app/get-started/best-practices.md) · [Webhooks](https://docs.periskope.app/api-reference/webhooks/introduction.md) · [Delivery status](https://docs.periskope.app/api-reference/delivery-status.md) · [Export](https://docs.periskope.app/features/export-data.md) · [Roles](https://docs.periskope.app/features/team-access-roles.md) · [Media privacy](https://docs.periskope.app/features/media-privacy.md) · [Terms](https://periskope.app/terms) · [Privacy](https://periskope.app/privacy) · [Security](https://periskope.app/security)
