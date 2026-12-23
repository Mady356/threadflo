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
| Gmail, Wispr Flow | "Not built yet". See [the HQ Sales plan](https://github.com/Mady356/threadflo/pull/180). |

**Connected** means HQ heard from it. **Set up** means the settings are there; HQ did not try it. When HQ cannot tell, the row says "Couldn't check".

Rows are built in `lib/living-map/hq-connections.ts` from the founder API (`GET /api/internal/hq-worker/founder`, field `connections`). No migration and no new route. When a new connection ships, change its row there.
