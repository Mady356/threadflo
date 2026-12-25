# Forward bills on WhatsApp

A shop forwards a supplier's bill to one Threadflo number and gets a draft purchase. It uses Meta's official WhatsApp
API with Threadflo's own number. The shop links nothing, so its own WhatsApp number carries no risk.
Built 25 December 2026 on the founder's request. Off until its settings exist. Never used with a real phone.

## How it works
1. In Connections > Forward bills, a signed-in person gets a code and sends it from their phone. That links the phone.
   A code works once, for 30 minutes, and only its hash is kept.
2. Meta delivers each message to the existing signed webhook. Messages to the bills number go to `bill_inbox_items`.
   The message id, phone, file id and file name are kept, never the words of the message.
3. The sender's phone decides the shop and person. Access is checked again for every bill.
4. The file goes through the same storage, reader and draft as a bill photographed in the app. Nothing is recorded
   until the person checks the draft.
5. One reply says the draft is ready, with a link to it.

Limits: photo (JPEG, PNG, WebP) or PDF, 25 MB, one bill per message, 60 messages a day from one phone, three attempts.
A bill photographed on several pages has to be one PDF. An unknown phone gets one reply a day.

## To switch it on
- A Meta business account with WhatsApp, and a phone number that no shop uses, registered with the Cloud API.
- Apply `supabase/migrations/20261225090000_bill_inbox.sql` first.
- `WHATSAPP_BILLS_PHONE_NUMBER_ID`, `WHATSAPP_BILLS_NUMBER`, `WHATSAPP_BILLS_ACCESS_TOKEN`, plus the existing
  `WHATSAPP_APP_SECRET` and `WHATSAPP_WEBHOOK_VERIFY_TOKEN`. Enter them in Vercel, never in chat or HQ.
- Point the webhook at `/api/communications/webhooks/whatsapp` and subscribe to `messages`.

Code: `lib/communications/bill-inbox.ts`, `lib/communications/bill-draft.ts`. Tests: `npm run test:bill-inbox`.
