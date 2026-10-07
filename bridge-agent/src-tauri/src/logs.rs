//! Logging: a rolling local log file (7 days) for diagnostics, plus warnings
//! and errors buffered for upload to Threadflo's connector log. Secrets are
//! never logged.

use serde_json::{json, Value};
use std::collections::VecDeque;
use std::path::Path;
use std::sync::{Mutex, OnceLock};
use tracing::field::{Field, Visit};
use tracing::{Event, Level, Subscriber};
use tracing_subscriber::layer::{Context, SubscriberExt};
use tracing_subscriber::util::SubscriberInitExt;
use tracing_subscriber::{fmt, EnvFilter, Layer};

static UPLOAD: OnceLock<Mutex<VecDeque<Value>>> = OnceLock::new();

fn buffer() -> &'static Mutex<VecDeque<Value>> {
    UPLOAD.get_or_init(|| Mutex::new(VecDeque::with_capacity(100)))
}

struct Message(String);
impl Visit for Message {
    fn record_debug(&mut self, field: &Field, value: &dyn std::fmt::Debug) {
        if field.name() == "message" {
            self.0 = format!("{value:?}");
        }
    }
    fn record_str(&mut self, field: &Field, value: &str) {
        if field.name() == "message" {
            self.0 = value.to_string();
        }
    }
}

struct UploadLayer;
impl<S: Subscriber> Layer<S> for UploadLayer {
    fn on_event(&self, event: &Event<'_>, _ctx: Context<'_, S>) {
        let level = *event.metadata().level();
        if level > Level::WARN {
            return; // only WARN and ERROR leave the computer
        }
        let mut msg = Message(String::new());
        event.record(&mut msg);
        let mut buf = buffer().lock().unwrap_or_else(|p| p.into_inner());
        if buf.len() >= 100 {
            buf.pop_front();
        }
        buf.push_back(json!({
            "level": if level == Level::ERROR { "error" } else { "warn" },
            "event": event.metadata().target(),
            "message": msg.0.chars().take(500).collect::<String>(),
        }));
    }
}

pub fn drain_for_upload() -> Vec<Value> {
    buffer().lock().unwrap_or_else(|p| p.into_inner()).drain(..).collect()
}

/// Returns a guard that must live as long as the app (flushes the file writer).
pub fn init(dir: &Path) -> Option<tracing_appender::non_blocking::WorkerGuard> {
    let appender = tracing_appender::rolling::Builder::new()
        .rotation(tracing_appender::rolling::Rotation::DAILY)
        .filename_prefix("bridge")
        .filename_suffix("log")
        .max_log_files(7)
        .build(dir.join("logs"))
        .ok()?;
    let (writer, guard) = tracing_appender::non_blocking(appender);
    let _ = tracing_subscriber::registry()
        .with(EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")))
        .with(fmt::layer().with_writer(writer).with_ansi(false))
        .with(UploadLayer)
        .try_init();
    Some(guard)
}
