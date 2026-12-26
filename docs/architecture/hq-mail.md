# Gmail in HQ

Conversations a founder gives the Gmail label **Threadflo** show in HQ at `/internal/control-room/map?area=gmail` (Connections → Gmail). Founders only. There is no code that changes or deletes mail. Since 25 December 2026 (Maadhavan's decision) the script also **sends the replies a founder presses Send on in Sales**, and nothing else: see "Sending" below.

Decided by Mady, 23 December 2026: personal Gmail accounts, one label, and AI may read labelled emails. Nothing gives them to AI yet.

## How it works

```
Gmail label ─► script in the founder's own Google account, every 10 minutes
                 │  POST /api/internal/hq-mail/gmail   Bearer tfgm_… (one key per mailbox)
                 ▼
     1. sync: "these conversations have the label" (id and change number)
     2. HQ answers which ones it does not have, or that changed
     3. thread: one whole conversation at a time ─► threadflo_hq.mail_*
```

- **The script** (`lib/hq-mail/script.ts`) is made on the Gmail page with a new key inside. Its manifest asks for `gmail.readonly`, `gmail.send`, web requests and its own timers. Google's permission covers reading the whole mailbox; the script reads only the label. It keeps no state: HQ says what is missing, so a run that is cut short continues next time. Its log has counts only.
- **HQ** (`lib/hq-mail/store.ts`, `supabase/hq/016_mail.sql`) holds no Google sign-in. It stores the key's SHA-256. The key can add conversations to one mailbox and read nothing back. The mailbox's address is fixed by its first run.
- **Stored:** text (20,000 characters an email), sender, recipients, date, subject, attachment names. The newest 100 emails of a conversation, 2,000 conversations a mailbox, three mailboxes a founder.
- **The same email in two mailboxes** is stored once. Its id comes from Message-ID, sender and date, so an email that copies another's Message-ID does not hide it.
- **Removing the label deletes** it from HQ, unless the other founder's mailbox still has it. Two complete lists at least five minutes apart must agree, so it takes 10 to 20 minutes. A partial list, or a mailbox where the label itself is gone, deletes nothing and shows a warning.
- **Disconnect** ends the key and deletes the mailbox's emails.
- **Both founders** read every stored conversation. Only the owner replaces a script or disconnects.
- **Emails are data.** They are shown as plain text, never as HTML, and never followed as instructions.

"They wrote last" and "No reply for 3 days or more" come from who wrote last and when. HQ does not know whether an email needed an answer.

## Sending

A founder presses **Send from Gmail** on a reply in Sales ([hq-sales.md](hq-sales.md)). HQ still holds no Google sign-in and sends nothing itself:

```
Send in Sales ─► threadflo_hq.sales_outbox (queued)
script, every minute ─► POST … {action: "outbox"}   HQ hands over at most 5, marking each "sending" in the same statement
                    ─► Gmail sends it as a reply in its own conversation
                    ─► POST … {action: "sent" | "failed", id}
```

- **From the founder's own mailbox only.** The reply goes to the script of a mailbox that founder owns and that holds the conversation. A conversation only the other founder labelled cannot be sent from.
- **To the address on the sheet.** The recipient is the person's address in Sales when Send was pressed, never an address read from an email. The script checks its shape again, and takes the subject and the reply headers from the conversation itself.
- **Once.** The page's own key makes a second press the same row. A row is handed to the script once; if the script never reports back it shows as "Not confirmed" after 10 minutes and is not handed over again.
- **Take it back** works only while the reply still waits, which is at most a minute.
- **Plain text only**, at most 4,000 characters. A reply that looks like it carries a password or a key is refused.
- **Every row is kept** as the record of who sent what to whom. HQ's own login cannot change or delete it.
- **An older script keeps reading** and cannot send: it never asks for the outbox. Sales then offers "Copy for Gmail" and says why. To send, the founder makes a new script (New script on the Gmail page), pastes both parts again and runs `start`; Google asks for the new permission.

Run `supabase/hq/022_sales_send.sql` once. Until then nothing about sending shows.

## Setting it up

Once: run `supabase/hq/016_mail.sql` in the `threadflo-hq` database. No Vercel setting is needed. Until then the page says "Not set up yet" and a script's calls answer 503.

Each founder: the steps are on the Connections page, under Gmail.

## Limits

- Not tried with a real Google account yet, reading or sending. Check after 8 days that it still runs without signing in again. The default Apps Script project is used, not a Google Cloud project in testing mode, whose sign-ins end after 7 days.
- A college or company account can block Apps Script.
- An email with no plain text is turned from HTML into text simply; tables lose their layout.
- Matching emails to shops is part 2 of [the HQ Sales plan](../plans/hq-sales.md).

## Tests

`scripts/hq-mail-tests.ts` (in `test:atlas`) runs the real script against a made-up Google. `scripts/hq-mail-db-tests.ts` (in `test:hq-worker`) uses real Postgres and HQ's own role.
