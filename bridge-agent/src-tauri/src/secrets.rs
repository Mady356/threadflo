//! Secrets in the operating system's credential store (Windows Credential
//! Manager, macOS Keychain, Secret Service on Linux). Nothing secret is
//! written to Bridge's own files.

use anyhow::{Context, Result};
use rand::RngCore;

const SERVICE: &str = "in.threadflo.bridge";

fn entry(name: &str) -> Result<keyring::Entry> {
    keyring::Entry::new(SERVICE, name).context("opening the system keychain")
}

fn device_account(scope: Option<&str>, device_id: &str) -> String {
    match scope {
        Some(scope) => format!("device:{scope}:{device_id}"),
        None => format!("device:{device_id}"),
    }
}

pub fn device_secret(scope: Option<&str>, device_id: &str) -> Result<Option<String>> {
    match entry(&device_account(scope, device_id))?.get_password() {
        Ok(s) => Ok(Some(s)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e).context("reading the device secret"),
    }
}

pub fn store_device_secret(scope: Option<&str>, device_id: &str, secret: &str) -> Result<()> {
    entry(&device_account(scope, device_id))?.set_password(secret).context("saving the device secret")
}

pub fn forget_device(scope: Option<&str>, device_id: &str) {
    if let Ok(e) = entry(&device_account(scope, device_id)) {
        let _ = e.delete_credential();
    }
}

/// 256-bit key for this origin's local queue. Production keeps the historical account.
pub fn queue_key(scope: Option<&str>) -> Result<[u8; 32]> {
    let e = entry(match scope { Some(scope) => format!("queue-key:{scope}"), None => "queue-key".into() }.as_str())?;
    match e.get_password() {
        Ok(hex) => return decode_hex32(&hex).context("invalid queue key; preserve existing encrypted journal and repair secure storage"),
        Err(keyring::Error::NoEntry) => {},
        Err(error) => return Err(error).context("queue key unavailable; refusing to replace it"),
    }
    let mut key = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut key);
    e.set_password(&key.iter().map(|b| format!("{b:02x}")).collect::<String>()).context("saving the queue key")?;
    Ok(key)
}

fn decode_hex32(s: &str) -> Option<[u8; 32]> {
    if s.len() != 64 {
        return None;
    }
    let mut out = [0u8; 32];
    for (i, chunk) in s.as_bytes().chunks(2).enumerate() {
        out[i] = u8::from_str_radix(std::str::from_utf8(chunk).ok()?, 16).ok()?;
    }
    Some(out)
}
