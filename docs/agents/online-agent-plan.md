# An agent on the shop's own Shopify store: the plan

25 December 2026, for Maadhavan and Advik. **Merged on 26 December, off for everyone, never used by a real shopper.** How it works inside: [online-agent.md](online-agent.md).

**How the request was read.** "Online agents that connect to the Shopify screen of the store" is an AI assistant that shoppers use on the merchant's own Shopify store. "Microtransactions" is a small automatic fee each time it helps.

## In short

- **Shopify already gives every store a free AI chat** ([Inbox](https://apps.shopify.com/inbox), since June 2026). It answers from the catalogue and the shop's policies and can add to the cart. **Microsoft gives one away too** ([Brand Agents](https://clarity.microsoft.com/blog/what-is-a-brand-agent-guide-for-ecommerce/), free while in beta, [nearly 20,000 stores](https://clarity.microsoft.com/blog/brand-agents-black-friday/) in November 2026), and it steps in by itself when a shopper hesitates. A chat that only does that cannot earn.
- **Ours has to know what only Threadflo knows:** which size is really in the shop and when it leaves, the shop's own size chart, and what shoppers asked for that the shop did not have.
- **The fee should follow the sale:** a small share of a piece that a shopper put in the bag from the chat and *kept*. No sale or a return means no fee. Nothing is charged yet. The owner sees what it would have cost.

## What it does

| For the shopper | For the owner |
| --- | --- |
| Finds a piece from "shaadi ke liye lal lehenga, 10,000 tak" | One row under Shopify in Connections, no new menu |
| Says what is in the shop now, what is made after ordering, and when each leaves | Turns it on and off. It also has to be switched on once in Shopify's theme editor |
| Works out the size from bust, waist and hip on the shop's chart | Reads the latest 60 chats, for 30 days |
| Answers from the shop's own delivery, exchange and cash on delivery rules | Sees what was asked for and not found, for Purchase and Production |
| Shows the piece with its sizes. The shopper presses Add to bag herself | Sees each piece sold from the chat, kept or returned, and the fee |
| Passes her to the shop's WhatsApp when it is not sure | Sets the most the fee may reach in a month |

It speaks English, Hinglish and Hindi. It never gives a discount, holds a piece, takes payment, looks up an order, messages anyone first, or changes the store. No tool for any of that exists.

## How it earns

**Proposed, Advik decides (DEC-009): 2% of each kept piece, at most ₹100 a piece, at most ₹2,000 a month unless the owner changes it.** "Kept" means sent three weeks ago, paid, and not returned.

What 1,000 chats in a month would bring. Assumed: 3 kept pieces in every 100 chats, at ₹2,500 a piece. **Both are guesses until a pilot.**

| Fee | From the shop | AI cost, small model | Left |
| --- | --- | --- | --- |
| 2% | ₹1,500 | ₹70 to ₹200 | about ₹1,300 |
| 3% | ₹2,250 | ₹70 to ₹200 | about ₹2,050 |
| 5%, with the ₹100 limit raised | ₹3,750 | ₹70 to ₹200 | about ₹3,550 |

- One chat of six questions costs about ₹0.08 in AI by our own estimate, more in real use. One ₹50 fee pays for hundreds of chats.
- Others charge far more. Manifest AI asks $0.05 (about ₹4.65) for each AI reply from $500 a month, Verifast $99 to $299 a month. Their buyers are bigger shops. There is room above 2%.
- 2% of a small shop is small money. The bigger gain may be that the agent works well only for shops that keep their stock in Threadflo.

**How the money would be collected.** Shopify can add small usage fees to a shop's own Shopify bill, in rupees for an Indian store. Only bills above ₹15,000 need an extra step at the bank. This works only for a **public** Shopify app. Our present app is a private one for a single store, and private apps cannot use Shopify's billing. So a pilot shop is not charged, or is invoiced by hand. Shopify takes nothing on the first $1 million an app earns in total, then 15%, plus 2.9% processing.

## What is on this branch

- The chat for Shopify pages: one 8 KB script, no cookies, no tracking, nothing sent until the shopper writes.
- The agent: four things it can look up, and two checks on every reply before it goes out.
- An independent review found 18 problems, among them a fee on a returned piece and a button hidden on Shopify's own theme. All were fixed except one: a determined person can use up a shop's day of AI.
- The owner's screens, the monthly statement, the limits and the off switches.
- A made-up shop to try it all: `npm run online-agent:sample -- out.html`.

Never tried: a real Shopify store, the real AI, a real order. The tests use a made-up shop and fixed rules in place of the AI.

## Before a real shopper sees it

1. **Both founders agree** to the decisions below.
2. **Measure the real AI**: one command, about ₹5, no store needed (`npm run online-agent:score`). Then ask the example shop inside the app about 200 real questions in three languages, read by a person. A free Shopify test store does not work: it always has a password page, and the agent cannot read past it.
3. **Merge the Shopify orders and stock reader (draft #189)** and match the shop's products, with one Threadflo item for each choice Shopify sells (colour, size). Without it the agent works, but cannot say what is in the shop or when it leaves.
   **Before the shop can install our Shopify app**, Shopify wants a list of the internet addresses we call from. Steps: [shopify/README.md](../../shopify/README.md).
4. **Run one database migration**, set `THREADFLO_ONLINE_AGENT` to one shop's id, add an OpenAI key of its own and a timer secret, release the merchant app, and publish the theme block from the Shopify app.
5. **One pilot shop, free, for a month.** 52degree already has a Shopify store. Count: chats, pieces put in the bag, pieces kept, and wrong answers.
   **52degree cannot test the size help.** Its public store sells 48 caps, none with sizes (read on 26 December). That part, and whether size returns fall, needs a second shop that sells sizes.
6. **Then the public Shopify app**, its review, and billing.

## Decided by Maadhavan, 26 December 2026

1. **A bot may talk to customers, if it is accurate.** So the real AI is measured before any shopper meets it.
2. **About 2%.** The exact price is set after the pilot.
3. **It says when a piece leaves only after the owner allows it.** That is a switch in Settings, off to begin with.
4. **Threadflo pays for the AI in the pilot.** The cost follows use, about ₹0.08 a chat. ₹93 a day for one shop is only the most it may reach.
5. **It lives under the Shopify connection, off until the owner turns it on.** Until then the owner sees a small example of how it works.

Still open: Advik's view on 1 to 3, and when to start the public Shopify app (suggested: after the pilot).

Still kept: nothing changes a merchant's store without the merchant (INT-EXP-002), one Shopify size matches one Threadflo item (INT-CORE-002), and an online order never changes stock by itself (INT-CORE-001).

## Also worth doing, and cheaper

Feed Shopify's **free** agent instead of competing with it: write the size chart, "in the shop now" and "made to order, 18 days" into the shop's product details, so any assistant can read them, including ChatGPT and Google. It earns nothing directly and needs permission to write to the store, which Threadflo does not ask for today. It could be the free plan, with this agent as the paid one.

## Sources

Shopify: [store catalogue for assistants](https://shopify.dev/docs/agents/catalog/storefront-catalog) · [asking a store's policies](https://shopify.dev/docs/agents/ask) · [theme blocks](https://shopify.dev/docs/apps/build/online-store/theme-app-extensions/configuration) · [usage fees](https://shopify.dev/docs/apps/launch/billing/shopify-app-pricing/subscription-billing/setup-usage-charges) · [billing needs a public app](https://community.shopify.com/t/apps-without-a-public-distribution-cannot-use-the-billing-api-error-on-appsubscriptioncreate/155896/1) (forum) · [Shopify's share](https://shopify.dev/docs/apps/launch/distribution/revenue-share) · [bills in India](https://help.shopify.com/en/manual/your-account/manage-billing/paying-your-bills/making-payments/account-billing-india/india-billing-faq) · [app store rules](https://shopify.dev/docs/apps/launch/shopify-app-store/app-store-requirements)

Prices: [the small AI model](https://developers.openai.com/api/docs/models/gpt-6-luna) · [rupee at ₹93.00 a dollar, 24 December](https://www.etvbharat.com/en/business/rupee-vs-us-dollar-exchange-rate-on-december-24-2026-enn26122401004) · [Manifest and others](https://blog.getmanifest.ai/best-ai-shopping-assistants-shopify-india/) (Manifest's own blog) · [Verifast](https://www.eesel.ai/blog/verifast-ai-review) (a competitor's blog)

Privacy: [India's data protection rules](https://chambers.com/articles/s-r-data-india-s-digital-personal-data-protection-regime-takes-effect). Most duties start in May 2027. A lawyer should read the shopper's notice before a public launch.
