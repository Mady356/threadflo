//! Encrypted durable queue: engine::journal with AES-256-GCM sealing, plus typed
//! helpers for claimed jobs and results waiting to be reported.

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use rand::RngCore;
use std::path::Path;
use std::sync::Mutex;

use crate::engine::journal::{Journal, JournalError, Sealer};
use crate::model::{QueuedJob, Report};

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

    #[test]
    fn legacy_print_journal_is_uncertain_not_safe_to_resume() {
        let old = serde_json::json!({"kind":"print","job":print_job(),"printed":0});
        assert!(matches!(serde_json::from_value::<QueuedJob>(old).unwrap(), QueuedJob::Print { submission_pending: true, .. }));
    }
}
