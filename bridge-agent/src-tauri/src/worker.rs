//! The agent's background work. Runs whether or not any window is open.
//!
//!  heartbeat  every ~30s: health, printer list/status, receives config
//!  poll       long-poll for print and sync jobs (atomic claims on the server)
//!  printers   one sequential worker per printer; progress reported per batch
//!  sync       ERP / file instructions; held while offline, released on reconnect
//!  outbox     results that couldn't be sent yet, flushed when back online
//!
//! Every claimed job is written to the encrypted local queue before any work
//! starts. Submission intent is persisted before each batch; a crash with an
//! unresolved intent stops for review instead of guessing whether it printed.

use serde::Serialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};
use tauri::async_runtime::{spawn, spawn_blocking};
use tokio::sync::{mpsc, Notify};

use crate::cloud::{Cloud, CloudError};
use crate::config::LocalConfig;
use crate::engine::{backoff, label};
use crate::erp;
use crate::logs;
use crate::model::{self, DiscoveredPrinter, Heartbeat, PrintJob, QueuedJob, Report, SyncJob};
use crate::printers::{self, DataType};
use crate::secrets;
use crate::store::Queue;

const LABELS_PER_BATCH: u32 = 25;
const CAPABILITIES: &[&str] = &["printing", "barcode_printing", "erp_local_http", "folders"];

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub version: String,
    pub device_id: Option<String>,
    pub os_version: String,
    pub paired: bool,
    pub online: bool,
    pub revoked: bool,
    pub server: String,
    pub device_name: Option<String>,
    pub business_name: Option<String>,
    pub last_contact: Option<u64>,
    pub last_error: Option<String>,
    pub printers: Vec<DiscoveredPrinter>,
    pub pending_jobs: usize,
    pub pending_reports: usize,
    pub printing: Option<String>,
    pub folders_to_approve: Vec<String>,
    pub autostart: Option<bool>,
    pub tally_reachable: Option<bool>,
    pub tally_status_code: Option<String>,
    pub tally_company: Option<String>,
    pub tally_company_guid: Option<String>,
}

pub struct Hooks {
    pub status: Box<dyn Fn(&Status) + Send + Sync>,
    /// Some(x): make launch-at-login match x. Returns the current state.
    pub autostart: Box<dyn Fn(Option<bool>) -> Option<bool> + Send + Sync>,
    pub notify: Box<dyn Fn(&str, &str) + Send + Sync>,
}

pub struct Agent {
    // Advisory OS lock releases automatically after a crash. Both desktop shells
    // must never mutate the same encrypted journal concurrently.
    _process_lock: std::fs::File,
    pub dir: PathBuf,
    pub config: RwLock<LocalConfig>,
    pub cloud: Cloud,
    pub queue: Queue,
    status: Mutex<Status>,
    hooks: Hooks,
    started: Instant,
    online: AtomicBool,
    discover_now: AtomicBool,
    /// Set when ERP work was held back because Threadflo was unreachable.
    held_offline: AtomicBool,
    offline_streak: AtomicU32,
    wake: Notify,
    in_flight: Mutex<HashSet<String>>,
    printer_lanes: Mutex<HashMap<String, mpsc::UnboundedSender<String>>>,
    sync_tx: mpsc::UnboundedSender<String>,
    sync_rx: Mutex<Option<mpsc::UnboundedReceiver<String>>>,
    discovered: Mutex<Vec<DiscoveredPrinter>>,
}

fn now_secs() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

