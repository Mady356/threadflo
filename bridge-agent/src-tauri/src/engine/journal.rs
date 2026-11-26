//! Durable local queue: an append-only, fsync'd key/value journal.
//!
//! The agent keeps claimed jobs, print progress and results waiting to be
//! reported here, so a crash, reboot or internet outage never loses work and
//! never prints the same labels twice. Every record is passed through a
//! `Sealer` (AES-256-GCM in the app, see store.rs) before it touches disk.
//!
//! File layout: `TFBQ1\n` then records of `[u32 LE length][sealed body]`.
//! Sealed body opens to `[op u8][id len u16 LE][id][payload]`, op 1 = put,
//! op 2 = remove. A torn final record (power cut mid-write) is dropped on open.

use std::collections::BTreeMap;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

const MAGIC: &[u8] = b"TFBQ1\n";
const OP_PUT: u8 = 1;
const OP_REMOVE: u8 = 2;
const MAX_RECORD: usize = 16 * 1024 * 1024;

pub trait Sealer {
    fn seal(&self, plain: &[u8]) -> Vec<u8>;
    fn open(&self, sealed: &[u8]) -> Option<Vec<u8>>;
}

/// For tests only.
pub struct NoSeal;
impl Sealer for NoSeal {
    fn seal(&self, plain: &[u8]) -> Vec<u8> {
        plain.to_vec()
    }
    fn open(&self, sealed: &[u8]) -> Option<Vec<u8>> {
        Some(sealed.to_vec())
    }
}

#[derive(Debug)]
pub enum JournalError {
    Io(io::Error),
    /// The configured local queue limit is reached.
    Full,
}

impl From<io::Error> for JournalError {
    fn from(e: io::Error) -> Self {
        JournalError::Io(e)
    }
}

impl std::fmt::Display for JournalError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            JournalError::Io(e) => write!(f, "queue file error: {e}"),
            JournalError::Full => write!(f, "local queue is full"),
        }
    }
}

pub struct Journal<S: Sealer> {
    path: PathBuf,
    file: File,
    items: BTreeMap<String, Vec<u8>>,
    records: usize,
    max_items: usize,
    sealer: S,
    /// Records that could not be opened (e.g. key lost); file is quarantined.
    pub recovered_from_corruption: bool,
}

