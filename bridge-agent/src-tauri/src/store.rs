//! Encrypted durable queue: engine::journal with AES-256-GCM sealing, plus typed
//! helpers for claimed jobs and results waiting to be reported.

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use rand::RngCore;
use std::path::Path;
use std::sync::Mutex;

use crate::engine::journal::{Journal, JournalError, Sealer};
use crate::model::{InstructionResult, QueuedJob, Report};

pub struct AesSealer(Aes256Gcm);

impl AesSealer {
    pub fn new(key: &[u8; 32]) -> Self {
        AesSealer(Aes256Gcm::new_from_slice(key).expect("32-byte key"))
    }
}

impl Sealer for AesSealer {
    fn seal(&self, plain: &[u8]) -> Vec<u8> {
        let mut nonce = [0u8; 12];
        rand::thread_rng().fill_bytes(&mut nonce);
        let mut out = nonce.to_vec();
        out.extend(self.0.encrypt(Nonce::from_slice(&nonce), plain).expect("aes-gcm encrypt"));
        out
    }

    fn open(&self, sealed: &[u8]) -> Option<Vec<u8>> {
        if sealed.len() < 12 + 16 {
            return None;
        }
        self.0.decrypt(Nonce::from_slice(&sealed[..12]), &sealed[12..]).ok()
    }
}

pub struct Queue(Mutex<Journal<AesSealer>>);