impl Agent {
    pub fn new(dir: PathBuf, hooks: Hooks) -> anyhow::Result<Arc<Self>> {
        std::fs::create_dir_all(&dir)?;
        let process_lock = std::fs::OpenOptions::new().create(true).truncate(false).read(true).write(true).open(dir.join("engine.lock"))?;
        process_lock.try_lock().map_err(|_| anyhow::anyhow!("Bridge engine is already running for this profile"))?;
        let config = LocalConfig::load(&dir);
        let state = LocalConfig::state_dir(&dir, &config.server_url);
        std::fs::create_dir_all(&state)?;
        let scope = LocalConfig::secret_scope(&config.server_url);
        let key = secrets::queue_key(scope.as_deref())?;
        let limit = config.cloud.as_ref().map(|c| c.local_queue_limit).filter(|l| *l > 0).unwrap_or(500);
        let queue = Queue::open(&state, &key, limit)?;
        let (sync_tx, sync_rx) = mpsc::unbounded_channel();
        let cloud = Cloud::new(&config.server_url);
        let status = Status {
            version: env!("CARGO_PKG_VERSION").into(),
            server: config.server_url.clone(),
            os_version: format!("{} {}", os_info::get().os_type(), os_info::get().version()),
            ..Default::default()
        };
        Ok(Arc::new(Agent {
            _process_lock: process_lock,
            dir,
            config: RwLock::new(config),
            cloud,
            queue,
            status: Mutex::new(status),
            hooks,
            started: Instant::now(),
            online: AtomicBool::new(false),
            discover_now: AtomicBool::new(true),
            held_offline: AtomicBool::new(false),
            offline_streak: AtomicU32::new(0),
            wake: Notify::new(),
            in_flight: Mutex::new(HashSet::new()),
            printer_lanes: Mutex::new(HashMap::new()),
            sync_tx,
            sync_rx: Mutex::new(Some(sync_rx)),
            discovered: Mutex::new(Vec::new()),
        }))
    }

    fn cfg(&self) -> LocalConfig {
        self.config.read().unwrap_or_else(|p| p.into_inner()).clone()
    }

    fn save_cfg(&self, f: impl FnOnce(&mut LocalConfig)) {
        let mut cfg = self.config.write().unwrap_or_else(|p| p.into_inner());
        f(&mut cfg);
        if let Err(e) = cfg.save(&self.dir) {
            tracing::error!("saving settings failed: {e}");
        }
    }

    pub fn status(&self) -> Status {
        let cfg = self.cfg();
        let (jobs, reports) = self.queue.counts();
        let mut s = self.status.lock().unwrap_or_else(|p| p.into_inner()).clone();
        s.paired = cfg.device_id.is_some();
        s.device_id = cfg.device_id.clone();
        s.os_version = format!("{} {}", os_info::get().os_type(), os_info::get().version());
        s.device_name = cfg.cloud.as_ref().map(|c| c.device_name.clone()).filter(|n| !n.is_empty()).or(cfg.device_name.clone());
        s.business_name = cfg.business_name.clone();
        s.pending_jobs = jobs;
        s.pending_reports = reports;
        s.folders_to_approve = cfg.folders_needing_approval();
        s.printers = self.discovered.lock().unwrap_or_else(|p| p.into_inner()).clone();
        s.online = self.online.load(Ordering::Relaxed);
        s
    }

    fn update(&self, f: impl FnOnce(&mut Status)) {
        {
            let mut s = self.status.lock().unwrap_or_else(|p| p.into_inner());
            f(&mut s);
        }
        (self.hooks.status)(&self.status());
    }

    fn set_online(&self, online: bool, error: Option<String>) {
        let was = self.online.swap(online, Ordering::Relaxed);
        if online {
            self.offline_streak.store(0, Ordering::Relaxed);
        } else {
            self.offline_streak.fetch_add(1, Ordering::Relaxed);
        }
        self.update(|s| {
            if online {
                s.last_contact = Some(now_secs());
                s.last_error = None;
            } else {
                s.last_error = error;
            }
        });
        if online && !was {
            tracing::info!("connected to Threadflo");
            self.wake.notify_waiters();
        }
    }

    fn offline_delay(&self) -> Duration {
        backoff::delay(self.offline_streak.load(Ordering::Relaxed), Duration::from_secs(60), now_secs())
    }

    // -----------------------------------------------------------------------
    // Pairing
    // -----------------------------------------------------------------------

