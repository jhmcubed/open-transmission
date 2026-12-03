// The stems' limiter. The stems are each insert as it leaves its own fader, without the buses, the pre-master and the
// master chain, so their sum peaks well over full scale at the release's loudness (déjà vu's: +9.4 dBTP). This holds
// it at a ceiling, the way a master chain's last limiter does: a lookahead brickwall, the two channels linked.
//
// How it never lets a peak through: each sample's gain must be at most ceiling / its peak, the peak counting what's
// between it and its neighbours, interpolated 8x (a windowed sinc, 16 taps a point, so a sample's peak is known 8
// samples after it; EBU R128's true peak is read 4x, at points of its own, and 4x here let it read 0.2 dB over on
// déjà vu's stems where 8x reads -1.0). The audio is delayed; the gain applied is the running
// minimum of those limits over the lookahead, averaged over the lookahead again. That average ramps down smoothly
// ahead of a peak and is never above any limit inside its window, so it's never above the one at the sample it's
// applied to. It recovers over `release`, and never above the averaged limit.
//
// Pure, no Web Audio: the engine runs it inside an AudioWorklet (its source is sent as text, so nothing here may
// reach outside the class: no imports, no helpers, and its fields only `declare`d so no build lowers them into
// helper calls), and the tests run it directly.

export class Limiter {
  declare ceiling: number;
  declare lookahead: number;
  /** samples the output is behind the input */
  declare latency: number;
  /** the lowest gain applied since `taken()` was last read */
  declare low: number;
  declare private rel: number;
  declare private gain: number;
  // the last 16 input frames (the interpolation's taps), a ring; the 7 points between samples, 16 taps each
  declare private hl: Float32Array;
  declare private hr: Float32Array;
  declare private co: Float32Array;
  declare private prev: number; // the peak between the frame decided last and the one decided now
  // the delay line, a ring of `size` frames
  declare private dl: Float32Array;
  declare private dr: Float32Array;
  declare private size: number;
  declare private w: number;
  // the running minimum of the limits over the lookahead: a deque of (index, limit)
  declare private qi: Int32Array;
  declare private qv: Float32Array;
  declare private qh: number;
  declare private qt: number;
  // the moving average of those minimums over the lookahead
  declare private ring: Float32Array;
  declare private sum: number;
  declare private n: number;

  constructor(sampleRate: number, ceilingDb = -1, lookaheadMs = 5, releaseMs = 120) {
    this.ceiling = Math.pow(10, ceilingDb / 20);
    this.lookahead = Math.max(2, Math.round((sampleRate * lookaheadMs) / 1000));
    this.rel = 1 - Math.exp(-1 / ((sampleRate * releaseMs) / 1000));
    this.gain = 1;
    this.low = 1;
    this.hl = new Float32Array(16);
    this.hr = new Float32Array(16);
    // the points an eighth, two eighths ... seven eighths of the way to the next sample: Lanczos (a = 8) over the 16
    // samples from 7 before to 8 after, each point's taps scaled to pass a constant unchanged
    this.co = new Float32Array(16 * 7);
    for (let p = 0; p < 7; p++) {
      let total = 0;
      for (let j = 0; j < 16; j++) {
        const x = (p + 1) / 8 - (j - 7);
        const v = x === 0 ? 1 : (Math.sin(Math.PI * x) / (Math.PI * x)) * (Math.sin((Math.PI * x) / 8) / ((Math.PI * x) / 8));
        this.co[p * 16 + j] = v;
        total += v;
      }
      for (let j = 0; j < 16; j++) this.co[p * 16 + j] /= total;
    }
    this.prev = 0;
    // a frame's limit is known 8 frames after it (its last tap), then lookahead - 1 for the window
    this.latency = this.lookahead + 7;
    this.size = this.lookahead + 2;
    this.dl = new Float32Array(this.size);
    this.dr = new Float32Array(this.size);
    this.w = 0;
    this.qi = new Int32Array(this.lookahead + 2);
    this.qv = new Float32Array(this.lookahead + 2);
    this.qh = 0;
    this.qt = 0;
    this.ring = new Float32Array(this.lookahead).fill(1);
    this.sum = this.lookahead;
    this.n = 0;
  }