impl<S: Sealer> Journal<S> {
    pub fn open(path: &Path, sealer: S, max_items: usize) -> io::Result<Self> {
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir)?;
        }
        let mut items = BTreeMap::new();
        let mut records = 0usize;
        let mut good_len = MAGIC.len() as u64;
        let mut corrupt = false;

        if path.exists() {
            let mut data = Vec::new();
            File::open(path)?.read_to_end(&mut data)?;
            if data.len() >= MAGIC.len() && &data[..MAGIC.len()] == MAGIC {
                let mut pos = MAGIC.len();
                while pos + 4 <= data.len() {
                    let len = u32::from_le_bytes([data[pos], data[pos + 1], data[pos + 2], data[pos + 3]]) as usize;
                    if len > MAX_RECORD || pos + 4 + len > data.len() {
                        break; // torn tail
                    }
                    let Some(plain) = sealer.open(&data[pos + 4..pos + 4 + len]) else {
                        corrupt = true;
                        break;
                    };
                    if !apply(&mut items, &plain) {
                        corrupt = true;
                        break;
                    }
                    pos += 4 + len;
                    records += 1;
                    good_len = pos as u64;
                }
            } else if !data.is_empty() {
                corrupt = true;
            }
            if corrupt {
                // Keep the unreadable file for diagnostics and start clean.
                let _ = fs::rename(path, path.with_extension("corrupt"));
                items.clear();
                records = 0;
                good_len = MAGIC.len() as u64;
            }
        }

        if !path.exists() {
            let mut f = File::create(path)?;
            f.write_all(MAGIC)?;
            f.sync_all()?;
        }
        let file = OpenOptions::new().read(true).write(true).open(path)?;
        file.set_len(good_len)?; // drop a torn tail
        let mut j = Journal { path: path.to_path_buf(), file, items, records, max_items, sealer, recovered_from_corruption: corrupt };
        j.seek_end()?;
        Ok(j)
    }

    fn seek_end(&mut self) -> io::Result<()> {
        use std::io::Seek;
        self.file.seek(io::SeekFrom::End(0)).map(|_| ())
    }

    fn append(&mut self, op: u8, id: &str, payload: &[u8]) -> io::Result<()> {
        let mut plain = Vec::with_capacity(3 + id.len() + payload.len());
        plain.push(op);
        plain.extend_from_slice(&(id.len() as u16).to_le_bytes());
        plain.extend_from_slice(id.as_bytes());
        plain.extend_from_slice(payload);
        let sealed = self.sealer.seal(&plain);
        let mut rec = Vec::with_capacity(4 + sealed.len());
        rec.extend_from_slice(&(sealed.len() as u32).to_le_bytes());
        rec.extend_from_slice(&sealed);
        self.file.write_all(&rec)?;
        self.file.sync_data()?;
        self.records += 1;
        Ok(())
    }

    /// Insert or replace. New keys fail with `Full` at the queue limit.
    pub fn put(&mut self, id: &str, payload: &[u8]) -> Result<(), JournalError> {
        assert!(id.len() < u16::MAX as usize);
        if !self.items.contains_key(id) && self.items.len() >= self.max_items {
            return Err(JournalError::Full);
        }
        self.append(OP_PUT, id, payload)?;
        self.items.insert(id.to_string(), payload.to_vec());
        self.maybe_compact()?;
        Ok(())
    }

    /// Writes `id` in place of `old`: the new item reuses `old`'s slot, and
    /// `old` is removed only after `id` is durable. A crash in between leaves
    /// both, never neither.
    pub fn replace(&mut self, old: &str, id: &str, payload: &[u8]) -> Result<(), JournalError> {
        let freed = self.items.contains_key(old) as usize;
        if !self.items.contains_key(id) && self.items.len() - freed >= self.max_items {
            return Err(JournalError::Full);
        }
        self.append(OP_PUT, id, payload)?;
        self.items.insert(id.to_string(), payload.to_vec());
        self.remove(old)?;
        Ok(())
    }

    pub fn remove(&mut self, id: &str) -> io::Result<()> {
        if self.items.remove(id).is_some() {
            self.append(OP_REMOVE, id, &[])?;
            self.maybe_compact()?;
        }
        Ok(())
    }

    pub fn get(&self, id: &str) -> Option<&[u8]> {
        self.items.get(id).map(Vec::as_slice)
    }

    pub fn with_prefix(&self, prefix: &str) -> Vec<(String, Vec<u8>)> {
        self.items.range(prefix.to_string()..).take_while(|(k, _)| k.starts_with(prefix)).map(|(k, v)| (k.clone(), v.clone())).collect()
    }

    pub fn len(&self) -> usize {
        self.items.len()
    }

    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }

    pub fn set_max_items(&mut self, max: usize) {
        self.max_items = max.max(1);
    }

    fn maybe_compact(&mut self) -> io::Result<()> {
        if self.records > 64 && self.records > self.items.len() * 2 + 32 {
            self.compact()?;
        }
        Ok(())
    }

    /// Rewrites only live items: write temp, fsync, atomic rename.
    pub fn compact(&mut self) -> io::Result<()> {
        let tmp = self.path.with_extension("compact");
        {
            let mut f = File::create(&tmp)?;
            f.write_all(MAGIC)?;
            for (id, payload) in &self.items {
                let mut plain = vec![OP_PUT];
                plain.extend_from_slice(&(id.len() as u16).to_le_bytes());
                plain.extend_from_slice(id.as_bytes());
                plain.extend_from_slice(payload);
                let sealed = self.sealer.seal(&plain);
                f.write_all(&(sealed.len() as u32).to_le_bytes())?;
                f.write_all(&sealed)?;
            }
            f.sync_all()?;
        }
        fs::rename(&tmp, &self.path)?;
        self.file = OpenOptions::new().read(true).write(true).open(&self.path)?;
        self.seek_end()?;
        self.records = self.items.len();
        Ok(())
    }
}