    pub async fn pair(self: &Arc<Self>, code: &str, name: &str) -> Result<Status, String> {
        let info = os_info::get();
        let os = match info.os_type() {
            os_info::Type::Windows => "windows",
            os_info::Type::Macos => "macos",
            _ => "linux",
        };
        let os_version = format!("{} {}", info.os_type(), info.version());
        let paired = self.cloud.pair(code.trim(), name.trim(), os, &os_version, CAPABILITIES).await.map_err(|e| e.to_string())?;
        let scope = LocalConfig::secret_scope(&self.cfg().server_url);
        secrets::store_device_secret(scope.as_deref(), &paired.device_id, &paired.device_secret).map_err(|e| format!("Couldn't save the device key: {e}"))?;
        self.save_cfg(|c| {
            c.device_id = Some(paired.device_id.clone());
            c.device_name = Some(paired.device_name.clone());
        });
        self.discover_now.store(true, Ordering::Relaxed);
        self.update(|s| s.revoked = false);
        self.set_online(true, None);
        tracing::info!("paired as {}", paired.device_name);
        Ok(self.status())
    }

    pub async fn unpair(&self) {
        let cfg = self.cfg();
        if let Some(id) = cfg.device_id.clone() {
            secrets::forget_device(LocalConfig::secret_scope(&cfg.server_url).as_deref(), &id);
        }
        self.cloud.clear().await;
        self.save_cfg(|c| {
            c.device_id = None;
            c.cloud = None;
            c.business_name = None;
        });
        self.update(|s| s.online = false);
    }

    async fn on_revoked(&self) {
        tracing::warn!("this computer was removed from Threadflo Bridge");
        self.unpair().await;
        self.update(|s| s.revoked = true);
        (self.hooks.notify)("Threadflo Bridge", "This computer was removed from Bridge. Pair it again to keep printing.");
    }

    pub fn approve_folders(&self, folders: Vec<String>) {
        let wanted = self.cfg().folders_needing_approval();
        self.save_cfg(|c| {
            for f in folders.into_iter().filter(|f| wanted.contains(f)) {
                if !c.approved_folders.iter().any(|a| a.eq_ignore_ascii_case(&f)) {
                    c.approved_folders.push(f);
                }
            }
        });
        (self.hooks.status)(&self.status());
    }

    pub fn request_discovery(&self) {
        self.discover_now.store(true, Ordering::Relaxed);
        self.wake.notify_waiters();
    }

    // -----------------------------------------------------------------------
    // Startup
    // -----------------------------------------------------------------------

    pub fn start(self: &Arc<Self>) {
        let me = self.clone();
        spawn(async move {
            let cfg = me.cfg();
            if let Some(id) = cfg.device_id.clone() {
                match secrets::device_secret(LocalConfig::secret_scope(&cfg.server_url).as_deref(), &id) {
                    Ok(Some(secret)) => me.cloud.set_credentials(id, secret).await,
                    _ => {
                        tracing::error!("device key missing from the keychain; pairing again is required");
                        me.unpair().await;
                    }
                }
            }
            me.resume_queued();
            let a = me.clone();
            spawn(async move { a.heartbeat_loop().await });
            let a = me.clone();
            spawn(async move { a.poll_loop().await });
            let a = me.clone();
            spawn(async move { a.sync_loop().await });
            if std::env::var("THREADFLO_BRIDGE_TALLY_RESEARCH").as_deref() == Ok("1") {
                let a = me.clone();
                spawn(async move { a.tally_research_loop().await });
            }
            let a = me.clone();
            spawn(async move { a.outbox_loop().await });
        });
    }

    /// After a restart: continue printing where we stopped; ERP work that was
    /// mid-request is reported as interrupted (never silently re-sent).
    fn resume_queued(self: &Arc<Self>) {
        for job in self.queue.jobs() {
            match job {
                QueuedJob::Print { job, .. } => self.enqueue_print(&job),
                QueuedJob::Sync { started: true, .. } => {} // recover_interrupted below
                QueuedJob::Sync { job, started: false } => {
                    // Not started before the restart: hand it back once we're connected.
                    let _ = job;
                    self.held_offline.store(true, Ordering::Relaxed);
                }
            }
        }
        self.recover_interrupted();
    }

