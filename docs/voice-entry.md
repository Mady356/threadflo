# Voice entry

A mic beside the scan button in the search bar. A person taps it, speaks, sees the words appear, and taps **Create draft**.
The app opens that tab's ordinary draft, filled from what was said, for the person to check. Nothing is saved by speaking.

Design: Figma, page "90 · Proposed · not approved yet", sections V3 and V4. The design is a proposal, not approved yet.

## What is built

| Part | Where | State |
| --- | --- | --- |
| Switch | `THREADFLO_VOICE=on` (server only, `lib/voice/release.ts`) | Off by default |
| Words to fields | `lib/voice/understand.ts`, `POST /api/voice/draft` | Purchase, Job Issue and Sale are all understood |
| Live speech | `lib/voice/listen.ts` (the browser's own speech recognition) | Hindi and English |
| Mic in the search bar | `SearchInput` and `ProductionSearchScan` take `onSpeak` | Shown only where a screen passes it |
| Speaking screen | `components/threadflo/voice/VoiceEntry.tsx` | Built |
| Purchase | Purchase home, then Purchase Entry | Wired end to end |
| Production, Sales | | Not wired yet. The route already answers for them |

## How a spoken purchase becomes a draft

1. Purchase home opens the speaking screen with a new draft id.
2. The browser writes the words as they are spoken. The person can pause and correct them by typing.
3. **Create draft** sends the words to `/api/voice/draft`. The model puts them into fields; `checked()` then removes any
   number whose quoted words were not actually said.
4. The answer is shaped like a scanned bill (`purchaseReading`) and handed to Purchase Entry once, through session storage.
5. Purchase Entry applies it with the same code as a scanned bill (`applyCapturedInvoice`), so the supplier and the items
   are matched against the shop's records the same way, and anything missing is flagged before the purchase can be received.
6. The draft is marked "spoken" and keeps the words under "What you said".

**Search instead** puts the words in the search bar and makes no draft.

## Rules it keeps

- Speaking never saves, posts, receives or creates a supplier. Only the existing purchase steps do, after a person checks.
- A quantity or rate that was not said stays empty and blocks "Receive" until a person enters it.
- Every field heard is shown as "to check", never as sure.
- The route writes nothing to the database. The words are sent to the AI provider with `store: false`.

## Before switching it on

- `OPENAI_API_KEY` must have credit. Each draft is one short text request to the model named by `OPENAI_VISION_MODEL`.
- Live speech depends on the phone's browser. Chrome on Android supports it. Where it is missing (for example an installed
  app on some iPhones) the screen says so and the person types or uses the keyboard's mic. A speech service of our own
  (for better Hindi, Gujarati, Marathi and so on) would replace `listen()` only.
- Try it with real shop speech first. It has been tested with made-up sentences and a faked recogniser, not with a shop.

## Tests

```
node --import tsx --test scripts/voice/voice-tests.ts
THREADFLO_VOICE=on npx next dev -p 3031
THREADFLO_LOCAL_E2E=1 PLAYWRIGHT_SKIP_WEBSERVER=1 PLAYWRIGHT_BASE_URL=http://127.0.0.1:3031 npx playwright test e2e/voice-entry.spec.ts --project=chromium
```
