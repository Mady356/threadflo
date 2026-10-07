//! The agent only talks to Threadflo over HTTPS and, for ERP work, to loopback
//! or private-network addresses that the cloud configuration lists for this
//! computer. This mirrors `isPrivateHost` in lib/bridge/security.ts and is
//! enforced here independently, so a compromised cloud account cannot turn a
//! shop PC into a proxy onto the internet.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

pub fn is_private_host(host: &str) -> bool {
    let h = host.trim().trim_start_matches('[').trim_end_matches(']').to_ascii_lowercase();
    if h == "localhost" {
        return true;
    }
    match h.parse::<IpAddr>() {
        Ok(IpAddr::V4(ip)) => is_private_v4(ip),
        Ok(IpAddr::V6(ip)) => is_private_v6(ip),
        // Single-label LAN names like "WAREHOUSE-PC" resolve on the local network only.
        Err(_) => !h.is_empty() && h.len() <= 63 && h.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'),
    }
}

fn is_private_v4(ip: Ipv4Addr) -> bool {
    ip.is_loopback() || ip.is_private() || ip.is_link_local()
}

fn is_private_v6(ip: Ipv6Addr) -> bool {
    ip.is_loopback() || (ip.segments()[0] & 0xfe00) == 0xfc00 || (ip.segments()[0] & 0xffc0) == 0xfe80
}

/// A target is allowed when it is private AND the cloud listed it for this device.
pub fn target_allowed(host: &str, port: u16, allowlist: &[(String, u16)]) -> bool {
    if !is_private_host(host) || port == 0 {
        return false;
    }
    let h = host.to_ascii_lowercase();
    let loopback = |x: &str| x == "localhost" || x == "127.0.0.1" || x == "::1";
    allowlist.iter().any(|(ah, ap)| {
        let ah = ah.to_ascii_lowercase();
        *ap == port && (ah == h || (loopback(&ah) && loopback(&h)))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn private_hosts() {
        for ok in ["127.0.0.1", "localhost", "192.168.1.50", "10.0.0.2", "172.16.4.4", "WAREHOUSE-PC", "::1", "fd00::1"] {
            assert!(is_private_host(ok), "{ok}");
        }
        for bad in ["8.8.8.8", "evil.example.com", "172.32.0.1", "1.1.1.1", "", "2001:4860::1"] {
            assert!(!is_private_host(bad), "{bad}");
        }
    }

    #[test]
    fn allowlist_required() {
        let list = vec![("127.0.0.1".to_string(), 9000u16)];
        assert!(target_allowed("localhost", 9000, &list));
        assert!(target_allowed("127.0.0.1", 9000, &list));
        assert!(!target_allowed("127.0.0.1", 9001, &list));
        assert!(!target_allowed("192.168.1.5", 9000, &list));
        assert!(!target_allowed("8.8.8.8", 9000, &[("8.8.8.8".into(), 9000)]));
    }
}