    /// Retried from the outbox loop until it succeeds, so a full or failing
    /// journal delays the interruption report but never loses the job.
    fn recover_interrupted(&self) {
        let running = |id: &str| self.in_flight.lock().unwrap_or_else(|p| p.into_inner()).contains(id);
        if let Err(e) = self.queue.interrupt_started(running) {
            tracing::warn!("interrupted ERP job kept until its report can be saved: {e:?}");
        }
    }

    // -----------------------------------------------------------------------
    // Heartbeat
    // -----------------------------------------------------------------------

    async fn heartbeat_loop(self: Arc<Self>) {
        let mut last_discovery = Instant::now() - Duration::from_secs(3600);
        loop {
            if self.cloud.has_credentials().await {
                let discover = self.discover_now.swap(false, Ordering::Relaxed) || last_discovery.elapsed() > Duration::from_secs(300);
                let found = if discover {
                    last_discovery = Instant::now();
                    let list = spawn_blocking(printers::discover).await.unwrap_or_default();
                    *self.discovered.lock().unwrap_or_else(|p| p.into_inner()) = list.clone();
                    Some(list)
                } else {
                    None
                };
                let statuses: BTreeMap<String, &'static str> =
                    self.discovered.lock().unwrap_or_else(|p| p.into_inner()).iter().map(|p| (p.system_name.clone(), p.status)).collect();
                let cfg = self.cfg();
                let (pending, held) = self.queue.counts();
                let mut connections = BTreeMap::new();
                let tally_targets: Vec<_> = cfg.cloud.as_ref().map(|c| c.erp_targets.iter().filter(|t| t.provider == "tally").cloned().collect()).unwrap_or_default();
                let mut tally_diagnostic = None;
                for target in tally_targets {
                    let result = erp::tally_health(&target).await;
                    // A company fence failure still proves that Tally answered;
                    // reachability and selected-company identity are distinct diagnostics.
                    let reachable = result.ok
                        || matches!(result.code.as_deref(), Some("tally_company_mismatch" | "tally_company_unpinned"));
                    connections.insert(target.connection_id.clone(), model::ConnectionHealth {
                        reachable,
                        company: target.company.clone(),
                        company_guid: target.company_guid.clone(),
                        code: result.code.clone(),
                    });
                    if tally_diagnostic.is_none() {
                        tally_diagnostic = Some((reachable, result.code, target.company, target.company_guid));
                    }
                }
                self.update(|s| {
                    s.tally_reachable = tally_diagnostic.as_ref().map(|d| d.0);
                    s.tally_status_code = tally_diagnostic.as_ref().and_then(|d| d.1.clone());
                    s.tally_company = tally_diagnostic.as_ref().and_then(|d| d.2.clone());
                    s.tally_company_guid = tally_diagnostic.as_ref().and_then(|d| d.3.clone());
                });
                let hb = Heartbeat {
                    bridge_version: env!("CARGO_PKG_VERSION").into(),
                    os_version: format!("{} {}", os_info::get().os_type(), os_info::get().version()),
                    printers: found,
                    printer_statuses: statuses,
                    queue: model::QueueHealth { pending, offline_held: held },
                    capabilities: CAPABILITIES.to_vec(),
                    uptime_seconds: self.started.elapsed().as_secs(),
                    cloud_latency_ms: None,
                    autostart: (self.hooks.autostart)(None),
                    folders: model::FolderHealth {
                        import: cfg.folder("import"),
                        export: cfg.folder("export"),
                        approved: cfg.folders_needing_approval().is_empty(),
                    },
                    connections,
                };
                let t0 = Instant::now();
                match self.cloud.heartbeat(&hb).await {
                    Ok(res) => {
                        tracing::debug!("heartbeat ok in {} ms", t0.elapsed().as_millis());
                        let cloud_cfg = res.config;
                        let needs_approval_before = cfg.folders_needing_approval();
                        self.queue.set_limit(cloud_cfg.local_queue_limit);
                        let autostart = (self.hooks.autostart)(Some(cloud_cfg.launch_on_startup));
                        self.save_cfg(|c| c.cloud = Some(cloud_cfg));
                        self.update(|s| s.autostart = autostart);
                        self.set_online(true, None);
                        let now_needed = self.cfg().folders_needing_approval();
                        if !now_needed.is_empty() && now_needed != needs_approval_before {
                            (self.hooks.notify)("Threadflo Bridge needs your OK", "Open Bridge to allow the import/export folders.");
                        }
                    }
                    Err(CloudError::Revoked) => self.on_revoked().await,
                    Err(e) => self.set_online(false, Some(e.to_string())),
                }
            }
            let every = self.cfg().cloud.map(|c| c.heartbeat_seconds).filter(|s| *s >= 10).unwrap_or(30);
            let _ = tokio::time::timeout(Duration::from_secs(every), self.wake.notified()).await;
        }
    }

