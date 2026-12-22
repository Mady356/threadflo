# threadflo PWA pilot

The pilot runs the existing V3 web application in a browser or from a home-screen icon. The branch started at reviewed commit `5f509e81b560ebc9a0b97d23929ddd07420cbdbb` and includes corrected release checkpoint `e4169757`. The dedicated branch holds automatic Vercel deployments. Release approval requires amended schema and application acceptance, plus the device checks below.

## Corrections

- The category-independent manifest uses the existing 192 px and 512 px icons and a dedicated maskable 512 px icon. The application ID, launch URL and scope are `/`. Launch enters the normal session and routing path. The standalone display and Apple web-app metadata use the same identity. The staging and local builds have visible labels and distinct install names.
- Chrome can offer its install prompt on Android and desktop. iPhone and iPad receive Safari instructions, including desktop-class iPad user agents. The persistent link is **More → Settings → Install threadflo**. The original dismissal preference migrates to the threadflo key and still leaves Settings available.
- The existing safe-area viewport stays enabled. The install panel, update status and offline page clear the home indicator and display cutouts. The panel sits above the V3 navigation bar when present.
- Each application build embeds an opaque release ID and exposes it through a network-only endpoint. Visible tabs check after start, focus, reconnect and periodically. A refresh requires explicit input and an online release check, and affects the current tab. The worker follows the browser lifecycle and waits for earlier clients to close.
- Refresh is available from idle entry and Settings screens. Draft/editor and checkout routes hold it back. Invoice and item uploads, Purchase confirmation, Sales checkout and payment commands, and Production receiving also block refresh while requests are active so a transition to Settings cannot interrupt them. Existing recovery and acknowledgement checks determine transaction outcome. Failed release checks leave the screen open. Missing chunks get a recovery notice when the app shell is still running.

## Install

Use the protected HTTPS pilot URL from the release operator. Confirm the **Staging** label before signing in with a synthetic test account. Production distribution uses the production origin and the standard `threadflo` name. Installs, cookies and service-worker caches are tied to the origin. Configure staging on a separate origin with its own backend and host-scoped auth cookies.

| Surface | Steps |
| --- | --- |
| Android Chrome | Open **More → Settings → Install threadflo** and tap **Install app** when available. In the Chrome menu, use **Install app** or **Add to Home screen** and follow the prompts. Open the new icon. |
| iPhone and iPad | Open the URL in Safari. Tap **Share → Add to Home Screen**. Turn on **Open as Web App** if shown, tap **Add**, then open the new icon. If the action is missing, look under **Edit Actions**. |
| Desktop Chrome or Edge | Use **Install app** in Settings if offered, the address-bar install icon, or the browser menu's install option. Launch the installed app from the OS. |

[Apple Safari installation instructions](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/ios) · [Chrome install documentation](https://developer.chrome.com/docs/devtools/progressive-web-apps)

## Offline guardrails

threadflo needs internet to post anything. While offline, staff are not stuck:

- **Every screen** shows *Network unavailable*: nothing is posted until reconnecting, and work saved on the device is kept. On idle screens the banner links to **Offline notes**.
- **Opening the installed app offline** shows the offline page, which now includes **Offline notes**: what was sold or received, item, quantity, amount, customer or supplier and a free note. Notes are saved in this browser's storage on the device only. They are never posted, never move stock and never record a payment. The page makes no network requests.
- **After reconnecting**, signed-in staff see *N offline notes to enter*. **Review** opens **More → Settings → Offline notes**, where each note links to Sales or Purchase. Staff enter it through the normal screen, with its usual stock and duplicate checks, then choose **Mark as entered**. **Discard** asks for confirmation.
- **Shared devices**: each note carries the business last signed in on that device (an id only). Another business signing in on the same device does not see those notes. Notes written before anyone signed in are shown to whoever signs in next, labelled as such.
- Drafts already kept on the device are unchanged: Sales visit and order drafts (local storage), Purchase invoice photos (IndexedDB outbox) and saved invoice drafts (server, with a session reference).

Checks: the unit suite `scripts/pwa-offline-notes-tests.ts` (in the fast job as `pwa-offline-notes`) and the offline-notes scenario in `scripts/pwa-pilot-browser-tests.cjs`. The service worker cache is `threadflo-pwa-static-v3`.

## Pilot gates

- [Acceptance evidence and platform matrix](acceptance.md)
- [Actual-device and release checklist](device-checklist.md)
- [Production device test runbook](production-device-test.md)
