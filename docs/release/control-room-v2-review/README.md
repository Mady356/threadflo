# Control Room V2 review

Each comparison shows the canonical Figma export on the left and the local Chromium capture on the right, at the same viewport size.

| View | Viewport | Figma reference | Side-by-side comparison |
| --- | --- | --- | --- |
| Living Map | 1440 × 940 | [57:108](https://www.figma.com/design/ma4D4N0ZqiLaChtxI3g50W?node-id=57-108) | [Desktop map](desktop-map.png) |
| Production selected | 1440 × 940 | [58:102](https://www.figma.com/design/ma4D4N0ZqiLaChtxI3g50W?node-id=58-102) | [Desktop Production](desktop-production.png) |
| Living Map | 390 × 900 | [59:261](https://www.figma.com/design/ma4D4N0ZqiLaChtxI3g50W?node-id=59-261) | [Mobile map](mobile-map.png) |
| Production selected | 390 × 900 | [59:221](https://www.figma.com/design/ma4D4N0ZqiLaChtxI3g50W?node-id=59-221) | [Mobile Production](mobile-production.png) |

The desktop map opens with ten areas in two columns and the inspector closed. Production shows Current focus, Related work, and Next action. The mobile detail occupies the full content width and returns to the map through All areas. The captures use the registry and a fresh disposable ledger before any test decisions or sessions were created. Production consequently shows an empty Current focus and real linked findings where the Figma frame shows sample content. The extra workflow links are available under More area details.

## History

The browser suite starts a scoped Production session, records explicit founder approval, and verifies synchronization against the local fixture authority. It opens and reloads History, checks descending recorded times, and verifies the exact session URL and decision anchor. A separate fixture response within that journey confirms that a newer change precedes a legacy creation date, a genuinely undated record stays in the undated section, and the decision opens in its original session.

The History row labels the recorded latest change as **Last changed** and the fallback as **Created**. Approvals and their evidence remain in session activity.

## Local review

With a disposable loopback Auth fixture, a dedicated private state directory, and `THREADFLO_BRAIN_MODE=fixture`, run the founder workspace from the checkout.

```sh
npm run founder:workspace -- --check
npm run founder:workspace
```

The reviewed instance used [fixture sign-in](http://127.0.0.1:3771/__fixture/operator) and [Living Map](http://127.0.0.1:3770/internal/control-room/map). The three browser suites use that same loopback origin and fixture login via `THREADFLO_ENGINEERING_ORIGIN` and `THREADFLO_ENGINEERING_BROWSER_LOGIN`. The scoped suite also needs the same disposable `THREADFLO_ENGINEERING_STATE_DIR` as the app.

```sh
node scripts/control-room-v2-browser-tests.mjs
node scripts/connected-engineering-browser-tests.mjs
node scripts/scoped-session-browser-tests.mjs
```

Capture the four map views before populating the ledger. The connected suite expects a locally cached synthetic decision snapshot. The scoped suite writes only to the disposable ledger and fixture authority.