    // -----------------------------------------------------------------------
    // Poll for work
    // -----------------------------------------------------------------------

    async fn poll_loop(self: Arc<Self>) {
        loop {
            if !self.cloud.has_credentials().await {
                tokio::time::sleep(Duration::from_secs(2)).await;
                continue;
            }
            let wait = self.cfg().cloud.map(|c| c.poll_wait_seconds).filter(|w| (1..=20).contains(w)).unwrap_or(20);
            match self.cloud.poll(wait).await {
                Ok(work) => {
                    self.set_online(true, None);
                    if self.held_offline.swap(false, Ordering::Relaxed) {
                        self.release_held_sync_jobs().await;
                    }
                    if work.discover_printers {
                        self.request_discovery();
                    }
                    for job in work.print_jobs {
                        let printed = job.start_at;
                        if let Err(e) = self.queue.put_job(&job.id, &QueuedJob::Print { job: job.clone(), printed, submission_pending: false }) {
                            tracing::error!("can't queue print job locally: {e}");
                            let _ = self
                                .cloud
                                .report_print(&job.id, job.attempt, "failed", job.start_at, Some("queue_full"), Some(&e.to_string()))
                                .await;
                            continue;
                        }
                        self.enqueue_print(&job);
                    }
                    for job in work.sync_jobs {
                        if let Err(e) = self.queue.put_job(&job.id, &QueuedJob::Sync { job: job.clone(), started: false }) {
                            tracing::error!("can't queue sync job locally: {e}");
                            let _ = self.cloud.report_sync(&job.id, job.attempt, None, true).await;
                            continue;
                        }
                        let _ = self.sync_tx.send(job.id.clone());
                    }
                    (self.hooks.status)(&self.status());
                }
                Err(CloudError::Revoked) => self.on_revoked().await,
                Err(CloudError::Unauthorized) => {
                    self.set_online(false, Some("Bridge needs to be paired again".into()));
                    tokio::time::sleep(Duration::from_secs(30)).await;
                }
                Err(e) => {
                    self.set_online(false, Some(e.to_string()));
                    if self.cfg().cloud.map(|c| c.auto_reconnect).unwrap_or(true) {
                        tokio::time::sleep(self.offline_delay()).await;
                    } else {
                        let _ = tokio::time::timeout(Duration::from_secs(600), self.wake.notified()).await;
                    }
                }
            }
        }
    }

    /// ERP work received just before the connection dropped and never started
    /// goes back to Threadflo so it isn't mistaken for an interrupted send.
    async fn release_held_sync_jobs(&self) {
        for job in self.queue.jobs() {
            if let QueuedJob::Sync { job, started: false } = job {
                if self.in_flight.lock().unwrap_or_else(|p| p.into_inner()).contains(&job.id) {
                    continue;
                }
                if self.cloud.report_sync(&job.id, job.attempt, None, true).await.is_ok() {
                    self.queue.remove_job(&job.id);
                }
            }
        }
    }

    // -----------------------------------------------------------------------
    // Printing
    // -----------------------------------------------------------------------

