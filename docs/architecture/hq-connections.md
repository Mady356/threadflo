# HQ Connections

One page for everything HQ is connected to: `/internal/control-room/map?area=connect`, from **Connections** in HQ's header. Founders only, like the rest of HQ. Design: Figma page 13, frame 108 (`195:962`).

Each row says what the connection may do, its status, and links to the page where it is changed. The page itself changes nothing except **Connected chats** (connect, revoke) and **Notifications** (this device).

| Row | Status comes from |
| --- | --- |
| WhatsApp | The accounts that list this founder: what the Mac last reported. No numbers, names or text are sent to the page. |
| Slack, AI for notes, Keys & settings | Whether HQ's settings are there and well formed. Never a value. |
| Macs | Macs enrolled in HQ and seen in the last minutes. |
| HQ database | It answered this page. |
| GitHub | Whether HQ has its read-only GitHub key. |
| Gmail | What each mailbox's script last told HQ ([hq-mail.md](hq-mail.md)). |
| Wispr Flow | Nothing: it connects to Claude or ChatGPT, not to HQ, so the row says "Through a chat". Its guide has both ways (ChatGPT asked for by Maadhavan, 2 January 2027). |
| Claude in the cloud | Whether the three settings of cloud jobs are there ([hq-cloud.md](hq-cloud.md)). Nothing was tried. |
| Claude, ChatGPT & Gemini | The **Connected chats** card on the same page. |

**Connected** means HQ heard from it. **Set up** means the settings are there; HQ did not try it. When HQ cannot tell, the row says "Couldn't check".

## Guides

Every row has **How to connect**: who does it, each step, how to tell it worked, and how to stop. The text is in `lib/living-map/hq-connection-guides.ts`. A test checks that every row has one, and that the settings, SQL files, Mac menu words and commands it names exist. When a service's setup changes, change its guide in the same pull request.

Rows are built in `lib/living-map/hq-connections.ts` from the founder API (`GET /api/internal/hq-worker/founder`, field `connections`). When a new connection ships, add its row there and its guide.
