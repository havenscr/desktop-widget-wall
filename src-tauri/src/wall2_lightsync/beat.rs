//! Beat (kick) detection from the low bands of the audio frame: a port of `wall/src/audio/beat.ts`
//! with the same constants and the same rules. `tests/fixtures/beat-frames.json` is read by both
//! detectors, so a change to one that the other does not follow fails a test on each side.
//!
//! Bands arrive normalised to 0..1 over -70 to -10 dB. The low 12 are summed into one power level in
//! dB; an onset is a frame that rises above the previous one and clears the median of the last second
//! plus `ONSET_DB`; it counts once the next `CONFIRM_FRAMES` frames stay `HOLD_DB` above that median.
//! Beats are at least `MIN_BEAT_GAP_MS - BEAT_GAP_TOLERANCE_MS` apart and never more than three in any
//! second, on both the source clock (`now`) and the arrival clock (`arrival`).
//!
//! The tempo lock adds beats a loud sustained bass bed hides. It reads its own signal, the kick band
//! (`KICK_BAND_LO` to `KICK_BAND_HI`, one FFT bin: 94 Hz at 48 kHz, 86 Hz at 44.1 kHz) over its own running
//! median: rising kick band frames `TEMPO_RING_DB` over that median, within `TEMPO_KICK_SHARE_DB` of the broad
//! low level and `TEMPO_KICK_FLOOR_DB` over the band's floor, are kept as candidates (weight capped at
//! `TEMPO_KICK_CAP_DB`), the period comes from their weighted interval histogram refined on the phase circle, and
//! a kick band rise of `TEMPO_CAND_DB` under the onset bar becomes a beat when the lock is confident and the
//! candidate sits on the learned pattern (see the long comment in `beat.ts`, which this follows step for step).
//! The sub band (`SUB_BAND_LO` to `SUB_BAND_HI`, bin 1, where an 808 kick's body sits) feeds the same ring, but a
//! rising sub band frame `TEMPO_RING_DB` over its median becomes a candidate only once the next
//! `TEMPO_SUB_HOLD_FRAMES` frames each hold `TEMPO_SUB_HOLD_DB` over it, and a sub band rise is placed as a weak
//! beat only when the broad level rises `TEMPO_SUB_WEAK_RISE_DB` in the same frame and then holds as a candidate does.

pub(crate) const BEAT_BANDS: usize = 12;
pub(crate) const BASS_BANDS: usize = 6;
pub(crate) const MIN_BEAT_GAP_MS: f64 = 340.0;
pub(crate) const BEAT_GAP_TOLERANCE_MS: f64 = 66.0;
pub(crate) const CALM_WINDOW_MS: f64 = 1000.0;
pub(crate) const CALM_MAX_BEATS: usize = 3;
pub(crate) const MEDIAN_WINDOW_MS: f64 = 1000.0;
pub(crate) const ONSET_DB: f64 = 7.0;
pub(crate) const HOLD_DB: f64 = 4.0;
pub(crate) const CONFIRM_FRAMES: u32 = 2;
pub(crate) const WARMUP_FRAMES: usize = 10;
pub(crate) const GAP_RESET_MS: f64 = 500.0;
pub(crate) const BEAT_HISTORY: usize = 8;

pub(crate) const SUB_BAND_LO: usize = 0;
pub(crate) const SUB_BAND_HI: usize = 5;
pub(crate) const TEMPO_SUB_HOLD_DB: f64 = 3.0;
pub(crate) const TEMPO_SUB_HOLD_FRAMES: u32 = 2;
pub(crate) const TEMPO_SUB_WEAK_RISE_DB: f64 = 4.0;
pub(crate) const KICK_BAND_LO: usize = 6;
pub(crate) const KICK_BAND_HI: usize = 7;
pub(crate) const TEMPO_RING_DB: f64 = 5.5;
pub(crate) const TEMPO_KICK_SHARE_DB: f64 = 8.0;
pub(crate) const TEMPO_KICK_FLOOR_DB: f64 = 12.0;
pub(crate) const TEMPO_KICK_CAP_DB: f64 = 12.0;
pub(crate) const TEMPO_CAND_DB: f64 = 3.0;
pub(crate) const TEMPO_HORIZON_MS: f64 = 10000.0;
pub(crate) const TEMPO_MIN_PERIOD_MS: f64 = 300.0;
pub(crate) const TEMPO_MAX_PERIOD_MS: f64 = 2000.0;
pub(crate) const TEMPO_TOL_MS: f64 = 60.0;
pub(crate) const TEMPO_MERGE_MS: f64 = 100.0;
pub(crate) const TEMPO_FINE_SPAN: f64 = 0.03;
pub(crate) const TEMPO_HOLD_BIAS: f64 = 1.0;
pub(crate) const TEMPO_HOLD_SPAN: f64 = 0.01;
pub(crate) const TEMPO_MIN_Z: f64 = 6.0;
pub(crate) const TEMPO_RESTART_ECHOES: u32 = 2;
pub(crate) const TEMPO_FAST_Z: f64 = 3.0;
pub(crate) const TEMPO_MIN_R: f64 = 0.35;
pub(crate) const TEMPO_MIN_CANDIDATES: usize = 4;
pub(crate) const TEMPO_PEAK_FLAT: f64 = 2.5;
pub(crate) const TEMPO_SLOT_SHARE: f64 = 0.6;
pub(crate) const TEMPO_CONFIRM_FRAMES: u32 = 1;
pub(crate) const TEMPO_HOLD_DB: f64 = 1.0;
const TEMPO_SLOTS: usize = 48;
const TEMPO_BIN_MS: f64 = 10.0;
const TEMPO_BINS: usize = 201;
const PHASE_BINS: usize = 100;
const PHASE_MAX_REACH: isize = 12;
const TEMPO_PEAK_REACH: isize = 6;
const TEMPO_CORE_DIV: f64 = 5.0;

const BAND_DB_FLOOR: f64 = -70.0;
const BAND_DB_RANGE: f64 = 60.0;
const SLOTS: usize = 96;

pub(crate) struct BeatDetector {
    times: [f64; SLOTS],
    levels: [f64; SLOTS],
    k_levels: [f64; SLOTS],
    s_levels: [f64; SLOTS],
    window: [f64; SLOTS],
    scratch: [f64; SLOTS],
    head: usize,
    size: usize,
    prev_level: f64,
    prev_kick: f64,
    prev_sub: f64,
    /// A sub band onset waiting for its hold frames: time, rise, frames held.
    sub_at: Option<f64>,
    sub_above: f64,
    sub_held: u32,
    prev_at: f64,
    pending_at: Option<f64>,
    pending_held: u32,
    pending_weak: bool,
    /// The pending weak onset came from the sub band (its hold is checked there).
    pending_sub: bool,
    pending_fast: bool,
    c_times: [f64; TEMPO_SLOTS],
    c_above: [f64; TEMPO_SLOTS],
    c_head: usize,
    c_size: usize,
    hist: [f64; TEMPO_BINS + 7],
    phase: [f64; PHASE_BINS],
    period: f64,
    lock_z: f64,
    lock_r: f64,
    weak_beats: u64,
    arrivals: [f64; CALM_MAX_BEATS],
    stamps: [f64; BEAT_HISTORY],
    count: u64,
    last_beat_at: f64,
    bass: f64,
}

