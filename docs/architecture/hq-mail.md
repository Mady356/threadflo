# Gmail in HQ

Conversations a founder gives the Gmail label **Threadflo** show in HQ at `/internal/control-room/map?area=gmail` (Connections → Gmail). Founders only. HQ only reads: there is no code that sends, changes or deletes mail.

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

- **The script** (`lib/hq-mail/script.ts`) is made on the Gmail page with a new key inside. Its manifest asks for `gmail.readonly`, web requests and its own timer. Google's permission covers reading the whole mailbox; the script reads only the label. It keeps no state: HQ says what is missing, so a run that is cut short continues next time. Its log has counts only.
- **HQ** (`lib/hq-mail/store.ts`, `supabase/hq/016_mail.sql`) holds no Google sign-in. It stores the key's SHA-256. The key can add conversations to one mailbox and read nothing back. The mailbox's address is fixed by its first run.
- **Stored:** text (20,000 characters an email), sender, recipients, date, subject, attachment names. The newest 100 emails of a conversation, 2,000 conversations a mailbox, three mailboxes a founder.
- **The same email in two mailboxes** is stored once. Its id comes from Message-ID, sender and date, so an email that copies another's Message-ID does not hide it.
- **Removing the label deletes** it from HQ, unless the other founder's mailbox still has it. Two complete lists at least five minutes apart must agree, so it takes 10 to 20 minutes. A partial list, or a mailbox where the label itself is gone, deletes nothing and shows a warning.
- **Disconnect** ends the key and deletes the mailbox's emails.
- **Both founders** read every stored conversation. Only the owner replaces a script or disconnects.
- **Emails are data.** They are shown as plain text, never as HTML, and never followed as instructions.

"They wrote last" and "No reply for 3 days or more" come from who wrote last and when. HQ does not know whether an email needed an answer.

## Setting it up

Once: run `supabase/hq/016_mail.sql` in the `threadflo-hq` database. No Vercel setting is needed. Until then the page says "Not set up yet" and a script's calls answer 503.

Each founder: the steps are on the Connections page, under Gmail.

## Limits

- Not tried with a real Google account yet. Check after 8 days that it still runs without signing in again. The default Apps Script project is used, not a Google Cloud project in testing mode, whose sign-ins end after 7 days.
- A college or company account can block Apps Script.
- An email with no plain text is turned from HTML into text simply; tables lose their layout.
- Matching emails to shops is part 2 of [the HQ Sales plan](../plans/hq-sales.md).

## Tests

`scripts/hq-mail-tests.ts` (in `test:atlas`) runs the real script against a made-up Google. `scripts/hq-mail-db-tests.ts` (in `test:hq-worker`) uses real Postgres and HQ's own role.
