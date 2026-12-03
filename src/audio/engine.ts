// The sound: one AudioContext, the release in segments on the scheduler (phase 4 adds every stem), the decoder's offset
// measured from the calibration click, and the clock the page draws from: the song time being heard now. React is
// never on this path.
import type { Transmission } from "../transmission/load";
import { FADE, LOOKAHEAD, pieces, Scheduler, type Piece, type Track } from "./scheduler";

const TICK_MS = 50;
const LEAD = 0.03; // a start this far ahead of the context's clock
const KEEP_BEHIND = 10; // seconds of decoded segments kept behind the playhead, and ahead of it
const KEEP_AHEAD = 30;
const DECODES = 3; // fetched and decoded at once
const FIRST = 0.5; // a start waits for every segment heard in this many seconds after it
const RETRY_MS = 2000; // a segment that didn't come is asked for again after this

export type EngineState = "idle" | "starting" | "playing";

interface Live {
  src: AudioBufferSourceNode;
}

interface EngineTrack extends Track {
  files: string[];
  gain: number;
}

/** What the page needs of an engine (a test gives it a fake). */
export interface Player {
  readonly state: EngineState;
  readonly ended: boolean;
  readonly loop: [number, number] | null;
  position(): number | null;
  play(song: number): void;
  pause(): void;
  seek(song: number): void;
  setLoop(loop: [number, number] | null): void;
  /** the output's gain (1: each track at its own gain) */
  setVolume(gain: number): void;
  on(fn: () => void): () => void;
  dispose(): void;
}

/** The decoder's offset: where the calibration click lands in the decoded file against where it was put, in seconds
 *  (negative: this browser's decoder puts audio early). */
export function clickOffset(x: Float32Array, sampleRate: number, clickAt: number, clickRate: number): number {
  let k = 0;
  for (let i = 1; i < x.length; i++) if (Math.abs(x[i]) > Math.abs(x[k])) k = i;
  const a = Math.abs(x[k - 1] ?? 0), b = Math.abs(x[k]), c = Math.abs(x[k + 1] ?? 0);
  const frac = a - 2 * b + c === 0 ? 0 : (0.5 * (a - c)) / (a - 2 * b + c);
  return (k + frac) / sampleRate - clickAt / clickRate;
}

/** A track's segments in song seconds, from the manifest's frames (the release lined up by its lag). */
export function trackOf(id: string, t: Transmission["manifest"]["release"], sampleRate: number, gain: number): EngineTrack {
  const lag = t.lag ?? 0;
  return {
    id, gain,
    segs: t.segments.map((s) => ({ start: (s.first - lag) / sampleRate, end: (s.first + s.frames - lag) / sampleRate, pre: s.pre / sampleRate, post: s.post / sampleRate })),
    files: t.segments.map((s) => s.file),
  };
}

export class Engine implements Player {
  readonly length: number;
  state: EngineState = "idle";
  ended = false;
  loop: [number, number] | null = null;
  /** the decoder's offset (seconds), once measured */
  offset = 0;
  /** whether the calibration click came back and was measured (no click: no correction) */
  clickHeard = false;
  /** the output's gain */
  volume = 1;
  /** ms from pressing play (or a seek) to the sound being heard, as scheduled, the last few times */
  heardAfter: { kind: "cold" | "warm" | "seek"; decoded: boolean; ms: number }[] = [];
  decodedBytes = 0;
  /** segments that didn't arrive or didn't decode */
  failures = 0;
  readonly tracks: EngineTrack[];
  private tx: Transmission;
  private get: typeof fetch;
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private bus: GainNode | null = null;
  private sched: Scheduler<Live> | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private pending = new Map<string, Promise<AudioBuffer | null>>();
  private failed = new Map<string, number>(); // when each last failed
  private queue: (() => void)[] = [];
  private running = 0;
  private timer = 0;
  private calibrated: Promise<void> | null = null;
  private measured = false; // the calibration came back (or didn't come: no correction)
  private asked: { song: number; since: number; kind: "cold" | "warm" | "seek"; decoded: boolean } | null = null;
  private subs = new Set<() => void>();
  private lastPrune = 0;