/// Median of the first `n` entries of `src`, sorted in `scratch`.
fn median(src: &[f64], n: usize, scratch: &mut [f64]) -> f64 {
    for i in 0..n {
        let v = src[i];
        let mut j = i as isize - 1;
        while j >= 0 && scratch[j as usize] > v {
            scratch[(j + 1) as usize] = scratch[j as usize];
            j -= 1;
        }
        scratch[(j + 1) as usize] = v;
    }
    if n % 2 == 1 { scratch[(n - 1) >> 1] } else { (scratch[n / 2 - 1] + scratch[n / 2]) / 2.0 }
}

impl BeatDetector {
    pub(crate) fn new() -> BeatDetector {
        BeatDetector {
            times: [0.0; SLOTS],
            levels: [0.0; SLOTS],
            k_levels: [0.0; SLOTS],
            s_levels: [0.0; SLOTS],
            window: [0.0; SLOTS],
            scratch: [0.0; SLOTS],
            head: 0,
            size: 0,
            prev_level: f64::NAN,
            prev_kick: f64::NAN,
            prev_sub: f64::NAN,
            sub_at: None,
            sub_above: 0.0,
            sub_held: 0,
            prev_at: f64::NEG_INFINITY,
            pending_at: None,
            pending_held: 0,
            pending_weak: false,
            pending_sub: false,
            pending_fast: false,
            c_times: [0.0; TEMPO_SLOTS],
            c_above: [0.0; TEMPO_SLOTS],
            c_head: 0,
            c_size: 0,
            hist: [0.0; TEMPO_BINS + 7],
            phase: [0.0; PHASE_BINS],
            period: f64::NAN,
            lock_z: 0.0,
            lock_r: 0.0,
            weak_beats: 0,
            arrivals: [f64::NEG_INFINITY; CALM_MAX_BEATS],
            stamps: [0.0; BEAT_HISTORY],
            count: 0,
            last_beat_at: f64::NEG_INFINITY,
            bass: 0.0,
        }
    }

    /// Forget the history (silence, a new device). The beat count and stamps stay.
    pub(crate) fn clear(&mut self) {
        self.head = 0;
        self.size = 0;
        self.prev_level = f64::NAN;
        self.prev_kick = f64::NAN;
        self.prev_sub = f64::NAN;
        self.sub_at = None;
        self.prev_at = f64::NEG_INFINITY;
        self.pending_at = None;
        self.pending_held = 0;
        self.pending_weak = false;
        self.pending_sub = false;
        self.pending_fast = false;
        self.bass = 0.0;
        self.c_head = 0;
        self.c_size = 0;
        self.period = f64::NAN;
        self.lock_z = 0.0;
        self.lock_r = 0.0;
    }

    /// Beats the tempo lock confirmed (tests).
    #[cfg(test)]
    pub(crate) fn weak_beats(&self) -> u64 {
        self.weak_beats
    }

    /// Candidates in the ring now, at most `TEMPO_SLOTS` (tests).
    #[cfg(test)]
    pub(crate) fn candidates(&self) -> usize {
        self.c_size
    }

    /// The tempo lock's period, Rayleigh statistic and resultant length (tests).
    #[cfg(test)]
    pub(crate) fn tempo(&self) -> (f64, f64, f64) {
        (self.period, self.lock_z, self.lock_r)
    }

    fn c_at(&self, i: usize) -> f64 {
        self.c_times[(self.c_head + i) % TEMPO_SLOTS]
    }

    fn c_w(&self, i: usize) -> f64 {
        self.c_above[(self.c_head + i) % TEMPO_SLOTS] - TEMPO_RING_DB + 1.0
    }

    /// Resultant length of the candidates' phases at period `p`, weighted.
    fn resultant(&self, p: f64) -> f64 {
        let mut re = 0.0;
        let mut im = 0.0;
        for i in 0..self.c_size {
            let ang = (2.0 * std::f64::consts::PI * self.c_at(i)) / p;
            let w = self.c_w(i);
            re += w * ang.cos();
            im += w * ang.sin();
        }
        (re * re + im * im).sqrt()
    }

    /// Best integer period within `span` of `around`: (period, resultant).
    fn fine(&self, around: f64, span: f64) -> (f64, f64) {
        let mut best_res = -1.0;
        let mut best_p = around;
        let lo = TEMPO_MIN_PERIOD_MS.max((around * (1.0 - span)).floor());
        let hi = TEMPO_MAX_PERIOD_MS.min((around * (1.0 + span)).ceil());
        let mut p = lo;
        while p <= hi {
            let res = self.resultant(p);
            if res > best_res {
                best_res = res;
                best_p = p;
            }
            p += 1.0;
        }
        (best_p, best_res)
    }

    /// Add a candidate (or merge it into the nearest within the merge window) and re-estimate the period.
    fn add_candidate(&mut self, now: f64, above: f64) {
        while self.c_size > 0 && self.c_times[self.c_head] < now - TEMPO_HORIZON_MS {
            self.c_head = (self.c_head + 1) % TEMPO_SLOTS;
            self.c_size -= 1;
        }
        let mut merged = false;
        // A held sub band onset arrives late, so it can be older than the newest candidate: find its place in time order.
        let mut at = self.c_size;
        while at > 0 && self.c_at(at - 1) > now {
            at -= 1;
        }
        // The nearest neighbour within the merge reach takes it in.
        let mut near = None;
        if at > 0 && now - self.c_at(at - 1) < TEMPO_MERGE_MS {
            near = Some(at - 1);
        }
        if at < self.c_size && self.c_at(at) - now < TEMPO_MERGE_MS && near.is_none_or(|n| self.c_at(at) - now < now - self.c_at(n)) {
            near = Some(at);
        }
        if let Some(near) = near {
            let slot = (self.c_head + near) % TEMPO_SLOTS;
            // The merged candidate keeps the time of the one already in the ring and the stronger rise (see `beat.ts`).
            if above <= self.c_above[slot] {
                return;
            }
            self.c_above[slot] = above;
            merged = true;
        } else {
            if self.c_size == TEMPO_SLOTS {
                // Full: the oldest goes, and a candidate older than all of them is that one.
                if at == 0 {
                    return;
                }
                self.c_head = (self.c_head + 1) % TEMPO_SLOTS;
                self.c_size -= 1;
                at -= 1;
            }
            // Shift the newer candidates one slot on and insert.
            for i in (at + 1..=self.c_size).rev() {
                self.c_times[(self.c_head + i) % TEMPO_SLOTS] = self.c_times[(self.c_head + i - 1) % TEMPO_SLOTS];
                self.c_above[(self.c_head + i) % TEMPO_SLOTS] = self.c_above[(self.c_head + i - 1) % TEMPO_SLOTS];
            }
            let slot = (self.c_head + at) % TEMPO_SLOTS;
            self.c_times[slot] = now;
            self.c_above[slot] = above;
            self.c_size += 1;
        }
        // Weighted histogram of every pair's interval.
        self.hist.fill(0.0);
        for i in 0..self.c_size {
            let ti = self.c_at(i);
            let wi = self.c_w(i);
            for j in (i + 1)..self.c_size {
                let d = self.c_at(j) - ti;
                // Half a bin of slack under the floor: a 300 ms kick on the 33 ms frame grid gives 297 ms pairs.
                if d < TEMPO_MIN_PERIOD_MS - TEMPO_BIN_MS / 2.0 {
                    continue;
                }
                if d > TEMPO_MAX_PERIOD_MS {
                    break;
                }
                self.hist[(d / TEMPO_BIN_MS).round() as usize] += wi * self.c_w(j);
            }
        }
        let mut best = 0.0;
        let mut best_bin: isize = -1;
        let mut b = (TEMPO_MIN_PERIOD_MS / TEMPO_BIN_MS) as isize;
        while b <= TEMPO_BINS as isize - 1 {
            let mut sum = 0.0;
            for k in -TEMPO_PEAK_REACH..=TEMPO_PEAK_REACH {
                if b + k >= 0 {
                    sum += self.hist[(b + k) as usize];
                }
            }
            if sum > best {
                best = sum;
                best_bin = b;
            }
            b += 1;
        }
        if best_bin < 0 {
            self.period = f64::NAN;
            self.lock_z = 0.0;
            self.lock_r = 0.0;
            return;
        }
        // Centre on the weighted mean of the bins under the peak (the windowed sum is flat across it).
        let mut cn = 0.0;
        let mut cd = 0.0;
        for k in -TEMPO_PEAK_REACH..=TEMPO_PEAK_REACH {
            let bin = best_bin + k;
            if bin < 0 {
                continue;
            }
            cn += self.hist[bin as usize] * bin as f64 * TEMPO_BIN_MS;
            cd += self.hist[bin as usize];
        }
        let p0 = if cd > 0.0 { cn / cd } else { best_bin as f64 * TEMPO_BIN_MS };
        let (mut np, mut nres) = self.fine(p0, TEMPO_FINE_SPAN);
        if self.period.is_finite() {
            let (hp, hres) = self.fine(self.period, TEMPO_HOLD_SPAN);
            if merged || hres * TEMPO_HOLD_BIAS >= nres {
                np = hp;
                nres = hres;
            }
        }
        self.period = np;
        let mut wsum = 0.0;
        let mut w2 = 0.0;
        for i in 0..self.c_size {
            let w = self.c_w(i);
            wsum += w;
            w2 += w * w;
        }
        self.lock_r = if wsum > 0.0 { nres / wsum } else { 0.0 };
        // Rayleigh statistic: effective candidate count times R squared (about 1 for random times).
        self.lock_z = if w2 > 0.0 { ((wsum * wsum) / w2) * self.lock_r * self.lock_r } else { 0.0 };
    }