    fn enqueue_print(self: &Arc<Self>, job: &PrintJob) {
        let printer = job.printer.system_name.clone();
        let mut lanes = self.printer_lanes.lock().unwrap_or_else(|p| p.into_inner());
        let tx = lanes.entry(printer.clone()).or_insert_with(|| {
            let (tx, mut rx) = mpsc::unbounded_channel::<String>();
            let me = self.clone();
            spawn(async move {
                while let Some(id) = rx.recv().await {
                    me.run_print(&id).await;
                }
            });
            tx
        });
        let _ = tx.send(job.id.clone());
    }

    async fn report_print(&self, job: &PrintJob, status: &str, printed: u32, code: Option<&str>, detail: Option<&str>) -> bool {
        match self.cloud.report_print(&job.id, job.attempt, status, printed, code, detail).await {
            Ok(stop) => {
                if status != "printing" {
                    self.queue.remove_job(&job.id);
                }
                stop
            }
            Err(CloudError::Rejected { .. }) => {
                if status != "printing" {
                    self.queue.remove_job(&job.id);
                }
                status == "printing" // the server no longer recognises this attempt
            }
            Err(_) if status != "printing" => {
                // Offline: keep the result and send it when the connection returns.
                let report = Report::Print {
                    job_id: job.id.clone(),
                    attempt: job.attempt,
                    status: status.into(),
                    labels_printed: printed,
                    error_code: code.map(Into::into),
                    error_detail: detail.map(Into::into),
                };
                if self.queue.put_report(&job.id, &report).is_ok() {
                    self.queue.remove_job(&job.id);
                }
                false
            }
            // Do not submit while the cloud cannot fence this attempt. In
            // particular, a first batch must not run under an expired claim.
            Err(_) => true,
        }
    }

    async fn run_print(self: &Arc<Self>, id: &str) {
        if !self.in_flight.lock().unwrap_or_else(|p| p.into_inner()).insert(id.to_string()) {
            return;
        }
        let result = self.print_job(id).await;
        self.in_flight.lock().unwrap_or_else(|p| p.into_inner()).remove(id);
        if let Err(e) = result {
            tracing::error!("print job {id}: {e}");
        }
        self.update(|s| s.printing = None);
    }

