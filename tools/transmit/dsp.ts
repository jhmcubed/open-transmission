// transmit's signal work, pure (no files, no ffmpeg): stereo audio as interleaved Float32Arrays at one sample rate.

/** A stereo signal: frames of [left, right], interleaved. */
export type Stereo = Float32Array;

export const frames = (x: Stereo) => x.length >> 1;

export const dbOf = (v: number) => (v > 0 ? 20 * Math.log10(v) : -Infinity);

/** The mid of [a, b): (left + right) / 2, as a mono signal. */
export function mid(x: Stereo, a = 0, b = frames(x)): Float32Array {
  const out = new Float32Array(Math.max(0, b - a));
  for (let i = a; i < b; i++) out[i - a] = (x[2 * i] + x[2 * i + 1]) / 2;
  return out;
}

/** The highest absolute sample in frames [a, b), either channel. */
export function peak(x: Stereo, a = 0, b = frames(x)): number {
  let p = 0;
  for (let i = 2 * Math.max(0, a), e = 2 * Math.min(frames(x), b); i < e; i++) {
    const v = Math.abs(x[i]);
    if (v > p) p = v;
  }
  return p;
}

/** Whether [a, b) is mono enough to keep one channel: its side 60 dB under its mid (or no side at all). */
export function isMono(x: Stereo, a = 0, b = frames(x), underDb = 60): boolean {
  let m = 0, s = 0;
  for (let i = Math.max(0, a), e = Math.min(frames(x), b); i < e; i++) {
    const l = x[2 * i], r = x[2 * i + 1];
    m += ((l + r) / 2) ** 2;
    s += ((l - r) / 2) ** 2;
  }
  return s === 0 || (m > 0 && 10 * Math.log10(s / m) < -underDb);
}

/** The normalised correlation of a against b moved by lag (a[i] with b[i + lag]), over what overlaps. */
export function correlationAt(a: Float32Array, b: Float32Array, lag: number, step = 1): number {
  let ab = 0, aa = 0, bb = 0;
  const lo = Math.max(0, -lag), hi = Math.min(a.length, b.length - lag);
  for (let i = lo; i < hi; i += step) {
    const x = a[i], y = b[i + lag];
    ab += x * y;
    aa += x * x;
    bb += y * y;
  }
  return aa && bb ? ab / Math.sqrt(aa * bb) : 0;
}

/** The lag within ±maxLag where b best matches a (b[i + lag] ≈ a[i]), and the correlation there: found on every
 *  `coarse`-th lag first, then every lag near the best. */
export function bestLag(a: Float32Array, b: Float32Array, maxLag: number, coarse = 8): { lag: number; correlation: number } {
  let best = { lag: 0, correlation: -Infinity };
  const look = (lag: number, step: number) => {
    const c = correlationAt(a, b, lag, step);
    if (c > best.correlation) best = { lag, correlation: c };
  };
  for (let lag = -maxLag; lag <= maxLag; lag += coarse) look(lag, 4);
  const around = best.lag;
  best = { lag: 0, correlation: -Infinity };
  for (let lag = Math.max(-maxLag, around - coarse); lag <= Math.min(maxLag, around + coarse); lag++) look(lag, 1);
  return best;
}

/** An in-place radix-2 FFT (inverse scaled by 1/n) of re + i·im, their length a power of 2. */
export function fft(re: Float64Array, im: Float64Array, inverse = false) {
  const n = re.length;
  if (n & (n - 1) || im.length !== n) throw new Error("fft: a power of 2, re and im alike");
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  const half = n >> 1, cos = new Float64Array(half), sin = new Float64Array(half);
  for (let k = 0; k < half; k++) {
    cos[k] = Math.cos((2 * Math.PI * k) / n);
    sin[k] = (inverse ? 1 : -1) * Math.sin((2 * Math.PI * k) / n);
  }
  for (let len = 2; len <= n; len <<= 1) {
    const h = len >> 1, stride = n / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0, t = 0; k < h; k++, t += stride) {
        const p = i + k, q = p + h;
        const tr = re[q] * cos[t] - im[q] * sin[t], ti = re[q] * sin[t] + im[q] * cos[t];
        re[q] = re[p] - tr;
        im[q] = im[p] - ti;
        re[p] += tr;
        im[p] += ti;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) {
    re[i] /= n;
    im[i] /= n;
  }
}

