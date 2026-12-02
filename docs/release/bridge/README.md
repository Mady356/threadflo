# Bridge pilot readiness

Checkpoint: `codex/threadflo-pilot-rc` at `5f509e81b560ebc9a0b97d23929ddd07420cbdbb`, plus the runtime changes on `feature/bridge-pilot-readiness`. Desktop and Rust engine versions stay **0.5.1**.

This is not a final readiness claim. The release agent still owns the shared migration correction. No production migration was applied, no merchant accounting company was written, and no Windows installer was produced in this pass.

| Topic | Where |
| --- | --- |
| Why `get_payments` failed with `tally_not_running` | [tally-payment-failures.md](tally-payment-failures.md) |
| Migration `20261127200000` and accounting outbox `017` | [migration-compatibility.md](migration-compatibility.md) |
| Runtime changes and what was actually run | [runtime-and-regressions.md](runtime-and-regressions.md) |
| Install, pairing, signing, and tests still outstanding | [acceptance-and-distribution.md](acceptance-and-distribution.md) |
