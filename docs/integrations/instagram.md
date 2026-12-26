# Instagram for a shop

**More → Connections → Instagram.** Built 26 December 2026 on Maadhavan's go-ahead, for shops' own accounts. Off until `THREADFLO_INSTAGRAM` names the business. Needs one database change: `20261226100000_instagram.sql` (four new tables and one private file store; nothing existing is touched).

**It has never spoken to the real Instagram.** The tests use a stand-in for Meta, written from Meta's pages. The screens are proposed: they are not in Figma and not approved.

## What it does
- **To answer:** who wrote and has no answer yet, with how much of the 24 hours is left. An answer typed in the Instagram app counts.
- **New post:** photos from the shop's items (name and price can be written on them) or from the phone, or a video. It goes up as a post, a story or a reel. From two photos on, Threadflo can make a short reel: each photo moves slowly and fades into the next. No music.
- **Manage:** read earlier chats once, stop reading, disconnect.

## Rules that are easy to break
- **Only a person posts.** Nothing goes up without someone pressing Post, and never more than half an hour after that.
- **A post is published once.** If Instagram gives no clear answer the post becomes "Check Instagram". It is never sent again by itself. "Ask Instagram again" settles it.
- **People answer in Instagram.** Answering from Threadflo is built but has its own switch, `THREADFLO_INSTAGRAM_REPLY`, off by default. INT-AGT-006 says staff send replies themselves and customer bots are deferred. No bot and no AI is part of this.
- **Owners and admins only.** Buyers' words are never logged. They are deleted 30 days after they were sent, when the next message arrives or someone opens the screen. There is no timer yet.
- **A message a buyer takes back is deleted here too,** even while reading is stopped. Meta requires it.
- **Photos, videos and voice notes from buyers are not copied.** Only the kind is kept.
- **Anything granted beyond what is asked for is handed back,** adverts above all.
- Connecting a different account deletes what was kept for the old one.

## Set up, once for Threadflo
1. A Meta business account (business portfolio) in the company's name.
2. A Meta app owned by it, with the use case **Manage messaging & content on Instagram**.
3. **API setup with Unified login → Create new configuration.** Take out `ads_management` and `ads_read`, or every connection is refused. Keep `instagram_basic`, `instagram_manage_messages` and `instagram_content_publish`. Leave out the ad account.
4. Redirect URL: `https://<app host>/api/integrations/instagram/callback`.
5. **Configure webhooks:** `https://<app host>/api/communications/webhooks/instagram`, the verify token, and the field `messages`.
6. Apply the migration, then set the `INSTAGRAM_*` values and `THREADFLO_INSTAGRAM` (`.env.example`).
7. The app has to be published. Until App Review, only people with a role on the app can connect, and Meta says only their messages arrive.
8. **App Review** and **Business Verification** before any shop that is not ours. Meta asks for a recording of the working inbox.

## First real test
A test Business account of our own and two founders as Instagram Testers. Check each, and write down what differs:
1. The sign-in returns, and one account is found. Meta may grant permissions with names this code refuses.
2. A text, photo, voice message, story reply, shared post and shared reel each arrive with the right words. Take one back.
3. An answer typed in Instagram clears the buyer from the list.
4. One photo, three photos, a story, a phone video and a reel from photos each go up.
5. Disconnect, and see that Meta lists Threadflo no longer.

## Not known until then
- Whether a different token call is needed to give back access under Unified Login.
- Whether earlier chats can be read with this sign-in: Meta's page shows it for the older one.
- How long making a reel takes on Vercel. It took 9 seconds for 5 photos on a two-processor machine; the limit is 150.
- What Meta's Platform Terms allow to be done with buyers' messages. Not read yet. Needed before review, and before any AI reads them.

## Files
| File | Job |
| --- | --- |
| `lib/instagram/graph.ts` | Every call to Meta |
| `lib/instagram/webhook.ts` | Checks Meta's signature and reads what it sent |
| `lib/instagram/model.ts`, `media.ts`, `reel.ts` | Words and limits, photos, the reel |
| `lib/server/instagram.ts` | Connecting, keeping messages, posting |
| `components/threadflo/connections/Instagram.tsx` | The screens |

The reel needs a video program. `ffmpeg-static` is an optional package (about 80 MB) packed with the Instagram routes only. If it could not be installed, "Reel from these photos" is not offered.

`npm run test:instagram` runs the tests. `npm run instagram:sample -- out.html` makes one page with the screens on made-up data.

Meta's pages, read 26 December 2026: [Unified Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started), [webhooks](https://developers.facebook.com/documentation/instagram-platform/webhooks/setup), [message shapes](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/webhooks), [publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing), [photo and reel limits](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media), [review](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/app-review/apps-for-other-businesses).