/** Σ a[i]·b[i + lag] for every lag in ±maxLag (index lag + maxLag): the cross-correlation, unnormalised, by FFT. */
export function crossCorrelation(a: Float32Array, b: Float32Array, maxLag: number): Float64Array {
  const nb = Math.min(b.length, a.length + maxLag); // b past that never meets a
  let n = 1;
  while (n < a.length + nb + maxLag) n <<= 1; // no lag in the window wraps round
  const ar = new Float64Array(n), ai = new Float64Array(n), br = new Float64Array(n), bi = new Float64Array(n);
  ar.set(a);
  br.set(b.subarray(0, nb));
  fft(ar, ai);
  fft(br, bi);
  for (let k = 0; k < n; k++) {
    const r = ar[k] * br[k] + ai[k] * bi[k], i = ar[k] * bi[k] - ai[k] * br[k]; // conj(A)·B
    ar[k] = r;
    ai[k] = i;
  }
  fft(ar, ai, true);
  const out = new Float64Array(2 * maxLag + 1);
  for (let lag = -maxLag; lag <= maxLag; lag++) out[lag + maxLag] = ar[(lag + n) % n];
  return out;
}

/** Where b best matches a in a wide window (±maxLag, a second or more), and the correlation there. The lag is the
 *  cross-correlation's peak unnormalised, every lag looked at: normalised over each overlap, a repeat of the music a
 *  beat away (a held bass note) or a sliver of overlap at the window's edge can score as well as the true match. */
export function findLag(a: Float32Array, b: Float32Array, maxLag: number): { lag: number; correlation: number } {
  const c = crossCorrelation(a, b, maxLag);
  let at = 0;
  for (let k = 1; k < c.length; k++) if (c[k] > c[at]) at = k;
  return { lag: at - maxLag, correlation: correlationAt(a, b, at - maxLag) };
}

/** The signal's highs: its second difference, which keeps the hats' and the transients' edges and drops the lows and
 *  mids, where a bus's saturation, compression and colour change the sound most. Where they sit in time it leaves. */
export function highs(x: Float32Array): Float32Array {
  const y = new Float32Array(x.length);
  for (let i = 2; i < x.length; i++) y[i] = x[i] - 2 * x[i - 1] + x[i - 2];
  return y;
}

/** Where b's highs best match a's in ±maxLag, and how far that match stands out: the cross-correlation's peak over the
 *  best of every lag more than `apart` frames from it (a repeat of the music a beat or two away). For a release whose
 *  buses make it sound too unlike the stems for the whole sound to say where it sits. */
export function findLagByHighs(a: Float32Array, b: Float32Array, maxLag: number, apart: number): { lag: number; standout: number; next: number } {
  const c = crossCorrelation(highs(a), highs(b), maxLag);
  let at = 0;
  for (let k = 1; k < c.length; k++) if (c[k] > c[at]) at = k;
  let next = -1;
  for (let k = 0; k < c.length; k++) if (Math.abs(k - at) > apart && (next < 0 || c[k] > c[next])) next = k;
  const runner = next < 0 ? 0 : Math.max(0, c[next]);
  return { lag: at - maxLag, standout: c[at] <= 0 ? 0 : runner > 0 ? c[at] / runner : Infinity, next: next - maxLag };
}

export interface SegmentPlan {
  index: number;
  bars: [number, number]; // the first and last bar it holds, counted from 1 as FL counts
  first: number; // its first frame, from the stretch's start (without the overlap)
  frames: number;
  pre: number; // frames of overlap before (fewer at the stretch's start)
  post: number;
}

