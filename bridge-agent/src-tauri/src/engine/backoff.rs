//! Exponential backoff with deterministic jitter for reconnecting to Threadflo.

use std::time::Duration;

/// Delay before attempt `n` (0-based): 1s, 2s, 4s … capped at `max`, plus up to
/// 20% jitter derived from `seed` so many shop PCs don't reconnect in lockstep.
pub fn delay(attempt: u32, max: Duration, seed: u64) -> Duration {
    let base_ms: u64 = 1000u64.saturating_mul(1u64 << attempt.min(16));
    let capped = base_ms.min(max.as_millis() as u64);
    let jitter = if capped == 0 { 0 } else { splitmix(seed ^ attempt as u64) % (capped / 5 + 1) };
    Duration::from_millis(capped + jitter)
}

fn splitmix(mut x: u64) -> u64 {
    x = x.wrapping_add(0x9E37_79B9_7F4A_7C15);
    x = (x ^ (x >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    x = (x ^ (x >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    x ^ (x >> 31)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grows_and_caps() {
        let max = Duration::from_secs(60);
        let a = delay(0, max, 7).as_millis();
        let b = delay(3, max, 7).as_millis();
        let c = delay(30, max, 7).as_millis();
        assert!((1000..=1200).contains(&a));
        assert!((8000..=9600).contains(&b));
        assert!((60_000..=72_000).contains(&c));
    }

    #[test]
    fn jitter_differs_by_seed() {
        let max = Duration::from_secs(60);
        let set: std::collections::HashSet<u128> = (0..20).map(|s| delay(5, max, s).as_millis()).collect();
        assert!(set.len() > 5);
    }
}