  constructor(tx: Transmission, get: typeof fetch = fetch) {
    this.tx = tx;
    // (window's fetch, called as this.get(), would be called on the engine: "Illegal invocation")
    this.get = (input, init) => get(input, init);
    const m = tx.manifest;
    this.length = m.frames / m.sampleRate;
    this.tracks = [trackOf("release", m.release, m.sampleRate, m.gains.release)];
  }

  get late() {
    return this.sched?.late ?? 0;
  }

  get started() {
    return this.sched?.started ?? 0;
  }

  on(fn: () => void) {
    this.subs.add(fn);
    return () => void this.subs.delete(fn);
  }

  private emit() {
    this.subs.forEach((fn) => fn());
  }

  private set(state: EngineState) {
    if (state === this.state) return;
    this.state = state;
    this.emit();
  }

  /** The context, made in the tap that asks for sound (iOS lets a context play only from one). */
  private context(): AudioContext {
    if (this.ctx) return this.ctx;
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AC({ latencyHint: "interactive" });
    this.ctx = ctx;
    this.out = ctx.createGain();
    this.out.gain.value = this.volume;
    this.out.connect(ctx.destination);
    // (iOS: a silent sample played in that same tap unlocks it)
    const s = ctx.createBufferSource();
    s.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
    s.connect(ctx.destination);
    s.start();
    this.sched = new Scheduler<Live>(this.tracks, this.length, {
      now: () => ctx.currentTime,
      ready: (t, k) => this.buffers.has(`${t}:${k}`),
      want: (t, k) => void this.load(t, k),
      start: (p, when) => this.startPiece(p, when, ctx, this.bus!),
      stop: (h, at) => {
        try {
          h.src.stop(at + FADE);
        } catch {
          // (already stopped)
        }
      },
    });
    this.sched.loop = this.loop;
    return ctx;
  }

  private startPiece(p: Piece, when: number, ctx: BaseAudioContext, to: AudioNode): Live {
    const t = this.tracks[p.track], seg = t.segs[p.seg];
    const buf = this.buffers.get(`${p.track}:${p.seg}`)!;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    src.connect(g).connect(to);
    // song time a is the buffer's (a - its start) + the decoder's offset
    let at = when, off = p.a - (seg.start - seg.pre) + this.offset, dur = p.b - p.a;
    if (off < 0) {
      at -= off;
      dur += off;
      off = 0;
    }
    const end = when + (p.b - p.a), G = t.gain;
    if (p.fadeIn) {
      g.gain.setValueAtTime(0, when);
      g.gain.linearRampToValueAtTime(G, when + p.fadeIn);
    } else g.gain.setValueAtTime(G, when);
    if (p.fadeOut) {
      g.gain.setValueAtTime(G, end - p.fadeOut);
      g.gain.linearRampToValueAtTime(0, end);
    }
    if (dur > 0) src.start(at, off, Math.min(dur, buf.duration - off));
    src.onended = () => g.disconnect();
    return { src };
  }

  /** Fetches and decodes a segment (three at a time), once. */
  private load(t: number, k: number, urgent = false): Promise<AudioBuffer | null> {
    const key = `${t}:${k}`;
    const have = this.buffers.get(key);
    if (have) return Promise.resolve(have);
    const going = this.pending.get(key);
    if (going) return going;
    if (!urgent && performance.now() - (this.failed.get(key) ?? -Infinity) < RETRY_MS) return Promise.resolve(null);
    const ctx = this.ctx!;
    const p = new Promise<AudioBuffer | null>((done) => {
      const run = () => {
        this.running++;
        this.get(this.tx.base + this.tracks[t].files[k])
          .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
          .then((b) => ctx.decodeAudioData(b))
          .then(
            (buf) => {
              this.buffers.set(key, buf);
              this.failed.delete(key);
              this.decodedBytes += buf.length * buf.numberOfChannels * 4;
              done(buf);
            },
            () => {
              this.failed.set(key, performance.now());
              this.failures++;
              done(null);
            },
          )
          .finally(() => {
            this.pending.delete(key);
            this.running--;
            this.queue.shift()?.();
          });
      };
      if (this.running < DECODES) run();
      else if (urgent) this.queue.unshift(run);
      else this.queue.push(run);
    });
    this.pending.set(key, p);
    return p;
  }

