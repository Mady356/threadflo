# Read-only hosted migration history comparison (2026-11-25)

Source: Supabase MCP `list_migrations` (read-only). Bound project: **ddteqtrpqmsmfklgbrov (disposable test project)**.
The production/merchant target was NOT queried; its history is NOT VERIFIED by this integration.

Disposable project history vs integrated branch (173 files):

| Category | Versions |
|---|---|
| Applied on disposable, also in branch | 001–104; Purchase 20261120194245…20261120233720 (7); Sales/Production 20261122052428…20261123203427 (10) |
| Applied on disposable, NOT in branch | 105–118 (Vision PR #19/#22–#32 chain); `20261123235900_security_client_role_baseline` (no branch in this integration defines it) |
| In branch, NOT applied on disposable | 3 Purchase (20261124072348, 20261124073226, 20261125001156), 45 Sales/Production (20261123215819 → 20261125061724), 4 More (20261124023934 → 20261124033122) |
| PR #37 security migration | not applied on disposable |

Consequences:
- An `db push` of this branch to the disposable project would be out-of-order relative to 20261123235900 for every later-dated file and requires an explicit reviewed procedure (do not use `--include-all` blindly).
- 105–118 and 20261123235900 exist only on the hosted project; their compatibility with the 52 unapplied files is NOT VERIFIED on a restored copy.
- No restored-data rehearsal was possible (no backup/restore authorisation in this task).
