//! Agent engine: pure logic with no third-party crates, so it can be unit-tested
//! with plain `rustc --test` and reasoned about without a runtime.
//!
//! - `label`    : Threadflo label template -> printer commands (ZPL / TSPL / ESC/POS)
//! - `journal`  : durable, crash-safe local queue (encryption plugged in by the caller)
//! - `netguard` : which hosts the agent may contact for ERP work
//! - `backoff`  : reconnect / retry timing

pub mod backoff;
pub mod journal;
pub mod label;
pub mod netguard;
pub mod document;