  private calibrate(): Promise<void> {
    const c = this.tx.manifest.calibration;
    return this.get(this.tx.base + c.file)
      .then((r) => r.arrayBuffer())
      .then((b) => this.ctx!.decodeAudioData(b))
      .then((buf) => {
        this.offset = clickOffset(buf.getChannelData(0), buf.sampleRate, c.clickAt, c.sampleRate);
        this.clickHeard = true;
      })
      .catch(() => {}) // (no click: no correction, as the spike found for Firefox)
      .then(() => void (this.measured = true));
  }

  /** A segment of a track, decoded (the seam test reads them). */
  segment(t: number, k: number): Promise<AudioBuffer | null> {
    this.context();
    return this.load(t, k, true);
  }

  /** The song from `from` to `to` (seconds) rendered offline through the same pieces, fades and decoder offset as
   *  playing it: what the seam test listens to. With `seg`, that segment alone across the whole stretch (into its
   *  overlaps): the seam test's reference. */
  async render(from: number, to: number, seg?: number): Promise<AudioBuffer> {
    const ctx = this.context();
    this.calibrated ??= this.calibrate();
    await this.calibrated;
    const list: Piece[] = this.tracks.flatMap((t, ti) => (seg == null ? pieces(t, ti, from, to) : [{ track: ti, seg, a: from, b: to, fadeIn: FADE, fadeOut: FADE }]));
    await Promise.all(list.map((p) => this.load(p.track, p.seg, true)));
    const off = new OfflineAudioContext(2, Math.ceil((to - from) * ctx.sampleRate), ctx.sampleRate);
    for (const p of list) if (this.buffers.has(`${p.track}:${p.seg}`)) this.startPiece(p, p.a - from, off, off.destination);
    return off.startRendering();
  }

  /** The segments heard first from song time s (both sides of a seam, near one): what a start waits for. */
  private firstSegs(s: number): [number, number][] {
    return this.tracks.flatMap((t, ti) => pieces(t, ti, s, Math.min(this.length, s + FIRST)).map((p): [number, number] => [ti, p.seg]));
  }

  private decoded(s: number) {
    return this.measured && this.firstSegs(s).every(([t, k]) => this.buffers.has(`${t}:${k}`));
  }

  play(song: number) {
    const ctx = this.context();
    void ctx.resume();
    this.ended = false;
    if (this.loop && (song < this.loop[0] || song >= this.loop[1])) song = this.loop[0];
    this.begin(song, this.decoded(song) ? "warm" : "cold");
  }

  seek(song: number) {
    if (this.state === "idle") return;
    this.begin(Math.max(0, Math.min(this.length, song)), "seek");
  }

  /** Starts from song time `song` once what's heard first is decoded (at once, if it is). */
  private begin(song: number, kind: "cold" | "warm" | "seek") {
    const ctx = this.ctx!;
    const ready = this.decoded(song);
    this.asked = { song, since: performance.now(), kind, decoded: ready };
    if (ready) return this.startAt(song, ctx.currentTime + LEAD);
    this.set("starting");
    // (the old sound stops while the new place is fetched)
    this.sched!.stop(ctx.currentTime);
    this.fadeBus(ctx.currentTime);
    this.calibrated ??= this.calibrate();
    const asked = this.asked;
    void Promise.all([this.calibrated, ...this.firstSegs(song).map(([t, k]) => this.load(t, k, true))]).then(() => {
      if (this.asked === asked && this.state === "starting") this.startAt(song, this.ctx!.currentTime + LEAD);
    });
  }