  /** The lowest gain since the last call, as dB taken off (0: none), and starts over. */
  taken(): number {
    const db = -20 * Math.log10(this.low);
    this.low = 1;
    return db > 0 ? db : 0;
  }

  /** Limits `inL`/`inR` into `outL`/`outR` (any of them may be the same array). */
  process(inL: Float32Array, inR: Float32Array, outL: Float32Array, outR: Float32Array): void {
    const L = this.lookahead, size = this.size, cap = this.qi.length, hl = this.hl, hr = this.hr, co = this.co;
    for (let i = 0; i < inL.length; i++) {
      const xl = inL[i], xr = inR[i];
      // the history, a ring of 16: the newest frame at n & 15; the one decided now (c) 8 before it
      const now = this.n++;
      hl[now & 15] = xl;
      hr[now & 15] = xr;
      const c = now - 8;
      // the peak between c and c + 1: seven points interpolated from c - 7 .. c + 8, in both channels
      let between = 0;
      for (let p = 0; p < 7; p++) {
        let yl = 0, yr = 0;
        for (let j = 0; j < 16; j++) {
          const k = (c - 7 + j) & 15, h = co[p * 16 + j];
          yl += hl[k] * h;
          yr += hr[k] * h;
        }
        between = Math.max(between, Math.abs(yl), Math.abs(yr));
      }
      const cl = hl[c & 15], cr = hr[c & 15];
      // frame c answers for itself and for the stretches either side of it
      const peak = Math.max(Math.abs(cl), Math.abs(cr), this.prev, between);
      this.prev = between;
      const limit = peak > this.ceiling ? this.ceiling / peak : 1;
      // the running minimum over the last L limits
      while (this.qt !== this.qh && this.qv[(this.qt - 1 + cap) % cap] >= limit) this.qt = (this.qt - 1 + cap) % cap;
      this.qi[this.qt] = now;
      this.qv[this.qt] = limit;
      this.qt = (this.qt + 1) % cap;
      while (this.qi[this.qh] <= now - L) this.qh = (this.qh + 1) % cap;
      const min = this.qv[this.qh];
      // averaged over the last L minimums
      const slot = now % L;
      this.sum += min - this.ring[slot];
      this.ring[slot] = min;
      const avg = Math.min(1, this.sum / L);
      // down at once (the average already ramps), back up over the release
      this.gain = avg < this.gain ? avg : this.gain + (avg - this.gain) * this.rel;
      if (this.gain < this.low) this.low = this.gain;
      // the frame `latency` back: frame c was 8 back, and the window reaches L - 1 before it
      this.dl[this.w] = cl;
      this.dr[this.w] = cr;
      const r = (this.w - (L - 1) + size) % size;
      outL[i] = this.dl[r] * this.gain;
      outR[i] = this.dr[r] * this.gain;
      this.w = (this.w + 1) % size;
    }
  }
}

/** The AudioWorklet module's source: the limiter above, wrapped as a processor named "ot-limiter". A blob of text, so
 *  it needs no file of its own (Vite would have to build one) and works in any context, offline ones too. */
export function limiterModule(): string {
  return `const Lim = (${Limiter.toString()});
class OtLimiter extends AudioWorkletProcessor {
  constructor(o) {
    super();
    const p = (o && o.processorOptions) || {};
    this.l = new Lim(sampleRate, p.ceilingDb, p.lookaheadMs, p.releaseMs);
    this.t = 0;
    this.z = null;
  }
  process(inputs, outputs) {
    const i = inputs[0], o = outputs[0];
    if (!o || !o.length) return true;
    if (!this.z || this.z.length !== o[0].length) this.z = new Float32Array(o[0].length);
    const il = (i && i[0]) || this.z, ir = (i && (i[1] || i[0])) || this.z;
    this.l.process(il, ir, o[0], o[1] || o[0]);
    if ((this.t += o[0].length) >= 4096) {
      this.t = 0;
      this.port.postMessage(this.l.taken());
    }
    return true;
  }
}
registerProcessor("ot-limiter", OtLimiter);
`;
}