    async fn print_job(self: &Arc<Self>, id: &str) -> anyhow::Result<()> {
        let Some(QueuedJob::Print { job, printed, submission_pending }) = self.queue.job(id) else { return Ok(()) };
        if submission_pending {
            self.report_print(&job, "failed", printed, Some("submission_uncertain"), Some("The OS may have accepted a batch before Bridge stopped. Check the printer and queue before authorising any reprint.")).await;
            return Ok(());
        }
        let cfg = self.cfg();
        let business = cfg.business_name.clone().unwrap_or_else(|| "Threadflo".into());
        self.update(|s| s.printing = Some(format!("{} on {}", job.title, job.printer.system_name)));

        // Tell Threadflo we've started (and learn if it was cancelled meanwhile).
        if self.report_print(&job, "printing", printed, None, None).await {
            self.queue.remove_job(&job.id);
            return Ok(());
        }

        let name = job.printer.system_name.clone();
        let doc = format!("Threadflo – {}", job.title);

        if job.kind == "document" || (job.kind == "test" && job.template.is_none() && job.printer.language == "driver") {
            let document = if job.kind == "test" {
                Some(crate::engine::document::Document::printer_test(&business, &name))
            } else { job.document.clone() };
            let Some(document) = document else {
                self.report_print(&job, "failed", printed, Some("invalid_document"), Some("Missing document snapshot")).await;
                return Ok(());
            };
            if document.validate().is_err() || job.printer.language != "driver" || job.quantity != 1 {
                self.report_print(&job, "failed", printed, Some("invalid_document"), Some("Invalid document or incompatible printer")).await;
                return Ok(());
            }
            self.queue.put_job(&job.id, &QueuedJob::Print { job: job.clone(), printed, submission_pending: true })
                .map_err(|e| anyhow::anyhow!("Cannot persist document intent: {e:?}"))?;
            match spawn_blocking(move || printers::print_document(&name, &document)).await? {
                Ok(()) => { self.report_print(&job, "completed", 1, None, None).await; }
                Err(e) => { self.report_print(&job, "failed", printed, Some("submission_uncertain"), Some(&e.detail)).await; }
            }
            return Ok(());
        }

        // Test pages for printers without a label template.
        if job.template.is_none() {
            let (bytes, dtype) = match (job.kind.as_str(), job.printer.language.as_str()) {
                ("test", "escpos") => (label::escpos_test_page(&business, &name), DataType::Raw),
                ("test", _) => (label::text_test_page(&business, &name), DataType::Text),
                _ => {
                    self.report_print(
                        &job,
                        "failed",
                        printed,
                        Some("not_supported"),
                        Some("This print job has no supported document or label snapshot."),
                    )
                    .await;
                    return Ok(());
                }
            };
            let (n, d) = (name.clone(), doc.clone());
            self.queue.put_job(&job.id, &QueuedJob::Print { job: job.clone(), printed, submission_pending: true })
                .map_err(|e| anyhow::anyhow!("Cannot persist print intent: {e:?}"))?;
            match spawn_blocking(move || printers::print(&n, &d, &bytes, dtype)).await? {
                Ok(()) => {
                    self.report_print(&job, "completed", job.quantity, None, None).await;
                }
                Err(e) => {
                    self.report_print(&job, "failed", 0, Some("submission_uncertain"), Some(&e.detail)).await;
                }
            }
            return Ok(());
        }

        let Some(lang) = model::language(&job.printer.language) else {
            self.report_print(&job, "failed", printed, Some("not_supported"), Some("Labels need a ZPL or TSPL label printer.")).await;
            return Ok(());
        };
        let template = job.template.as_ref().expect("checked above").to_core();
        let rows = model::rows_to_core(&job.labels);
        let batches = label::render(lang, job.printer.dpi, &template, &rows, printed, LABELS_PER_BATCH);
        let mut done = printed;
        for batch in batches {
            let (n, d, bytes) = (name.clone(), doc.clone(), batch.bytes);
            // Write-ahead intent MUST reach durable storage before handing bytes to the OS.
            // A crash in this interval is ambiguous, not permission to submit again.
            self.queue.put_job(&job.id, &QueuedJob::Print { job: job.clone(), printed: done, submission_pending: true })
                .map_err(|e| anyhow::anyhow!("Cannot persist print intent: {e:?}"))?;
            match spawn_blocking(move || printers::print(&n, &d, &bytes, DataType::Raw)).await? {
                Ok(()) => {
                    done += batch.labels;
                    self.queue.put_job(&job.id, &QueuedJob::Print { job: job.clone(), printed: done, submission_pending: false })
                        .map_err(|e| anyhow::anyhow!("Cannot persist OS acknowledgement: {e:?}"))?;
                    if done < job.quantity && self.report_print(&job, "printing", done, None, None).await {
                        tracing::info!("job {} stopped by Threadflo after {done} labels", job.id);
                        self.queue.remove_job(&job.id);
                        return Ok(());
                    }
                }
                Err(e) => {
                    self.report_print(&job, "failed", done, Some("submission_uncertain"), Some(&e.detail)).await;
                    return Ok(());
                }
            }
        }
        self.report_print(&job, "completed", job.quantity, None, None).await;
        Ok(())
    }

    // -----------------------------------------------------------------------
    // ERP / file work
    // -----------------------------------------------------------------------

    async fn sync_loop(self: Arc<Self>) {
        let Some(mut rx) = self.sync_rx.lock().unwrap_or_else(|p| p.into_inner()).take() else { return };
        while let Some(id) = rx.recv().await {
            // Spec: while Threadflo is unreachable, ERP work waits. It is
            // released back on reconnect (release_held_sync_jobs).
            if !self.online.load(Ordering::Relaxed) {
                self.held_offline.store(true, Ordering::Relaxed);
                continue;
            }
            let Some(QueuedJob::Sync { job, started: false }) = self.queue.job(&id) else { continue };
            self.in_flight.lock().unwrap_or_else(|p| p.into_inner()).insert(id.clone());
            self.run_sync(job).await;
            self.in_flight.lock().unwrap_or_else(|p| p.into_inner()).remove(&id);
        }
    }