/** The stretch cut on bar lines into segments of segBars bars, each with up to `overlap` frames either side. */
export function planSegments(totalFrames: number, firstBar: number, bars: number, segBars: number, framesPerBar: number, overlap: number): SegmentPlan[] {
  const out: SegmentPlan[] = [];
  for (let k = 0; k * segBars < bars; k++) {
    const b0 = k * segBars, b1 = Math.min(bars, b0 + segBars);
    const first = Math.round(b0 * framesPerBar);
    const end = Math.min(totalFrames, Math.round(b1 * framesPerBar));
    out.push({
      index: k, bars: [firstBar + b0, firstBar + b1 - 1], first, frames: end - first,
      pre: Math.min(overlap, first), post: Math.min(overlap, totalFrames - end),
    });
  }
  return out;
}

/** Bars per segment: the fewest, doubling from one, that last at least minSeconds. */
export function segmentBars(barSeconds: number, minSeconds = 5): number {
  let n = 1;
  while (n * barSeconds < minSeconds) n *= 2;
  return n;
}

/** Frames [a, b) of x, zeros where they fall outside it; mono keeps the mid alone. */
export function cut(x: Stereo, a: number, b: number, mono = false): Float32Array {
  const n = frames(x);
  const out = new Float32Array((b - a) * (mono ? 1 : 2));
  for (let i = a; i < b; i++) {
    if (i < 0 || i >= n) continue;
    if (mono) out[i - a] = (x[2 * i] + x[2 * i + 1]) / 2;
    else {
      out[2 * (i - a)] = x[2 * i];
      out[2 * (i - a) + 1] = x[2 * i + 1];
    }
  }
  return out;
}

export const PEAK_BUCKETS = [256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536];

/** A min/max waveform pyramid of a mono signal: for each bucket size, every bucket's lowest and highest sample as signed
 *  bytes (-127..127), scaled to the signal's own loudest sample, so a quiet stem keeps its shape (linear bytes at full
 *  scale left any stem under -42 dBFS blank). Laid out as "PKS2", that scale (float32: what 127 stands for), the bucket
 *  count, each size, the length, then each level's [min, max] pairs in turn. */
export function peaksPyramid(m: Float32Array, buckets = PEAK_BUCKETS): Uint8Array {
  let scale = 0;
  for (let i = 0; i < m.length; i++) scale = Math.max(scale, Math.abs(m[i]));
  const g = scale > 0 ? 127 / scale : 0;
  const levels = buckets.map((size) => {
    const n = Math.ceil(m.length / size);
    const out = new Int8Array(2 * n);
    for (let k = 0; k < n; k++) {
      let lo = 0, hi = 0;
      for (let i = k * size, e = Math.min(m.length, (k + 1) * size); i < e; i++) {
        if (m[i] < lo) lo = m[i];
        if (m[i] > hi) hi = m[i];
      }
      out[2 * k] = Math.max(-127, Math.round(lo * g));
      out[2 * k + 1] = Math.min(127, Math.round(hi * g));
    }
    return out;
  });
  const head = 4 + 4 + 4 + 4 * buckets.length + 4;
  const body = levels.reduce((s, l) => s + l.length, 0);
  const b = new Uint8Array(head + body);
  const v = new DataView(b.buffer);
  b.set([0x50, 0x4b, 0x53, 0x32], 0); // "PKS2"
  v.setFloat32(4, scale, true);
  v.setUint32(8, buckets.length, true);
  buckets.forEach((s, i) => v.setUint32(12 + 4 * i, s, true));
  v.setUint32(12 + 4 * buckets.length, m.length, true);
  let at = head;
  for (const l of levels) {
    b.set(new Uint8Array(l.buffer), at);
    at += l.length;
  }
  return b;
}

/** A meter's level fps times a second: each frame's peak, -60 dBFS to 0 as a byte (0 for silence, 255 at full scale). */
export function envelope(x: Stereo, sampleRate: number, totalFrames: number, fps = 30): Uint8Array {
  const n = Math.ceil((totalFrames / sampleRate) * fps);
  const out = new Uint8Array(n);
  for (let k = 0; k < n; k++) {
    const a = Math.floor((k * sampleRate) / fps), b = Math.min(totalFrames, Math.floor(((k + 1) * sampleRate) / fps));
    const db = dbOf(peak(x, a, b));
    out[k] = db === -Infinity ? 0 : Math.max(0, Math.min(255, Math.round(((db + 60) / 60) * 255)));
  }
  return out;
}