  private startAt(song: number, at: number) {
    const ctx = this.ctx!;
    this.fadeBus(at);
    this.bus = ctx.createGain();
    this.bus.connect(this.out!);
    this.sched!.play(song, at);
    if (this.asked) {
      const latency = (ctx.outputLatency || ctx.baseLatency || 0) * 1000;
      this.heardAfter = [...this.heardAfter.slice(-49), { kind: this.asked.kind, decoded: this.asked.decoded, ms: performance.now() - this.asked.since + (at - ctx.currentTime) * 1000 + latency }];
      this.asked = null;
    }
    clearInterval(this.timer);
    this.timer = window.setInterval(() => this.tick(), TICK_MS);
    this.set("playing");
  }

  private tick() {
    const s = this.sched!;
    s.tick();
    const heard = this.heardTime();
    if (heard > s.ends + 0.05) {
      this.ended = true;
      this.pause();
      return;
    }
    if (performance.now() - this.lastPrune > 1000) this.prune();
  }

  /** Decoded segments far from the playhead (and outside the loop) go. */
  private prune() {
    this.lastPrune = performance.now();
    const p = this.position() ?? 0;
    for (const key of this.buffers.keys()) {
      const [t, k] = key.split(":").map(Number);
      const s = this.tracks[t].segs[k];
      const inLoop = this.loop && s.end + s.post > this.loop[0] && s.start - s.pre < this.loop[1];
      if (!inLoop && (s.end + s.post < p - KEEP_BEHIND || s.start - s.pre > p + KEEP_AHEAD + LOOKAHEAD)) {
        const b = this.buffers.get(key)!;
        this.decodedBytes -= b.length * b.numberOfChannels * 4;
        this.buffers.delete(key);
      }
    }
  }

  private fadeBus(at: number) {
    const b = this.bus;
    if (!b) return;
    b.gain.setValueAtTime(1, at);
    b.gain.linearRampToValueAtTime(0, at + FADE);
    setTimeout(() => b.disconnect(), 300);
    this.bus = null;
  }

  pause() {
    clearInterval(this.timer);
    this.asked = null;
    if (this.ctx && this.sched) {
      const at = this.ctx.currentTime;
      this.sched.stop(at);
      this.fadeBus(at);
    }
    this.set("idle");
  }

  setLoop(loop: [number, number] | null) {
    this.loop = loop && loop[1] - loop[0] > 0.05 ? loop : null;
    if (this.sched) this.sched.loop = this.loop;
    if (this.state === "idle") return;
    // the playback starts again on the loop's terms: from where it is, or from the loop's start if it's outside
    const p = this.position() ?? 0;
    this.begin(this.loop && (p < this.loop[0] || p >= this.loop[1]) ? this.loop[0] : p, "seek");
  }

  setVolume(gain: number) {
    this.volume = gain;
    // (a short glide: a slider dragged doesn't zip)
    if (this.ctx && this.out) this.out.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.015);
  }

  /** The context time being heard now: the output's own timestamp where there is one. */
  private heardTime(): number {
    const c = this.ctx!;
    const ts = c.getOutputTimestamp?.();
    if (ts && ts.contextTime && ts.performanceTime) return ts.contextTime + (performance.now() - ts.performanceTime) / 1000;
    return c.currentTime - (c.outputLatency || c.baseLatency || 0);
  }

  /** The song time being heard (seconds), or null when nothing plays. While starting: where it will start. */
  position(): number | null {
    if (this.state === "idle") return null;
    if (this.state === "starting") return this.asked?.song ?? null;
    return this.sched!.position(this.heardTime());
  }

  dispose() {
    this.pause();
    this.subs.clear();
    void this.ctx?.close();
    this.ctx = null;
    this.buffers.clear();
  }
}