    // Cloud leases recover reads after restart without using the operational journal.
    async fn tally_research_loop(self: Arc<Self>) {
        use crate::research_tally;
        use base64::{engine::general_purpose::STANDARD, Engine};
        use serde_json::{json, Value};
        loop {
            tokio::time::sleep(Duration::from_secs(3)).await;
            if !self.cloud.has_credentials().await { continue; }
            let Ok(response) = self.cloud.tally_research::<_, research_tally::Poll>(&json!({"action": "poll"})).await else {
                tokio::time::sleep(Duration::from_secs(12)).await;
                continue;
            };
            let Some(claim) = response.task else { continue };
            let request = |action: &str| json!({"action": action, "jobId": claim.job_id, "lease": claim.lease});
            let Ok(export) = self.cloud.tally_research::<_, research_tally::Export>(&request("prepare")).await else { continue };
            let Some(result) = research_tally::execute(&export, &self.cfg(), || async {
                self.cloud.tally_research::<_, Value>(&request("authorize")).await.ok()
                    .and_then(|row| row.get("ok").and_then(Value::as_bool)).unwrap_or(false)
            }).await else { continue };
            let mut body = request("complete");
            match result {
                Ok(xml) => body["encodedXml"] = json!(STANDARD.encode(xml)),
                Err(code) => body["errorCode"] = json!(code),
            }
            for _ in 0..2 {
                match self.cloud.tally_research::<_, Value>(&body).await {
                    Ok(_) | Err(CloudError::Rejected { .. } | CloudError::Revoked | CloudError::Unauthorized) => break,
                    Err(CloudError::Offline(_)) => tokio::time::sleep(Duration::from_secs(1)).await,
                }
            }
        }
    }

    async fn run_sync(&self, job: SyncJob) {
        if self.queue.put_job(&job.id, &QueuedJob::Sync { job: job.clone(), started: true }).is_err() {
            tracing::error!("Cannot persist ERP execution intent; instruction not executed");
            return;
        }
        let result = erp::execute(&job.instruction, &self.cfg()).await;
        if !result.ok {
            tracing::warn!("{} failed: {:?} {:?}", job.operation, result.code, result.detail);
        }
        match self.cloud.report_sync(&job.id, job.attempt, Some(&result), false).await {
            Ok(()) | Err(CloudError::Rejected { .. }) => self.queue.remove_job(&job.id),
            Err(_) => {
                let report = Report::Sync { job_id: job.id.clone(), attempt: job.attempt, result: Some(result), released: false };
                if self.queue.put_report(&job.id, &report).is_ok() {
                    self.queue.remove_job(&job.id);
                }
            }
        }
    }

    // -----------------------------------------------------------------------
    // Outbox
    // -----------------------------------------------------------------------

    async fn outbox_loop(self: Arc<Self>) {
        loop {
            let _ = tokio::time::timeout(Duration::from_secs(10), self.wake.notified()).await;
            self.recover_interrupted();
            if !self.online.load(Ordering::Relaxed) {
                continue;
            }
            for (key, report) in self.queue.reports() {
                let sent = match &report {
                    Report::Print { job_id, attempt, status, labels_printed, error_code, error_detail } => self
                        .cloud
                        .report_print(job_id, *attempt, status, *labels_printed, error_code.as_deref(), error_detail.as_deref())
                        .await
                        .map(|_| ()),
                    Report::Sync { job_id, attempt, result, released } => {
                        self.cloud.report_sync(job_id, *attempt, result.as_ref(), *released).await
                    }
                };
                match sent {
                    Ok(()) => self.queue.remove_report_key(&key),
                    Err(CloudError::Rejected { message, .. }) => {
                        tracing::warn!("Threadflo refused a saved result ({message}); dropping it");
                        self.queue.remove_report_key(&key);
                    }
                    Err(_) => break,
                }
            }
            let entries = logs::drain_for_upload();
            if !entries.is_empty() {
                let _ = self.cloud.logs(&entries).await;
            }
            (self.hooks.status)(&self.status());
        }
    }
}
