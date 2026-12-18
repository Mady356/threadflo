# From a conversation to the Living Map

Capture is opt-in for a specific session. The local stdio server works through the loopback development API. It cannot listen to unrelated chats. A read-only hosted connector can show context but cannot save these updates.

## Set up one discussion

In the founder UI, create an active session, set an objective, select the components and explicitly mark the writable ones. Add the scoped client as a participant. On the local server, bind its expiring `THREADFLO_SCOPED_CLIENTS` grant to that exact session. Its `read` list must cover the selected items. Keep `write` as narrow as possible. Use the token's SHA-256 digest on the server and keep the token in the local transport.

For the discussion transport, configure the following alongside its existing `THREADFLO_ENGINEERING_ORIGIN` and `THREADFLO_SCOPED_CLIENT_TOKEN`. Replace the session placeholder and launch `node scripts/scoped-session-mcp.mjs`.

```text
THREADFLO_DISCUSSION_SESSION=<session-uuid-v4>
THREADFLO_DISCUSSION_MODE=read
```

With the session set, `read` is the default. Change the mode to `capture` and restart the transport only for an authorized discussion. Leaving both variables unset preserves the general-purpose MCP server. The single-session profile checks current access on discovery and on every call. Read `discussion.tools` for the available actions, `write` for the permitted targets and `discussion.goalItems` for those with registered goals. For example, a proposed Purchase Orders workflow can receive a question while awaiting a registered goal.

## Prompt for a scoped conversation

```text
For this conversation only, use the scoped Living Map connection to read session
<session-id>. Check that its objective matches <objective>. Show the available
discussion tools and writable components. Capture only new observations, ideas
and questions about <component-id> as short, typed notes. Reuse existing notes.
Show the exact wording and wait for me to request founder review. Use
capture_for_review for a new confirmed decision and link the relevant notes.
For an existing proposal, submit that ID instead of creating a duplicate.
Ask before proposing changes to a goal or rating.
Never approve, publish or execute. Verify saved IDs with read_session.
If only read-only HQ is available, scope is missing, or my target is outside
the write list, leave a suggested note in this chat and make no changes.
```

## Send a decision to Overview

When the user has explicitly requested founder review of the exact wording, call
`capture_for_review` for one new decision. The session must be active and the
selected component must be writable. The tool appears only in the single-session
capture profile. Check existing decisions first.

Pass `session`, the current session `version`, a fresh UUID v4 `key` and an
`input` object containing `confirmed: true`, `component`, `text` and `rationale`.
Optional `notes` are IDs from this session and component. Optional `criteria`,
`evidence` and `discussion` use the same lists as `propose_decision`.

The key doubles as the decision ID. The tool uses the existing proposal and submission
commands. The server checks access and versions for each write. An interruption can
leave a saved proposal. Retry with **identical arguments**, including the original
version and key, even if the transport restarted. After a conflict, use `read_session`
to look up that ID and review changes before submitting any existing proposal.
Never retry an uncertain result with a new key.

Check the returned ID, wording and status against `read_session`. The founder can open
**Overview → Waiting for approval** and select **Review** on an `awaiting_approval`
decision. Only a founder can approve. Publication and engineering access remain separate.

## Other ways to capture a discussion

1. Use `read_session` with the selected session ID. Check its objective, current version, active status and exact `write` list. Select a child only if that child is explicitly writable. A parent grant never implies access to its children.
2. Compare existing notes and decisions before saving. Use `add_note` for one concise point at a time. Its input takes a new UUID v4 `id`, a `component`, plain `text` and optional `kind` of `observation`, `idea` or `question`. The label travels with the text in history and handoffs. Omit sensitive information and transcripts.
3. Use the latest returned session version for each new command and a new UUID v4 `key`. If delivery is uncertain, retry the identical command and key. For a conflict, reread the session and locate the saved item before deciding whether to retry. An identical open typed note from the same author in this component and session returns `note_conflict` under a fresh key.
4. Use `propose_decision` with `draft: true` for tentative wording. Supply `notes` as IDs in this session and scope. The decision pins the versions it cites. Use HTTPS links for optional `evidence` and `discussion`.
5. For a goal change or rating, copy the current goal and any revision from the component in `read_session`. Use `propose_goal_change` or `propose_assessment` separately. Ratings require evidence and a next milestone below 5. A score of 5 uses a null milestone.
6. Submit a chosen proposal only when requested, using `submit_for_founder_approval` with its ID and decision version. Verify its status with `read_session`. Human approval, synchronization and engineering authorization remain separate.

## Verify locally

Run `node --import tsx --test scripts/atlas-capture-tests.ts scripts/atlas-inbox-tests.ts` from the repository root. The loopback adapter and disposable SQLite ledger exercise discovery, both discussion profiles, founder inbox delivery, lost responses, stale session versions, revoked access and paused sessions. The tests do not contact a hosted connector or start a tunnel.