impl Queue {
    pub fn open(dir: &Path, key: &[u8; 32], limit: usize) -> std::io::Result<Self> {
        let journal = Journal::open(&dir.join("queue.bin"), AesSealer::new(key), limit)?;
        if journal.recovered_from_corruption {
            tracing::warn!("local queue could not be read and was set aside (queue.corrupt)");
        }
        Ok(Queue(Mutex::new(journal)))
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Journal<AesSealer>> {
        self.0.lock().unwrap_or_else(|p| p.into_inner())
    }

    pub fn set_limit(&self, limit: usize) {
        self.lock().set_max_items(limit.max(50));
    }

    pub fn put_job(&self, id: &str, job: &QueuedJob) -> Result<(), JournalError> {
        self.lock().put(&format!("job:{id}"), &serde_json::to_vec(job).unwrap_or_default())
    }

    pub fn job(&self, id: &str) -> Option<QueuedJob> {
        self.lock().get(&format!("job:{id}")).and_then(|b| serde_json::from_slice(b).ok())
    }

    pub fn jobs(&self) -> Vec<QueuedJob> {
        self.lock().with_prefix("job:").into_iter().filter_map(|(_, b)| serde_json::from_slice(&b).ok()).collect()
    }

    pub fn remove_job(&self, id: &str) {
        let _ = self.lock().remove(&format!("job:{id}"));
    }

    /// Results are keyed per job so a newer report replaces an older one.
    pub fn put_report(&self, job_id: &str, report: &Report) -> Result<(), JournalError> {
        self.lock().put(&format!("report:{job_id}"), &serde_json::to_vec(report).unwrap_or_default())
    }

    /// Turns ERP jobs that were mid-send into durable "interrupted" reports.
    /// Never re-executes. The job is retired only once its report is durable;
    /// an existing report (a real result saved before a crash) is kept. Jobs
    /// for which `running` is true are live and skipped. A failed transition
    /// leaves the job for the next call. Returns the first error seen.
    pub fn interrupt_started(&self, running: impl Fn(&str) -> bool) -> Result<(), JournalError> {
        let mut j = self.lock(); // held so a job cannot start between the check and the transition
        let mut first = Ok(());
        for (key, bytes) in j.with_prefix("job:") {
            let Ok(QueuedJob::Sync { job, started: true }) = serde_json::from_slice(&bytes) else { continue };
            if running(&job.id) {
                continue;
            }
            let report_key = format!("report:{}", job.id);
            let step = if j.get(&report_key).is_some() {
                j.remove(&key).map_err(JournalError::from)
            } else {
                let result = InstructionResult::fail("interrupted", false, "Bridge stopped while this was being sent");
                let report = Report::Sync { job_id: job.id.clone(), attempt: job.attempt, result: Some(result), released: false };
                j.replace(&key, &report_key, &serde_json::to_vec(&report).unwrap_or_default())
            };
            if let (Err(e), Ok(())) = (step, &first) {
                first = Err(e);
            }
        }
        first
    }

    pub fn reports(&self) -> Vec<(String, Report)> {
        self.lock().with_prefix("report:").into_iter().filter_map(|(k, b)| serde_json::from_slice(&b).ok().map(|r| (k, r))).collect()
    }

    pub fn remove_report_key(&self, key: &str) {
        let _ = self.lock().remove(key);
    }

    pub fn counts(&self) -> (usize, usize) {
        let j = self.lock();
        (j.with_prefix("job:").len(), j.with_prefix("report:").len())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::PrintJob;

    fn print_job() -> PrintJob {
        serde_json::from_value(serde_json::json!({"id":"fixture","attempt":1,"kind":"labels","title":"Mock spool only","printer":{"systemName":"NOT_A_REAL_PRINTER","language":"zpl","dpi":203},"template":null,"labels":[],"quantity":25,"startAt":0})).unwrap()
    }

    #[test]
    fn unresolved_submission_survives_restart_and_blocks_resubmission() {
        let dir = std::env::temp_dir().join(format!("threadflo-submission-{}-{}", std::process::id(), rand::random::<u64>()));
        let key = [7; 32];
        let job = print_job();
        let mut submissions = 0;
        {
            let queue = Queue::open(&dir, &key, 50).unwrap();
            queue.put_job(&job.id, &QueuedJob::Print { job: job.clone(), printed: 0, submission_pending: true }).unwrap();
            submissions += 1; // mock OS accepts bytes, process crashes before acknowledgement
        }
        let queue = Queue::open(&dir, &key, 50).unwrap();
        match queue.job("fixture").unwrap() {
            QueuedJob::Print { submission_pending: true, printed: 0, .. } => {},
            _ => { submissions += 1; },
        }
        assert_eq!(submissions, 1);
        drop(queue);
        std::fs::remove_dir_all(dir).unwrap();
    }

    fn temp_dir(tag: &str) -> std::path::PathBuf {
        std::env::temp_dir().join(format!("threadflo-{tag}-{}-{}", std::process::id(), rand::random::<u64>()))
    }

    fn sync_job(id: &str) -> QueuedJob {
        let job = serde_json::from_value(serde_json::json!({"id":id,"attempt":3,"operation":"create_settlement","instruction":{"transport":"local_http","host":"127.0.0.1","port":9000,"method":"POST","path":"/","contentType":"text/xml","body":"<money/>","timeoutMs":1000}})).unwrap();
        QueuedJob::Sync { job, started: true }
    }

    fn sync_report(queue: &Queue, id: &str) -> Option<InstructionResult> {
        queue.reports().into_iter().find(|(k, _)| k == &format!("report:{id}")).and_then(|(_, r)| match r {
            Report::Sync { result, attempt: 3, released: false, .. } => result,
            _ => None,
        })
    }

    fn fill(queue: &Queue, n: usize) {
        for i in 0..n {
            queue.put_report(&format!("filler-{i}"), &Report::Sync { job_id: format!("filler-{i}"), attempt: 1, result: None, released: true }).unwrap();
        }
    }

    // The pre-fix resume_queued body, kept to show the defect it had.
    fn legacy_resume(queue: &Queue) {
        for job in queue.jobs() {
            if let QueuedJob::Sync { job, started: true } = job {
                let result = InstructionResult::fail("interrupted", false, "Bridge stopped while this was being sent");
                let _ = queue.put_report(&job.id, &Report::Sync { job_id: job.id.clone(), attempt: job.attempt, result: Some(result), released: false });
                queue.remove_job(&job.id);
            }
        }
    }

    #[test]
    fn started_job_becomes_a_durable_non_retryable_interruption_report() {
        let dir = temp_dir("interrupt");
        let queue = Queue::open(&dir, &[3; 32], 50).unwrap();
        queue.put_job("money", &sync_job("money")).unwrap();
        queue.interrupt_started(|_| false).unwrap();
        drop(queue);
        let queue = Queue::open(&dir, &[3; 32], 50).unwrap();
        assert!(queue.job("money").is_none());
        let r = sync_report(&queue, "money").expect("interruption report survives restart");
        assert!(!r.ok && !r.retryable && r.code.as_deref() == Some("interrupted"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn full_journal_keeps_job_or_report_and_legacy_lost_both() {
        for legacy in [true, false] {
            let dir = temp_dir("full");
            let queue = Queue::open(&dir, &[3; 32], 50).unwrap();
            fill(&queue, 49);
            queue.put_job("money", &sync_job("money")).unwrap();
            assert_eq!(queue.counts(), (1, 49)); // at capacity
            if legacy {
                legacy_resume(&queue);
                assert!(queue.job("money").is_none() && sync_report(&queue, "money").is_none(), "old behaviour lost all evidence");
            } else {
                queue.interrupt_started(|_| false).unwrap();
                assert!(queue.job("money").is_none());
                assert!(sync_report(&queue, "money").is_some(), "report reuses the job's slot");
                assert_eq!(queue.counts(), (0, 50));
            }
            std::fs::remove_dir_all(dir).unwrap();
        }
    }

    #[test]
    fn failed_report_write_keeps_job_and_recovers_once_space_returns() {
        let dir = temp_dir("pressure");
        let queue = Queue::open(&dir, &[3; 32], 50).unwrap();
        fill(&queue, 20);
        queue.put_job("money", &sync_job("money")).unwrap();
        queue.lock().set_max_items(5); // storage pressure: even the reused slot is over the limit
        assert!(matches!(queue.interrupt_started(|_| false), Err(JournalError::Full)));
        drop(queue);
        let queue = Queue::open(&dir, &[3; 32], 50).unwrap(); // restart while still unresolved
        assert!(matches!(queue.job("money"), Some(QueuedJob::Sync { started: true, .. })), "job kept, still marked started");
        assert!(sync_report(&queue, "money").is_none());
        queue.interrupt_started(|_| false).unwrap(); // pressure cleared: the retry completes
        assert!(queue.job("money").is_none() && sync_report(&queue, "money").is_some());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn crash_during_transition_leaves_a_usable_state() {
        // Torn report append: the journal drops the partial tail, the job remains.
        let dir = temp_dir("torn");
        let path = dir.join("queue.bin");
        let queue = Queue::open(&dir, &[3; 32], 50).unwrap();
        queue.put_job("money", &sync_job("money")).unwrap();
        let before = std::fs::metadata(&path).unwrap().len();
        queue.interrupt_started(|_| false).unwrap();
        drop(queue);
        std::fs::OpenOptions::new().write(true).open(&path).unwrap().set_len(before + 7).unwrap();
        let queue = Queue::open(&dir, &[3; 32], 50).unwrap();
        assert!(matches!(queue.job("money"), Some(QueuedJob::Sync { started: true, .. })));
        queue.interrupt_started(|_| false).unwrap();
        assert!(queue.job("money").is_none() && sync_report(&queue, "money").is_some());
        drop(queue);
        std::fs::remove_dir_all(&dir).unwrap();

        // Crash after the report but before the job removal: both remain; recovery finishes.
        let queue = Queue::open(&dir, &[3; 32], 50).unwrap();
        queue.put_job("money", &sync_job("money")).unwrap();
        queue.lock().put("report:money", &serde_json::to_vec(&Report::Sync { job_id: "money".into(), attempt: 3, result: Some(InstructionResult::fail("interrupted", false, "x")), released: false }).unwrap()).unwrap();
        drop(queue);
        let queue = Queue::open(&dir, &[3; 32], 50).unwrap();
        queue.interrupt_started(|_| false).unwrap();
        assert_eq!(queue.counts(), (0, 1));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn existing_result_is_kept_and_live_or_started_work_is_never_resent() {
        let dir = temp_dir("existing");
        let queue = Queue::open(&dir, &[3; 32], 50).unwrap();
        queue.put_job("done", &sync_job("done")).unwrap();
        let success = InstructionResult { ok: true, ..Default::default() };
        queue.put_report("done", &Report::Sync { job_id: "done".into(), attempt: 3, result: Some(success), released: false }).unwrap();
        queue.put_job("live", &sync_job("live")).unwrap();
        queue.interrupt_started(|id| id == "live").unwrap();
        assert!(sync_report(&queue, "done").unwrap().ok, "a saved real result is not replaced by 'interrupted'");
        assert!(queue.job("done").is_none());
        assert!(matches!(queue.job("live"), Some(QueuedJob::Sync { started: true, .. })), "in-flight work is untouched");
        // Recovery never hands a started job back for execution (sync_loop only runs started: false).
        assert!(!queue.jobs().iter().any(|j| matches!(j, QueuedJob::Sync { started: false, .. })));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn legacy_print_journal_is_uncertain_not_safe_to_resume() {
        let old = serde_json::json!({"kind":"print","job":print_job(),"printed":0});
        assert!(matches!(serde_json::from_value::<QueuedJob>(old).unwrap(), QueuedJob::Print { submission_pending: true, .. }));
    }
}
