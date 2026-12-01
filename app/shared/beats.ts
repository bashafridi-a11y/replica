// Beats in music, from the waveform peaks (one value 0..255 every 10 ms). Pure, so it is tested with made-up music.
//   onsets: where the sound jumps up (drums, plucks): used to snap clips.
//   tempo + grid: the steady pulse under them, so a montage can cut every N beats even where a beat is quiet.

export const PEAK_MS = 10;

/** How strongly the sound rises at each 10 ms step (spectral-flux-like, from loudness alone). */
export function onsetStrength(peaks: ArrayLike<number>): Float32Array {
  const n = peaks.length;
  const env = new Float32Array(n);
  for (let i = 0; i < n; i++) env[i] = (peaks[i] + (peaks[i - 1] ?? peaks[i]) + (peaks[i + 1] ?? peaks[i])) / 3;
  const flux = new Float32Array(n);
  for (let i = 10; i < n; i++) {
    let m = 0;
    for (let j = i - 10; j < i; j++) m += env[j];
    flux[i] = Math.max(0, env[i] - m / 10);
  }
  return flux;
}

/** Onset times (ms): local peaks of the strength well above average, at least 250 ms apart. */
export function onsets(peaks: ArrayLike<number>): number[] {
  const flux = onsetStrength(peaks);
  const n = flux.length;
  const mean = flux.reduce((x, y) => x + y, 0) / Math.max(1, n);
  const sd = Math.sqrt(flux.reduce((x, y) => x + (y - mean) ** 2, 0) / Math.max(1, n));
  const thr = mean + 1.5 * sd;
  const out: number[] = [];
  for (let i = 1; i < n - 1; i++) {
    if (flux[i] > thr && flux[i] >= flux[i - 1] && flux[i] >= flux[i + 1] && (!out.length || i * PEAK_MS - out[out.length - 1] >= 250)) out.push(i * PEAK_MS);
  }
  return out;
}

/**
 * The beat period (ms) by autocorrelation of the onset strength, between 60 and 180 BPM. Doubling and halving are
 * resolved towards 80–160 BPM, where most songs are counted. Null when there is no steady pulse.
 */
export function beatPeriod(peaks: ArrayLike<number>): number | null {
  const flux = onsetStrength(peaks);
  const n = flux.length;
  if (n < 400) return null; // under 4 s
  const mean = flux.reduce((x, y) => x + y, 0) / n;
  const x = flux.map((v) => v - mean);
  const lo = Math.round(60000 / 180 / PEAK_MS);
  const hi = Math.round(60000 / 60 / PEAK_MS);
  const ac = (lag: number) => {
    let s = 0;
    for (let i = lag; i < n; i++) s += x[i] * x[i - lag];
    return s / (n - lag);
  };
  let best = 0;
  let bestLag = 0;
  const score: number[] = [];
  for (let lag = lo; lag <= hi; lag++) {
    // a true beat also lines up at twice its period: reward that, so half-beats don't win
    const v = ac(lag) + 0.5 * (2 * lag < n ? ac(2 * lag) : 0);
    score[lag] = v;
    if (v > best) {
      best = v;
      bestLag = lag;
    }
  }
  const zero = ac(0);
  if (!bestLag || best < 0.08 * zero) return null;
  // refine to sub-step precision with a parabola through the neighbours
  const a = score[bestLag - 1] ?? best;
  const c = score[bestLag + 1] ?? best;
  const d = a - 2 * best + c;
  let period = (bestLag + (d < 0 ? (0.5 * (a - c)) / d : 0)) * PEAK_MS;
  while (60000 / period > 160) period *= 2;
  while (60000 / period < 80) period /= 2;
  return period;
}

/** Steady beats (ms) across the song: the tempo's grid, shifted to sit on the onsets, each snapped to a nearby one. */
export function beatGrid(peaks: ArrayLike<number>, durationMs = peaks.length * PEAK_MS): number[] {
  const period = beatPeriod(peaks);
  const on = onsets(peaks);
  if (!period) return on;
  const flux = onsetStrength(peaks);
  // the phase whose beats land on the most onset strength
  let bestPhase = 0;
  let best = -1;
  for (let ph = 0; ph < period; ph += PEAK_MS) {
    let s = 0;
    for (let t = ph; t < durationMs; t += period) {
      const i = Math.round(t / PEAK_MS);
      s += Math.max(flux[i] ?? 0, flux[i - 1] ?? 0, flux[i + 1] ?? 0);
    }
    if (s > best) {
      best = s;
      bestPhase = ph;
    }
  }
  const out: number[] = [];
  let k = 0;
  for (let t = bestPhase; t < durationMs; t = bestPhase + ++k * period) {
    const near = on.find((o) => Math.abs(o - t) <= 60);
    out.push(Math.round(near ?? t));
  }
  return out;
}

export const bpm = (periodMs: number) => Math.round(60000 / periodMs);