    /// Whether `now` sits on a strong slot of the one-period pattern of the earlier candidates, on the predicted beat time.
    fn on_pattern(&mut self, now: f64) -> bool {
        self.phase.fill(0.0);
        let period = self.period;
        let bw = period / PHASE_BINS as f64;
        let mut total = 0.0;
        for i in 0..self.c_size {
            let c = self.c_at(i);
            if c >= now - 1.0 {
                continue;
            }
            let w = self.c_w(i);
            let idx = (((now - c) % period) / bw).floor();
            let idx = if idx > (PHASE_BINS - 1) as f64 { PHASE_BINS - 1 } else { idx as usize };
            self.phase[idx] += w;
            total += w;
        }
        if total <= 0.0 {
            return false;
        }
        let pb = PHASE_BINS as isize;
        let reach = ((TEMPO_TOL_MS / bw).round() as isize).min(PHASE_MAX_REACH).max(1);
        let mut best = 0.0;
        let mut best_bin: isize = 0;
        let mut here = 0.0;
        for b in 0..pb {
            let mut sum = 0.0;
            for k in -reach..=reach {
                sum += self.phase[((b + k + pb) % pb) as usize];
            }
            if sum > best {
                best = sum;
                best_bin = b;
            }
            if b == 0 {
                here = sum;
            }
        }
        let flat = (total * (2 * reach + 1) as f64) / PHASE_BINS as f64;
        if best < TEMPO_PEAK_FLAT * flat || here < TEMPO_SLOT_SHARE * best {
            return false;
        }
        // The predicted beat time is the heaviest narrow stretch of the best slot; now must be within the tolerance of it.
        let nr = ((reach as f64 / TEMPO_CORE_DIV).round() as isize).max(1);
        let mut nbest = -1.0;
        let mut nbin = best_bin;
        for c in -reach..=reach {
            let mut sum = 0.0;
            for k in -nr..=nr {
                sum += self.phase[((best_bin + c + k + pb * 2) % pb) as usize];
            }
            if sum > nbest {
                nbest = sum;
                nbin = best_bin + c;
            }
        }
        let mut mean = 0.0;
        let mut weight = 0.0;
        for k in -nr..=nr {
            let w = self.phase[((nbin + k + pb * 2) % pb) as usize];
            mean += w * k as f64;
            weight += w;
        }
        let mut off = ((nbin as f64 + 0.5 + if weight > 0.0 { mean / weight } else { 0.0 }) % PHASE_BINS as f64) * bw;
        if off > period / 2.0 {
            off -= period;
        }
        off.abs() <= TEMPO_TOL_MS
    }

    /// Whether an earlier candidate sits `k` periods before `now`, within the tolerance.
    fn echo_at(&self, now: f64, k: f64) -> bool {
        let want = now - k * self.period;
        for i in (0..self.c_size).rev() {
            let c = self.c_at(i);
            if c >= now - 1.0 {
                continue;
            }
            if (c - want).abs() <= TEMPO_TOL_MS {
                return true;
            }
            if c < want - TEMPO_TOL_MS {
                break;
            }
        }
        false
    }

    fn locked(&self, min_z: f64) -> bool {
        self.c_size >= TEMPO_MIN_CANDIDATES && self.lock_z >= min_z && self.lock_r >= TEMPO_MIN_R && self.period.is_finite()
    }

    /// Whether the lock has seen a beat within two periods (plus the tolerance) of `now`.
    fn fresh(&self, now: f64) -> bool {
        let since = now - self.last_beat_at;
        since >= 0.0 && since <= 2.0 * self.period + TEMPO_TOL_MS
    }

    /// A lock with no beat in the last two periods restarts only on a candidate with at least `TEMPO_RESTART_ECHOES` echoes of three.
    fn restarts(&self, now: f64) -> bool {
        u32::from(self.echo_at(now, 1.0)) + u32::from(self.echo_at(now, 2.0)) + u32::from(self.echo_at(now, 3.0)) >= TEMPO_RESTART_ECHOES
    }

    /// Whether a weak onset at `now` is a beat of the lock.
    fn tempo_beat(&mut self, now: f64) -> bool {
        if !self.locked(TEMPO_MIN_Z) || !self.on_pattern(now) {
            return false;
        }
        if !(self.echo_at(now, 1.0) || self.echo_at(now, 2.0)) {
            return false;
        }
        self.fresh(now) || self.restarts(now)
    }

    /// The plain low level of the newest frame, 0 to 1 (kept for the fixture and tests).
    #[cfg(test)]
    pub(crate) fn bass(&self) -> f64 {
        self.bass
    }