fn apply(items: &mut BTreeMap<String, Vec<u8>>, plain: &[u8]) -> bool {
    if plain.len() < 3 {
        return false;
    }
    let id_len = u16::from_le_bytes([plain[1], plain[2]]) as usize;
    if plain.len() < 3 + id_len {
        return false;
    }
    let Ok(id) = std::str::from_utf8(&plain[3..3 + id_len]) else { return false };
    match plain[0] {
        OP_PUT => {
            items.insert(id.to_string(), plain[3 + id_len..].to_vec());
            true
        }
        OP_REMOVE => {
            items.remove(id);
            true
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("tfbq-test-{}-{}", std::process::id(), name));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir.join("queue.bin")
    }

    /// XOR "cipher" that also rejects tampered data via a checksum byte, to
    /// exercise the sealing path without crypto crates.
    struct Xor(u8);
    impl Sealer for Xor {
        fn seal(&self, p: &[u8]) -> Vec<u8> {
            let mut v: Vec<u8> = p.iter().map(|b| b ^ self.0).collect();
            v.push(p.iter().fold(0u8, |a, b| a.wrapping_add(*b)));
            v
        }
        fn open(&self, s: &[u8]) -> Option<Vec<u8>> {
            let (body, sum) = s.split_at(s.len().checked_sub(1)?);
            let p: Vec<u8> = body.iter().map(|b| b ^ self.0).collect();
            (p.iter().fold(0u8, |a, b| a.wrapping_add(*b)) == sum[0]).then_some(p)
        }
    }

    #[test]
    fn survives_reopen() {
        let path = tmp("reopen");
        {
            let mut j = Journal::open(&path, Xor(7), 100).unwrap();
            j.put("job:1", b"print 10").unwrap();
            j.put("job:2", b"sync").unwrap();
            j.put("job:1", b"print 10 progress 4").unwrap();
            j.remove("job:2").unwrap();
        }
        let j = Journal::open(&path, Xor(7), 100).unwrap();
        assert_eq!(j.len(), 1);
        assert_eq!(j.get("job:1").unwrap(), b"print 10 progress 4");
        assert!(!j.recovered_from_corruption);
        // Nothing readable in plaintext on disk.
        let raw = fs::read(&path).unwrap();
        assert!(!raw.windows(8).any(|w| w == b"print 10"));
    }

    #[test]
    fn torn_tail_is_dropped() {
        let path = tmp("torn");
        {
            let mut j = Journal::open(&path, NoSeal, 100).unwrap();
            j.put("a", b"1").unwrap();
            j.put("b", b"2").unwrap();
        }
        // Simulate a power cut halfway through a third record.
        let mut f = OpenOptions::new().append(true).open(&path).unwrap();
        f.write_all(&[200, 0, 0, 0, 1, 2, 3]).unwrap();
        drop(f);
        let mut j = Journal::open(&path, NoSeal, 100).unwrap();
        assert_eq!(j.len(), 2);
        j.put("c", b"3").unwrap();
        let j = Journal::open(&path, NoSeal, 100).unwrap();
        assert_eq!(j.with_prefix("").len(), 3);
    }

    #[test]
    fn wrong_key_quarantines_file() {
        let path = tmp("key");
        {
            let mut j = Journal::open(&path, Xor(1), 100).unwrap();
            j.put("a", b"secret").unwrap();
        }
        let j = Journal::open(&path, Xor(2), 100).unwrap();
        assert!(j.recovered_from_corruption);
        assert!(j.is_empty());
        assert!(path.with_extension("corrupt").exists());
    }

    #[test]
    fn limit_and_prefix() {
        let path = tmp("limit");
        let mut j = Journal::open(&path, NoSeal, 2).unwrap();
        j.put("job:a", b"").unwrap();
        j.put("report:a:1", b"").unwrap();
        assert!(matches!(j.put("job:b", b""), Err(JournalError::Full)));
        j.put("job:a", b"update ok").unwrap(); // updates are always allowed
        assert_eq!(j.with_prefix("job:").len(), 1);
        assert_eq!(j.with_prefix("report:").len(), 1);
    }

    #[test]
    fn compaction_keeps_live_items() {
        let path = tmp("compact");
        let mut j = Journal::open(&path, Xor(9), 1000).unwrap();
        for i in 0..200 {
            j.put(&format!("k{}", i % 5), format!("v{i}").as_bytes()).unwrap();
        }
        let size = fs::metadata(&path).unwrap().len();
        assert!(size < 2000, "compacted, got {size} bytes");
        drop(j);
        let j = Journal::open(&path, Xor(9), 1000).unwrap();
        assert_eq!(j.len(), 5);
        assert_eq!(j.get("k4").unwrap(), b"v199");
    }
}
