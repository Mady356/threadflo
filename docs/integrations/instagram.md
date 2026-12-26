# Instagram for a shop

**More → Connections → Instagram.** Two parts, each with its own switch. Both are off by default and need one database change: `20261226100000_instagram.sql` (five new tables and one private file store; nothing existing is touched).

| Part | Switch | Needs Meta |
| --- | --- | --- |
| **Off version:** the owner's style, words, posts and reels that the shop shares from the phone | `THREADFLO_INSTAGRAM_MAKE` (business ids, or `all`) | No |
| **Connected:** buyers waiting for an answer, and posting in one press | `THREADFLO_INSTAGRAM` (business ids) | Yes, App Review |

Decided by Maadhavan, 26 December 2026: shops get the off version first; AI may write the words; it says only what the item or the owner said; owners and admins give the directions. The screens are approved: Figma page 90, "Instagram · proposed" (`3196:3322`).

**Neither part has met the real thing.** No real AI has written words here, no phone has shared a post from here, and nothing has spoken to the real Instagram. The tests use stand-ins.

## The off version
- **Your style:** the owner says in any language how the account should feel. Threadflo shows one example and what it understood. "Yes, this is us" keeps it; until then nothing is saved. Up to three photos they like may be added: the AI sees them once and they are not kept.
- **It changes real things:** the background behind a photo, the pace of a reel, whether a price is offered, and the words.
- **Words:** three suggestions, "Three more", a wish for this post, or the person's own.
- **"Do this every time?"** is asked after a person changes suggested words in a way that could hold for every post (`changeOf`). It is never assumed. Changes with numbers in them are not asked about. Kept rules are applied by code, not left to the AI.
- **Only for some days:** a direction with a last day. It ends by itself.
- **Sharing:** the finished files are handed to the phone's own share list, and the words are copied. Threadflo cannot see whether the post went up, and says so. "Save to phone" is the other way.
- What was made is deleted when the person is done, or a day later.

### Rules that are easy to break
- **Nothing is said that nobody told us** (`lib/instagram/claims.ts`). Every suggestion comes with a plain English meaning, and both are checked against the item's record and the owner's words: prices, numbers, offers, dates, cloth, kinds of work, pure, handloom, new, best. What fails is thrown out; the AI is asked once more, and then not again. These are fixed rules and will miss things. A person always reads the words before sharing.
- **What is true of the shop is not true of the item.** "We sell pure silk" in the style does not let a cotton kurta be called silk.
- **Only confirmed details count.** A guess Threadflo made from a photo is not given to the AI until a person accepted it.
- **The AI never sees a buyer's message.** It gets the item's photo and details and the owner's directions, on the account that already reads bills (`OPENAI_API_KEY`, `store: false`). At most 60 questions a day for one shop.

### First real test
1. `OPENAI_API_KEY=… npm run instagram:words` asks the real AI about made-up items in four languages and prints what was thrown out. Read every line.
2. On an iPhone and an Android phone, in the installed app: share one photo, three photos and a reel to Instagram. Check that Instagram offers Post, Story and Reel, that the words are on the clipboard, and that "Save to phone" lands in Photos.
3. Time a reel of ten photos on Vercel.

## Connected: what it does
- **To answer:** who wrote and has no answer yet, with how much of the 24 hours is left. An answer typed in the Instagram app counts.
- **New post:** as above, and Threadflo puts it up. Photos from the shop's items (name and price can be written on them) or from the phone, or a video. It goes up as a post, a story or a reel. From two photos on, Threadflo can make a short reel: each photo moves slowly and fades into the next. No music.
- **Manage:** read earlier chats once, stop reading, disconnect. The style stays.

### Rules that are easy to break
- **Only a person posts.** Nothing goes up without someone pressing Post, and never more than half an hour after that.
- **A post is published once.** If Instagram gives no clear answer the post becomes "Check Instagram". It is never sent again by itself. "Ask Instagram again" settles it.
- **People answer in Instagram.** Answering from Threadflo is built but has its own switch, `THREADFLO_INSTAGRAM_REPLY`, off by default. INT-AGT-006 says staff send replies themselves and customer bots are deferred. No bot is part of this, and no AI reads or writes a message.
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
| `lib/instagram/style.ts` | The owner's style: its shape, what a change means, the rules applied by code |
| `lib/instagram/words.ts`, `claims.ts` | What the AI is asked, and what it may not say |
| `lib/server/instagram.ts` | Connecting, keeping messages, making and posting |
| `lib/server/instagram-style.ts` | Keeping the style, reading item facts, the daily limit |
| `components/threadflo/connections/Instagram*.tsx`, `instagram-parts.tsx` | The screens |

The reel needs a video program. `ffmpeg-static` is an optional package (about 80 MB) packed with the Instagram routes only. If it could not be installed, "Reel from these photos" is not offered.

`npm run test:instagram` runs the tests. `npm run instagram:sample -- out.html` makes one page with the screens on made-up data (`#connect` and `#connected` open the other states).

Meta's pages, read 26 December 2026: [Unified Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started), [webhooks](https://developers.facebook.com/documentation/instagram-platform/webhooks/setup), [message shapes](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/webhooks), [publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing), [photo and reel limits](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media), [review](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/app-review/apps-for-other-businesses).