    /// Feed one frame of normalised bands (0 to 1) at source time `now` ms, which arrived at `arrival` ms
    /// on the real clock. When a beat was confirmed by this frame, the ms from its onset to now.
    pub(crate) fn push(&mut self, bands: &[f64], now: f64, arrival: f64) -> Option<f64> {
        if now < self.prev_at {
            // The clock ran backwards: every stored time is in the future, so beats would be refused until it catches up.
            self.clear();
            self.last_beat_at = f64::NEG_INFINITY;
            self.arrivals = [f64::NEG_INFINITY; CALM_MAX_BEATS];
            self.stamps = [f64::NEG_INFINITY; BEAT_HISTORY];
        } else if now - self.prev_at > GAP_RESET_MS {
            self.clear();
        }
        self.prev_at = now;

        let mut power = 0.0;
        let mut kpower = 0.0;
        let mut spower = 0.0;
        let mut bass = 0.0;
        let nb = BEAT_BANDS.min(bands.len());
        for (i, band) in bands.iter().take(nb).enumerate() {
            let v = if band.is_finite() { band.clamp(0.0, 1.0) } else { 0.0 };
            let p = 10f64.powf((BAND_DB_FLOOR + v * BAND_DB_RANGE) / 10.0);
            power += p;
            if (KICK_BAND_LO..=KICK_BAND_HI).contains(&i) {
                kpower += p;
            }
            if (SUB_BAND_LO..=SUB_BAND_HI).contains(&i) {
                spower += p;
            }
            if i < BASS_BANDS {
                bass += v;
            }
        }
        self.bass = if nb > 0 { bass / BASS_BANDS.min(nb) as f64 } else { 0.0 };
        let level = 10.0 * power.max(1e-12).log10();
        let kick = 10.0 * kpower.max(1e-12).log10();
        let sub = 10.0 * spower.max(1e-12).log10();

        while self.size > 0 && self.times[self.head] < now - MEDIAN_WINDOW_MS {
            self.head = (self.head + 1) % SLOTS;
            self.size -= 1;
        }
        for i in 0..self.size {
            self.window[i] = self.levels[(self.head + i) % SLOTS];
        }
        let base = if self.size > 0 { median(&self.window, self.size, &mut self.scratch) } else { level };
        let above = level - base;
        for i in 0..self.size {
            self.window[i] = self.k_levels[(self.head + i) % SLOTS];
        }
        let k_above = kick - if self.size > 0 { median(&self.window, self.size, &mut self.scratch) } else { kick };
        // A rising kick band frame that holds a real share of the low energy and sits clear of its floor.
        let k_floor = BAND_DB_FLOOR + 10.0 * ((KICK_BAND_HI - KICK_BAND_LO + 1) as f64).log10();
        let k_rise = kick > self.prev_kick && kick - level >= -TEMPO_KICK_SHARE_DB && kick >= k_floor + TEMPO_KICK_FLOOR_DB;
        for i in 0..self.size {
            self.window[i] = self.s_levels[(self.head + i) % SLOTS];
        }
        let s_above = sub - if self.size > 0 { median(&self.window, self.size, &mut self.scratch) } else { sub };
        // A rising sub band frame clear of its floor.
        let s_floor = BAND_DB_FLOOR + 10.0 * ((SUB_BAND_HI - SUB_BAND_LO + 1) as f64).log10();
        let s_rise = sub > self.prev_sub && sub >= s_floor + TEMPO_KICK_FLOOR_DB;
        let k_weak = k_above >= TEMPO_CAND_DB && k_rise;
        let s_weak = s_above >= TEMPO_CAND_DB && s_rise && level - self.prev_level >= TEMPO_SUB_WEAK_RISE_DB;

        let mut beat = None;
        // A sub band weak onset holds as a sub band candidate must (two frames at 3 dB), so a short bump never places a beat.
        let need_held = if self.pending_weak && self.pending_sub {
            TEMPO_SUB_HOLD_FRAMES
        } else if self.pending_weak {
            TEMPO_CONFIRM_FRAMES
        } else if self.pending_fast {
            1
        } else {
            CONFIRM_FRAMES
        };
        if let Some(pending_at) = self.pending_at {
            let held = if self.pending_weak {
                if self.pending_sub {
                    s_above >= TEMPO_SUB_HOLD_DB
                } else {
                    k_above >= TEMPO_HOLD_DB
                }
            } else {
                above >= HOLD_DB
            };
            if held {
                self.pending_held += 1;
                if self.pending_held >= need_held
                    && (arrival - self.arrivals[CALM_MAX_BEATS - 1] < MIN_BEAT_GAP_MS - BEAT_GAP_TOLERANCE_MS || arrival - self.arrivals[0] < CALM_WINDOW_MS)
                {
                    // Too soon after the last beat on the real clock: refused.
                    self.pending_at = None;
                } else if self.pending_held >= need_held {
                    if self.pending_weak {
                        self.weak_beats += 1;
                    }
                    self.count += 1;
                    self.last_beat_at = pending_at;
                    for i in 1..CALM_MAX_BEATS {
                        self.arrivals[i - 1] = self.arrivals[i];
                    }
                    self.arrivals[CALM_MAX_BEATS - 1] = arrival;
                    for i in 1..BEAT_HISTORY {
                        self.stamps[i - 1] = self.stamps[i];
                    }
                    self.stamps[BEAT_HISTORY - 1] = pending_at;
                    self.pending_at = None;
                    beat = Some(now - pending_at);
                }
            } else {
                self.pending_at = None;
            }
        } else if self.size >= WARMUP_FRAMES
            && above >= ONSET_DB
            && level > self.prev_level
            && now - self.last_beat_at >= MIN_BEAT_GAP_MS - BEAT_GAP_TOLERANCE_MS
            && (self.count < CALM_MAX_BEATS as u64 || now - self.stamps[BEAT_HISTORY - CALM_MAX_BEATS] >= CALM_WINDOW_MS)
        {
            self.pending_at = Some(now);
            self.pending_held = 0;
            self.pending_weak = false;
            self.pending_sub = false;
            self.pending_fast = self.locked(TEMPO_FAST_Z) && self.on_pattern(now) && (self.fresh(now) || (self.restarts(now) && (self.last_beat_at == f64::NEG_INFINITY || self.locked(TEMPO_MIN_Z))));
        } else if self.size >= WARMUP_FRAMES
            && (k_weak || s_weak)
            && now - self.last_beat_at >= MIN_BEAT_GAP_MS - BEAT_GAP_TOLERANCE_MS
            && (self.count < CALM_MAX_BEATS as u64 || now - self.stamps[BEAT_HISTORY - CALM_MAX_BEATS] >= CALM_WINDOW_MS)
            && self.tempo_beat(now)
        {
            self.pending_at = Some(now);
            self.pending_held = 0;
            self.pending_weak = true;
            self.pending_sub = !k_weak;
            self.pending_fast = false;
        }
        if let Some(sub_at) = self.sub_at {
            // A held sub band onset enters the ring at its own time (a candidate added since then within the merge reach takes it in).
            if s_above < TEMPO_SUB_HOLD_DB {
                self.sub_at = None;
            } else {
                self.sub_held += 1;
                if self.sub_held >= TEMPO_SUB_HOLD_FRAMES {
                    self.add_candidate(sub_at, self.sub_above);
                    self.sub_at = None;
                }
            }
        }
        if self.size >= WARMUP_FRAMES && k_above >= TEMPO_RING_DB && k_rise {
            self.add_candidate(now, k_above.min(TEMPO_KICK_CAP_DB));
        }
        if self.size >= WARMUP_FRAMES && self.sub_at.is_none() && s_above >= TEMPO_RING_DB && s_rise {
            self.sub_at = Some(now);
            self.sub_above = s_above.min(TEMPO_KICK_CAP_DB);
            self.sub_held = 0;
        }

        self.prev_level = level;
        self.prev_kick = kick;
        self.prev_sub = sub;
        if self.size == SLOTS {
            self.head = (self.head + 1) % SLOTS;
            self.size -= 1;
        }
        let tail = (self.head + self.size) % SLOTS;
        self.times[tail] = now;
        self.levels[tail] = level;
        self.k_levels[tail] = kick;
        self.s_levels[tail] = sub;
        self.size += 1;
        beat
    }
}

