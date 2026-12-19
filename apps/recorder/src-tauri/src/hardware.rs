// The speech model a new install starts with, from the Mac it is on: nobody should have to know what a model is. Only
// the first setup asks; whoever already has a model keeps it, and Settings → Advanced has the whole list.
//
// What the rule rests on (the README's measurement, a 16.5 min call on an Apple Silicon Mac, and the notes in
// engine/src/models.rs): Whisper Large v3 Turbo took 74 s and Parakeet v3 5.6 s, and they agreed on 88% of the words.
// Whisper reads Portuguese best and cleans up what was said, so it is the choice where it fits. It runs on the GPU, and
// also during the call (the live draft), next to the call's own video; Parakeet runs on the Neural Engine and leaves
// the GPU alone. So the Macs with the smallest GPUs (the plain M1 and M2) or 8 GB of memory start with Parakeet. The
// line between them is a judgement: those Macs weren't measured one by one.

pub struct Mac {
    /// "Apple M1", "Apple M4 Pro"
    pub chip: String,
    pub memory_gb: u64,
}

pub fn this_mac() -> Mac {
    let read = |name: &str| {
        let out = std::process::Command::new("/usr/sbin/sysctl").args(["-n", name]).output().ok()?;
        Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
    };
    Mac { chip: read("machdep.cpu.brand_string").unwrap_or_default(), memory_gb: read("hw.memsize").and_then(|b| b.parse::<u64>().ok()).unwrap_or(0) >> 30 }
}

/// A model's id (engine/src/models.rs).
pub fn best(mac: &Mac) -> &'static str {
    let words: Vec<&str> = mac.chip.split_whitespace().collect();
    let bigger = words.iter().any(|w| matches!(*w, "Pro" | "Max" | "Ultra"));
    let generation = words.iter().find_map(|w| w.strip_prefix('M')?.parse::<u32>().ok());
    let small_gpu = !bigger && matches!(generation, Some(1 | 2));
    if mac.memory_gb >= 16 && !small_gpu { "whisper" } else { "parakeet" }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_model_follows_the_mac() {
        for (chip, memory_gb, want) in [
            ("Apple M1", 8, "parakeet"),
            ("Apple M1", 16, "parakeet"),
            ("Apple M2", 24, "parakeet"),
            ("Apple M3", 8, "parakeet"),
            ("Apple M4", 16, "whisper"),
            ("Apple M1 Pro", 16, "whisper"),
            ("Apple M2 Max", 64, "whisper"),
            ("Apple M4 Pro (Virtual)", 8, "parakeet"),
            ("Apple M11", 16, "whisper"),
            // A chip that doesn't exist yet, or one that couldn't be read: the memory decides.
            ("Apple X1", 32, "whisper"),
            ("", 0, "parakeet"),
        ] {
            assert_eq!(best(&Mac { chip: chip.into(), memory_gb }), want, "{chip}, {memory_gb} GB");
        }
    }
}
