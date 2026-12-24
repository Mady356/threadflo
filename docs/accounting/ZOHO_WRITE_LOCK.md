# Zoho Books write lock

Founder decision, 23 December 2026: build Zoho posting, but keep it off until reading has been checked. Zoho is read-only for now.

`ZOHO_BOOKS_WRITES` controls it for the whole server. Only the exact value `on` unlocks writes. Blank, missing or anything else is locked.

## What the lock stops

| Place | While locked |
|---|---|
| Sign-in | Asks Zoho for read scopes only. If Zoho grants more, the token is revoked and nothing is connected |
| HTTP client | Refuses every request except GET before it leaves the server |
| Posting worker | Claims no jobs, so saved jobs stay pending |
| Setup | No business can turn automatic posting on, from the web or Bridge |

## Check before unlocking

In **More → Settings → Bridge → Zoho Books**:

1. Connect, choose the organisation, and save the branch with posting paused.
2. Map accounts and GST rates, and link customers, suppliers and items.
3. Run **Check before posting**. It prepares the 5 newest sales invoices and 5 newest purchase bills as posting would and compares them with Zoho. It sends nothing.
4. Clear every "Needs review" and "Does not match Zoho", and compare "Ready to post" totals and GST with the original documents.

The check does not cover payments, refunds or returns. They depend on invoices that are already in Zoho.

## Unlock

1. A founder approves it.
2. Set `ZOHO_BOOKS_WRITES=on` in Vercel and redeploy.
3. Reconnect Zoho for the business. The earlier sign-in can only read.
4. Turn on automatic posting for one business, post one test document, and read it back in Zoho before going further.

Unlocking applies to the server, but each business still has to reconnect and turn posting on. Only transactions confirmed after that are queued; older ones are not backfilled.

## Lock again

Remove the setting and redeploy. Jobs already queued stay pending and will post if writes are unlocked again, so review the queue first. Existing sign-ins keep their write permission at Zoho until they are disconnected, but Threadflo refuses to use it.
