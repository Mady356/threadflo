# Voice entry

A mic beside the scan button in the search bar. A person taps it and the usual form for that tab is in front of them
with one new thing: a listening strip above the form's own buttons. They speak while looking at the form, and after each
pause what was said goes into it. Nothing is saved by speaking.

Design: Figma, page "90 · Proposed · not approved yet", section V7 (V3 to V6 are earlier versions). Not approved yet.

## What is built

| Part | Where | State |
| --- | --- | --- |
| Switch | `THREADFLO_VOICE=on` (server only, `lib/voice/release.ts`) | Off by default |
| Words to fields | `lib/voice/understand.ts`, `POST /api/voice/draft` | Purchase, Job Issue and Sale are all understood |
| Live speech | `lib/voice/listen.ts` (the browser's own speech recognition) | No language picker: the phone's Indian language, else Hindi |
| Mic in the search bar | `SearchInput` and `ProductionSearchScan` take `onSpeak` | Shown only where a screen passes it |
| Listening strip | `components/threadflo/voice/VoiceStrip.tsx` | Shared by the three tabs |
| Purchase | `lib/voice/live-fill.ts`, `VoucherForm` | Fields and item rows fill in the manual Purchase details form |
| Sales and Job Issue | `components/threadflo/voice/VoiceTray.tsx`, `HeardList.tsx`, `lib/voice/heard-list.ts` | Heard items wait as yellow rows; a tap chooses the stock |

## Purchase: the form fills as the person speaks

1. The mic on Purchase home opens the ordinary manual purchase (`?source=manual&draft=…&voice=1`) with the strip listening.
2. About a second after the person stops, everything said so far is sent to `/api/voice/draft`. The model puts the words
   into fields; `checked()` removes any number whose quoted words were not actually said.
3. `fillPurchase` puts the answer into the draft: invoice number, date, supplier and item rows. Because the whole of what
   was said is read each time, a spoken correction ("no, fifteen") changes the row it was about.
4. A field filled by voice is yellow until the person taps it. What a person typed is never replaced by speech, and a row
   a person removed does not come back. The supplier is matched against saved suppliers; a single match is offered, never chosen.
5. A quantity or rate that was not said stays empty, the row is marked as needing a check, and the purchase cannot be
   received until it is entered. From there it is the usual Review purchase page, marked "spoken".
6. The strip stays until the person pauses it. Where the phone has no live speech, the strip takes typed words instead.

## Sales and Job Issue: heard items wait to be tapped

A line there must point to real stock (an item, colour, size or piece; in a Job Issue also a Production Order and a planned
item). So speech never adds anything. Each thing heard waits as a yellow row above the strip. Tapping a row searches the
screen's own stock lookup with what was said, then with fewer words if nothing is found, and lists up to six matches.

- Sales: tapping a match calls the cart's usual `add` with the quantity that was said (one for a single piece, never more
  than is at the location). An item with several colours or sizes opens the usual chooser instead.
- Production: tapping a match opens the usual Add material sheet with that stock and quantity filled in. The person still
  confirms which planned item it is for. It needs one Production Order on the Job Issue first. The karigar that was heard
  is shown but not set.

## Rules it keeps

- Speaking never saves, posts, receives or creates a supplier. Only the existing purchase steps do, after a person checks.
- A quantity or rate that was not said stays empty and blocks "Receive" until a person enters it.
- Every field heard is shown as "to check", never as sure.
- The route writes nothing to the database. The words are sent to the AI provider with `store: false`.

## Before switching it on

- `OPENAI_API_KEY` must have credit. Each pause in speech is one short text request to the model named by `OPENAI_VISION_MODEL`.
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