/// Band bytes (0..255 over -70..-10 dB) as the 0..1 the detector takes. An empty frame (silence) is all zeros.
pub(crate) fn unit_bands(bytes: &[u8]) -> [f64; 32] {
    let mut out = [0.0; 32];
    for (o, b) in out.iter_mut().zip(bytes) {
        *o = f64::from(*b) / 255.0;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const FIXTURE: &str = include_str!("../../tests/fixtures/beat-frames.json");

    fn run(frames: &[Vec<f64>], frame_ms: f64) -> Vec<usize> {
        let mut d = BeatDetector::new();
        let mut beats = Vec::new();
        for (i, f) in frames.iter().enumerate() {
            let t = i as f64 * frame_ms;
            if d.push(f, t, t).is_some() {
                beats.push(i);
            }
        }
        beats
    }

    /// The same file the web detector's test reads: both must find exactly these beat frames.
    #[test]
    fn beat_fixture_parity() {
        let v: serde_json::Value = serde_json::from_str(&FIXTURE.replace("\r\n", "\n")).unwrap();
        assert_eq!(v["bands"].as_u64(), Some(BEAT_BANDS as u64));
        let cases = v["cases"].as_array().unwrap();
        assert!(cases.len() >= 5);
        for c in cases {
            let frame_ms = c["frameMs"].as_f64().unwrap();
            let frames: Vec<Vec<f64>> = c["frames"].as_array().unwrap().iter().map(|f| f.as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect()).collect();
            let want: Vec<usize> = c["beats"].as_array().unwrap().iter().map(|x| x.as_u64().unwrap() as usize).collect();
            assert_eq!(run(&frames, frame_ms), want, "{}", c["name"]);
        }
    }

    /// The tempo lock fires on the soft kick fixture and finds its 600 ms period.
    #[test]
    fn the_tempo_lock_finds_a_soft_kick_the_onset_bar_misses() {
        let v: serde_json::Value = serde_json::from_str(&FIXTURE.replace("\r\n", "\n")).unwrap();
        let c = v["cases"].as_array().unwrap().iter().find(|c| c["name"].as_str().unwrap().starts_with("soft kick")).unwrap();
        let frames: Vec<Vec<f64>> = c["frames"].as_array().unwrap().iter().map(|f| f.as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect()).collect();
        let mut d = BeatDetector::new();
        for (i, f) in frames.iter().enumerate() {
            let t = i as f64 * c["frameMs"].as_f64().unwrap();
            d.push(f, t, t);
        }
        assert!(d.weak_beats() >= 10, "weak beats {}", d.weak_beats());
        let (period, z, r) = d.tempo();
        assert_eq!(period, 600.0);
        assert!(z > 6.0 && r > 0.35);
    }

    #[test]
    fn silence_gives_no_beat_and_zero_bass() {
        let mut d = BeatDetector::new();
        for i in 0..60 {
            assert!(d.push(&[0.0; 32], f64::from(i) * 33.0, f64::from(i) * 33.0).is_none());
        }
        assert_eq!(d.bass(), 0.0);
    }

    #[test]
    fn a_gap_in_frames_starts_afresh() {
        let mut d = BeatDetector::new();
        for i in 0..20 {
            d.push(&[0.3; 12], f64::from(i) * 33.0, f64::from(i) * 33.0);
        }
        assert!(d.size > 0);
        d.push(&[0.9; 12], 5000.0, 5000.0);
        assert_eq!(d.size, 1, "history restarted by the 500 ms gap");
    }

    #[test]
    fn unit_bands_scales_bytes_and_pads_silence() {
        let u = unit_bands(&[255, 0, 51]);
        assert_eq!((u[0], u[1]), (1.0, 0.0));
        assert!((u[2] - 0.2).abs() < 1e-12);
        assert!(unit_bands(&[]).iter().all(|v| *v == 0.0));
    }

    /// A band frame `db` over the 0.3 floor, as the web test's short-body hits use.
    fn level(db: f64) -> Vec<f64> {
        vec![0.3 + db / 60.0; 32]
    }

    const FRAME_MS: f64 = 33.333333333333336;

    /// 12 floor frames, then `reps` hits every 15 frames (120 BPM) that read 8.1, 6.8 and 0.8 dB over the floor.
    fn short_hits(reps: usize) -> Vec<Vec<f64>> {
        let mut out: Vec<Vec<f64>> = (0..12).map(|_| level(0.0)).collect();
        for _ in 0..reps {
            for f in 0..15 {
                out.push(level([8.1, 6.8, 0.8].get(f).copied().unwrap_or(0.0)));
            }
        }
        out
    }

    fn feed(d: &mut BeatDetector, frames: &[Vec<f64>], first: usize) -> Vec<usize> {
        let mut beats = Vec::new();
        for (i, f) in frames.iter().enumerate() {
            let t = (first + i) as f64 * FRAME_MS;
            if d.push(f, t, t).is_some() {
                beats.push(first + i);
            }
        }
        beats
    }

    /// On a locked grid a short transient confirms after one hold frame; a stale lock (ten seconds of bed, no beat in two periods) needs two.
    #[test]
    fn fast_confirm_needs_a_fresh_or_restarting_lock() {
        let lead = short_hits(24);
        let tail = vec![level(8.1), level(6.8), level(0.8), level(0.0), level(0.0)];
        let mut fast = BeatDetector::new();
        feed(&mut fast, &lead, 0);
        assert!(fast.locked(TEMPO_FAST_Z));
        let n = lead.len();
        assert_eq!(feed(&mut fast, &tail, n), vec![n + 1], "one hold frame confirms on the old grid");
        let mut stale = BeatDetector::new();
        feed(&mut stale, &lead, 0);
        let bed: Vec<Vec<f64>> = (0..300).map(|_| level(0.0)).collect();
        feed(&mut stale, &bed, n);
        assert!(stale.locked(TEMPO_FAST_Z));
        assert!(!stale.fresh((n + 300) as f64 * FRAME_MS));
        assert!(feed(&mut stale, &tail, n + 300).is_empty(), "two hold frames are needed and the second drops under the hold");
    }

    /// A lapsed lock restarts on two echoes of three, not on one.
    #[test]
    fn a_lapsed_lock_restarts_on_two_echoes_of_three() {
        let mut d = BeatDetector::new();
        d.period = 500.0;
        d.c_head = 0;
        d.c_size = 2;
        d.c_times[0] = 1000.0;
        d.c_times[1] = 1500.0;
        d.c_above[0] = 8.0;
        d.c_above[1] = 8.0;
        // At 2000: one period back is 1500, two back is 1000, three back is 500 (none).
        assert!(d.restarts(2000.0));
        d.c_size = 1;
        assert!(!d.restarts(2000.0), "only the two-periods-back echo");
    }

    /// Frames of floor with `ev` (start frame, dB values) written over them, fed at the 33 ms grid; returns the beat frames and the lock.
    fn edge(frames_len: usize, ev: &[(usize, Vec<f64>)]) -> (Vec<usize>, (f64, f64, f64)) {
        let mut frames: Vec<Vec<f64>> = (0..frames_len).map(|_| level(0.0)).collect();
        for (at, dbs) in ev {
            for (j, db) in dbs.iter().enumerate() {
                frames[at + j] = level(*db);
            }
        }
        let mut d = BeatDetector::new();
        let beats = feed(&mut d, &frames, 0);
        (beats, d.tempo())
    }

    /// Weak one frame 6.5 dB rises (over the 5.5 dB candidate bar, under the 7 dB onset bar) every 15 frames, then a short strong kick. A long first kick (12, 9, 6 dB) makes an earlier beat when `long`.
    /// `skip` lists weak rises, counted back from the kick, that are left out. Returns the beat frames, the kick frame and the lock.
    fn edge_case(weak: usize, long: bool, skip: &[usize]) -> (Vec<usize>, usize, (f64, f64, f64)) {
        let lead = 12;
        let mut ev: Vec<(usize, Vec<f64>)> = Vec::new();
        if long {
            ev.push((lead, vec![12.0, 9.0, 6.0]));
        }
        let start = usize::from(long);
        for k in start..start + weak {
            if !skip.contains(&(start + weak - k)) {
                ev.push((lead + 15 * k, vec![6.5]));
            }
        }
        let kick = lead + 15 * (start + weak);
        ev.push((kick, vec![8.1, 6.8, 0.8]));
        let (beats, tempo) = edge(kick + 6, &ev);
        (beats, kick, tempo)
    }

    #[test]
    fn restarts_a_lapsed_lock_on_a_strong_kick_with_two_echoes_and_not_with_one() {
        let (beats, kick, tempo) = edge_case(14, true, &[3]);
        assert!(tempo.1 > 6.0);
        assert_eq!(beats, vec![14, kick + 1]);
        let (beats, _, _) = edge_case(14, true, &[2, 3]);
        assert_eq!(beats, vec![14]);
    }

    /// Five weak rises: z about 5, over the fast bar (3) but under the full one (6). The last beat was long ago, so no fast confirm.
    #[test]
    fn a_lapsed_lock_needs_the_full_z_bar_to_restart() {
        let (beats, _, tempo) = edge_case(5, true, &[]);
        assert!(tempo.1 >= TEMPO_FAST_Z && tempo.1 < TEMPO_MIN_Z, "z {}", tempo.1);
        assert_eq!(beats, vec![14]);
    }

    #[test]
    fn the_first_lock_confirms_fast_at_the_fast_z_bar() {
        let (beats, kick, tempo) = edge_case(5, false, &[]);
        assert!(tempo.1 >= TEMPO_FAST_Z && tempo.1 < TEMPO_MIN_Z, "z {}", tempo.1);
        assert_eq!(beats, vec![kick + 1]);
    }

    /// Three weak 6.5 dB rises exactly 500 ms apart give z of exactly 3, the fast bar. Only the candidate count keeps that from a lock, so a
    /// short strong kick on the next slot still needs two hold frames, and its second drops: no beat, no weak beat.
    #[test]
    fn three_periodic_weak_candidates_do_not_lock() {
        let mut d = BeatDetector::new();
        let mut z = 0.0;
        let mut beats = 0;
        for i in 0..100usize {
            let t = i as f64 * 25.0;
            let db = match i {
                20 | 40 | 60 => 6.5,
                80 => 8.1,
                81 => 6.8,
                82 => 0.8,
                _ => 0.0,
            };
            if i == 79 {
                z = d.tempo().1;
            }
            if d.push(&level(db), t, t).is_some() {
                beats += 1;
            }
        }
        assert!(z >= 3.0, "z {z}");
        assert_eq!(beats, 0);
        assert_eq!(d.weak_beats(), 0);
    }

    /// A 6.5 dB rise every 9 frames and a 6 dB one 4 frames on: more candidates inside the 10 s horizon than the 48 slots,
    /// so the ring is full and evicts by count.
    #[test]
    fn the_candidate_ring_wraps_and_keeps_the_true_period() {
        let mut d = BeatDetector::new();
        let rise = |i: usize| i % 9 == 0 || i % 9 == 4;
        for i in 0..400usize {
            let t = i as f64 * FRAME_MS;
            let db = if i % 9 == 0 { 6.5 } else if i % 9 == 4 { 6.0 } else { 0.0 };
            d.push(&level(db), t, t);
        }
        let in_horizon = (12..400usize).filter(|&i| rise(i) && i as f64 * FRAME_MS >= 399.0 * FRAME_MS - TEMPO_HORIZON_MS).count();
        assert!(in_horizon > TEMPO_SLOTS, "{in_horizon}");
        assert_eq!(d.candidates(), TEMPO_SLOTS);
        assert!((d.tempo().0 - 300.0).abs() <= 3.0, "period {}", d.tempo().0);
    }

    /// Bands at `base`, the kick band (6 and 7) `kick` dB over it and the rest `rest` dB over it.
    fn kick_band(base: f64, kick: f64, rest: f64) -> Vec<f64> {
        let mut f = vec![base + rest / 60.0; 32];
        f[KICK_BAND_LO] = base + kick / 60.0;
        f[KICK_BAND_HI] = base + kick / 60.0;
        f
    }

    /// Twelve quiet frames, then `reps` one frame rises every 15 frames (500 ms); the detector after them.
    fn periodic_kick_band(reps: usize, quiet: &[f64], rise: &[f64], extra: Option<(usize, Vec<f64>)>) -> BeatDetector {
        let mut frames: Vec<Vec<f64>> = (0..12).map(|_| quiet.to_vec()).collect();
        for _ in 0..reps {
            for f in 0..15 {
                frames.push(if f == 0 { rise.to_vec() } else { quiet.to_vec() });
            }
        }
        if let Some((at, f)) = extra {
            frames[at] = f;
        }
        let mut d = BeatDetector::new();
        for (i, f) in frames.iter().enumerate() {
            let t = i as f64 * FRAME_MS;
            d.push(f, t, t);
        }
        d
    }

    #[test]
    fn a_kick_band_rise_needs_5_5_db_to_be_a_candidate() {
        assert_eq!(periodic_kick_band(24, &kick_band(0.3, 0.0, 0.0), &kick_band(0.3, 5.0, 5.0), None).candidates(), 0);
        let d = periodic_kick_band(24, &kick_band(0.3, 0.0, 0.0), &kick_band(0.3, 6.0, 6.0), None);
        assert!(d.candidates() > 10);
        assert!((d.tempo().0 - 500.0).abs() <= 3.0, "period {}", d.tempo().0);
    }

    /// The kick band rises 6.5 dB but the other bands sit 20 dB over it and rise with it: the share gate rejects every rise.
    #[test]
    fn the_share_gate_rejects_a_kick_band_left_under_a_rising_broad_level() {
        let d = periodic_kick_band(24, &kick_band(0.3, 0.0, 20.0), &kick_band(0.3, 6.5, 26.5), None);
        assert_eq!(d.candidates(), 0);
        assert!(d.tempo().0.is_nan());
        assert!(periodic_kick_band(24, &kick_band(0.3, 0.0, 0.0), &kick_band(0.3, 6.5, 6.5), None).candidates() > 10);
    }

    /// Everything at the -70 dB floor and the kick band rising 6.5 dB: under 12 dB over its floor, so no candidate.
    #[test]
    fn a_kick_band_near_its_floor_gives_no_candidate() {
        assert_eq!(periodic_kick_band(24, &kick_band(0.0, 0.0, 0.0), &kick_band(0.0, 6.5, 0.0), None).candidates(), 0);
        assert!(periodic_kick_band(24, &kick_band(0.3, 0.0, 0.0), &kick_band(0.3, 6.5, 0.0), None).candidates() > 10);
    }

    /// Bands at `base`, the sub band (0 to 5) `sub` dB over it.
    fn sub_band(base: f64, sub: f64) -> Vec<f64> {
        let mut f = vec![base; 32];
        for b in f.iter_mut().take(SUB_BAND_HI + 1) {
            *b = base + sub / 60.0;
        }
        f
    }

    /// Twelve quiet frames, then `reps` times (every 15 frames, 500 ms) the sub band frames of `shape` (dB), then quiet.
    fn periodic_sub_band(reps: usize, shape: &[f64]) -> BeatDetector {
        let mut d = BeatDetector::new();
        let mut i = 0usize;
        for r in 0..12 + reps * 15 {
            let db = if r < 12 { 0.0 } else { shape.get((r - 12) % 15).copied().unwrap_or(0.0) };
            let t = i as f64 * FRAME_MS;
            d.push(&sub_band(0.3, db), t, t);
            i += 1;
        }
        d
    }

    #[test]
    fn a_sub_band_rise_is_a_candidate_only_once_it_holds_two_frames() {
        let held = periodic_sub_band(24, &[8.0, 3.2, 3.2]);
        assert!(held.candidates() > 10);
        assert!((held.tempo().0 - 500.0).abs() <= 3.0, "period {}", held.tempo().0);
        assert_eq!(periodic_sub_band(24, &[8.0, 3.2, 2.8]).candidates(), 0);
        assert_eq!(periodic_sub_band(24, &[8.0, 3.2]).candidates(), 0);
    }

    /// Weak beats from a lock on held 8 dB sub band rises, then one more rise of `db` on the next slot followed by `hold`.
    fn sub_weak(db: f64, hold: &[f64]) -> u64 {
        let mut d = periodic_sub_band(20, &[8.0, 3.2, 3.2]);
        let before = d.weak_beats();
        let mut t = (12 + 20 * 15) as f64 * FRAME_MS;
        for v in std::iter::once(db).chain(hold.iter().copied()).chain(std::iter::once(0.0)) {
            d.push(&sub_band(0.3, v), t, t);
            t += FRAME_MS;
        }
        d.weak_beats() - before
    }

    /// A 6.5 dB sub band rise lifts the broad level 4.4 dB, a 6 dB one 3.96 dB: only the first is a weak beat.
    #[test]
    fn a_sub_band_rise_is_a_weak_beat_only_when_the_broad_level_rises_4_db() {
        assert_eq!(sub_weak(6.5, &[3.2, 3.2]), 1);
        assert_eq!(sub_weak(6.0, &[3.2, 3.2]), 0);
    }

    #[test]
    fn a_sub_band_weak_beat_holds_two_frames_as_a_candidate_must() {
        assert_eq!(sub_weak(6.5, &[3.2, 2.8]), 0);
        assert_eq!(sub_weak(6.5, &[3.2]), 0);
        assert_eq!(sub_weak(6.5, &[2.0, 2.0]), 0);
    }

    /// Bands at 0.3, the sub band `sub` dB and the kick band (6 and 7) `kick` dB over it.
    fn sub_and_kick(sub: f64, kick: f64) -> Vec<f64> {
        let mut f = sub_band(0.3, sub);
        f[KICK_BAND_LO] = 0.3 + kick / 60.0;
        f[KICK_BAND_HI] = 0.3 + kick / 60.0;
        f
    }

    /// Candidates after twelve quiet frames, a sub band onset, a kick band rise `gap` ms on, and the sub band hold done a frame after.
    fn late_sub(gap: f64) -> usize {
        let mut d = BeatDetector::new();
        for i in 0..12 {
            let t = i as f64 * FRAME_MS;
            d.push(&sub_band(0.3, 0.0), t, t);
        }
        let t0 = 12.0 * FRAME_MS;
        for (f, t) in [(sub_and_kick(8.0, 0.0), t0), (sub_and_kick(3.2, 8.0), t0 + gap), (sub_and_kick(3.2, 0.0), t0 + gap + FRAME_MS), (sub_band(0.3, 0.0), t0 + gap + 2.0 * FRAME_MS)] {
            d.push(&f, t, t);
        }
        d.candidates()
    }

    #[test]
    fn a_late_sub_band_onset_merges_into_a_newer_kick_band_candidate_within_reach() {
        assert_eq!(late_sub(FRAME_MS), 1);
    }

    #[test]
    fn a_late_sub_band_onset_beyond_the_merge_reach_stays_its_own_candidate() {
        assert_eq!(late_sub(150.0), 2);
    }

    /// Steady 10 dB rises (weight 5.5) and one 30 dB rise off the grid: capped at 12 dB it weighs 7.5 and the lock holds.
    #[test]
    fn a_loud_candidate_off_the_grid_is_capped() {
        let quiet = kick_band(0.2, 0.0, 10.0);
        let d = periodic_kick_band(12, &quiet, &kick_band(0.2, 10.0, 10.0), Some((12 + 15 * 6 + 7, kick_band(0.2, 30.0, 10.0))));
        let (period, _, r) = d.tempo();
        assert!((period - 500.0).abs() <= 3.0, "period {period}");
        assert!(r > 0.7, "r {r}");
    }

    /// The clock jumps back to zero after a long run: beats resume within the first seconds, not when the clock catches up.
    #[test]
    fn beats_resume_at_once_when_the_clock_restarts_at_zero() {
        let kick = |n: usize| -> Vec<Vec<f64>> {
            let mut out: Vec<Vec<f64>> = (0..12).map(|_| level(0.0)).collect();
            for _ in 0..n {
                for f in 0..15 {
                    out.push(level([12.0, 9.0, 6.0].get(f).copied().unwrap_or(0.0)));
                }
            }
            out
        };
        let mut d = BeatDetector::new();
        let mut run = |d: &mut BeatDetector, frames: &[Vec<f64>], base: f64| -> Vec<f64> {
            let mut at = Vec::new();
            for (i, f) in frames.iter().enumerate() {
                let t = base + i as f64 * FRAME_MS;
                if let Some(lag) = d.push(f, t, t) {
                    at.push(t - lag);
                }
            }
            at
        };
        assert!(run(&mut d, &kick(12), 100000.0).len() >= 8);
        let before = d.count;
        let after = run(&mut d, &kick(6), 0.0);
        assert!(after.len() >= 4, "beats after the jump {}", after.len());
        assert!(after[0] < 1500.0);
        assert_eq!(d.count, before + after.len() as u64);
        assert!(d.stamps.iter().all(|s| *s == f64::NEG_INFINITY || s.is_finite()));
    }

    /// A last beat in the future (a negative difference) is never fresh.
    #[test]
    fn a_future_beat_is_not_fresh() {
        let mut d = BeatDetector::new();
        d.period = 500.0;
        d.last_beat_at = 5000.0;
        assert!(!d.fresh(1000.0));
        assert!(d.fresh(5400.0));
    }

    /// A stronger rise merged into the newest candidate refreshes the statistics and keeps the held period.
    #[test]
    fn a_stronger_merge_refreshes_the_statistics() {
        let mut d = BeatDetector::new();
        let frames = short_hits(12);
        feed(&mut d, &frames, 0);
        let mut i = frames.len();
        for _ in 0..6 {
            let t = i as f64 * FRAME_MS;
            d.push(&level(0.0), t, t);
            i += 1;
        }
        let t = i as f64 * FRAME_MS;
        d.push(&level(6.0), t, t);
        let (p0, z0, _) = d.tempo();
        let t = (i + 1) as f64 * FRAME_MS;
        d.push(&level(9.0), t, t);
        let (p1, z1, _) = d.tempo();
        assert_ne!(z0, z1);
        assert!((p0 - p1).abs() <= p0 * TEMPO_HOLD_SPAN + 1.0, "period stays within the hold span: {p0} to {p1}");
    }

    /// A gap over 500 ms and a clock that runs backwards both drop the lock.
    #[test]
    fn a_gap_or_a_backward_clock_drops_the_lock() {
        let lead = short_hits(24);
        let end = lead.len() as f64 * FRAME_MS;
        let mut a = BeatDetector::new();
        feed(&mut a, &lead, 0);
        assert!(a.tempo().0.is_finite());
        a.push(&level(0.0), end + 600.0, end + 600.0);
        assert!(a.tempo().0.is_nan());
        let mut b = BeatDetector::new();
        feed(&mut b, &lead, 0);
        b.push(&level(0.0), end - 5000.0, end - 5000.0);
        assert!(b.tempo().0.is_nan());
    }

    #[test]
    fn constants_match_the_web_detector() {
        let ts = include_str!("../../../wall/src/audio/beat.ts").replace("\r\n", "\n");
        for (name, value) in [
            ("BEAT_BANDS", "12"),
            ("BASS_BANDS", "6"),
            ("MIN_BEAT_GAP_MS", "340"),
            ("BEAT_GAP_TOLERANCE_MS", "66"),
            ("CALM_WINDOW_MS", "1000"),
            ("CALM_MAX_BEATS", "3"),
            ("MEDIAN_WINDOW_MS", "1000"),
            ("ONSET_DB", "7"),
            ("HOLD_DB", "4"),
            ("CONFIRM_FRAMES", "2"),
            ("WARMUP_FRAMES", "10"),
            ("GAP_RESET_MS", "500"),
            ("BEAT_HISTORY", "8"),
            ("SUB_BAND_LO", "0"),
            ("SUB_BAND_HI", "5"),
            ("TEMPO_SUB_HOLD_DB", "3"),
            ("TEMPO_SUB_HOLD_FRAMES", "2"),
            ("TEMPO_SUB_WEAK_RISE_DB", "4"),
            ("KICK_BAND_LO", "6"),
            ("KICK_BAND_HI", "7"),
            ("TEMPO_RING_DB", "5.5"),
            ("TEMPO_KICK_SHARE_DB", "8"),
            ("TEMPO_KICK_FLOOR_DB", "12"),
            ("TEMPO_KICK_CAP_DB", "12"),
            ("TEMPO_CAND_DB", "3"),
            ("TEMPO_HORIZON_MS", "10000"),
            ("TEMPO_MIN_PERIOD_MS", "300"),
            ("TEMPO_MAX_PERIOD_MS", "2000"),
            ("TEMPO_TOL_MS", "60"),
            ("TEMPO_MERGE_MS", "100"),
            ("TEMPO_FINE_SPAN", "0.03"),
            ("TEMPO_HOLD_BIAS", "1"),
            ("TEMPO_HOLD_SPAN", "0.01"),
            ("TEMPO_MIN_Z", "6"),
            ("TEMPO_RESTART_ECHOES", "2"),
            ("TEMPO_FAST_Z", "3"),
            ("TEMPO_MIN_R", "0.35"),
            ("TEMPO_MIN_CANDIDATES", "4"),
            ("TEMPO_PEAK_FLAT", "2.5"),
            ("TEMPO_SLOT_SHARE", "0.6"),
            ("TEMPO_CONFIRM_FRAMES", "1"),
            ("TEMPO_HOLD_DB", "1"),
        ] {
            assert!(ts.contains(&format!("export const {name} = {value};")), "{name}");
        }
        assert_eq!(
            (BEAT_BANDS, BASS_BANDS, CALM_MAX_BEATS, CONFIRM_FRAMES, WARMUP_FRAMES, BEAT_HISTORY),
            (12, 6, 3, 2, 10, 8)
        );
        assert_eq!((MIN_BEAT_GAP_MS, BEAT_GAP_TOLERANCE_MS, CALM_WINDOW_MS, MEDIAN_WINDOW_MS, ONSET_DB, HOLD_DB, GAP_RESET_MS), (340.0, 66.0, 1000.0, 1000.0, 7.0, 4.0, 500.0));
        assert_eq!(
            (TEMPO_CAND_DB, TEMPO_HORIZON_MS, TEMPO_MIN_PERIOD_MS, TEMPO_MAX_PERIOD_MS, TEMPO_TOL_MS, TEMPO_MERGE_MS, TEMPO_FINE_SPAN, TEMPO_HOLD_BIAS, TEMPO_HOLD_SPAN),
            (3.0, 10000.0, 300.0, 2000.0, 60.0, 100.0, 0.03, 1.0, 0.01)
        );
        assert_eq!(
            (KICK_BAND_LO, KICK_BAND_HI, TEMPO_RING_DB, TEMPO_KICK_SHARE_DB, TEMPO_KICK_FLOOR_DB, TEMPO_KICK_CAP_DB),
            (6, 7, 5.5, 8.0, 12.0, 12.0)
        );
        assert_eq!(
            (TEMPO_MIN_Z, TEMPO_FAST_Z, TEMPO_MIN_R, TEMPO_PEAK_FLAT, TEMPO_SLOT_SHARE, TEMPO_HOLD_DB),
            (6.0, 3.0, 0.35, 2.5, 0.6, 1.0)
        );
        assert_eq!((TEMPO_RESTART_ECHOES, TEMPO_CONFIRM_FRAMES), (2, 1));
        assert_eq!((SUB_BAND_LO, SUB_BAND_HI, TEMPO_SUB_HOLD_DB, TEMPO_SUB_HOLD_FRAMES, TEMPO_SUB_WEAK_RISE_DB), (0, 5, 3.0, 2, 4.0));
        assert_eq!(TEMPO_MIN_CANDIDATES, 4);
        // The private constants are checked as source text, each needle built from parts.
        let pre = ["const", " "].concat();
        for (name, value) in [
            ("TEMPO_SLOTS", "48"),
            ("TEMPO_BIN_MS", "10"),
            ("PHASE_BINS", "100"),
            ("TEMPO_PEAK_REACH", "6"),
            ("TEMPO_CORE_DIV", "5"),
            ("PHASE_MAX_REACH", "12"),
        ] {
            assert!(ts.contains(&format!("{pre}{name} = {value};")), "{name}");
        }
        assert_eq!((TEMPO_SLOTS, TEMPO_BIN_MS, PHASE_BINS, TEMPO_PEAK_REACH, TEMPO_CORE_DIV, PHASE_MAX_REACH), (48, 10.0, 100, 6, 5.0, 12));
        // The bin count follows from the longest period over the bin width, in both detectors.
        assert_eq!(TEMPO_BINS, (TEMPO_MAX_PERIOD_MS / TEMPO_BIN_MS) as usize + 1);
        assert!(ts.contains(&format!("{pre}TEMPO_BINS = Math.floor(TEMPO_MAX_PERIOD_MS / TEMPO_BIN_MS) + 1;")));
    }
}
