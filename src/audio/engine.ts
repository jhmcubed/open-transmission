// The sound: one AudioContext, the release and every stem in segments on one scheduler, the decoder's offset measured
// from the calibration click, and the clock the page draws from: the song time being heard now. React is never on
// this path.
//
// What plays: the release, until something's soloed or muted; then the stems, crossfaded in over 40 ms on the audio
// clock once the ones that sound around the playhead are decoded (the release plays on until they are). Every piece →
// its own gain (its seams and fades) → this playback's bus for its track (faded out at a seek or a pause) → the
// track's gain (solo, mute, the switch, a fader moved) → a stem's pan (a knob turned) → the release (held back by the limiter's lookahead, so the two stay lined
// up), or the stems summed through the limiter → the master as heard (where the scopes listen, as Wave Candy in the
// master's slots does: before the listener's volume) → the volume → the speakers.
//
// Levels: the release as released (gain 1), and every stem by the one gain that makes their sum, unlimited, as loud
// as the release (transmit's fair levels: gains.stems / gains.release). At that loudness their sum peaks well over
// full scale (déjà vu's: +9.4 dBTP), so the limiter holds it at -1 dBTP before the volume, as a master chain's last
// limiter would; the release passes it untouched. What the limiter takes costs loudness: déjà vu's stems, all of them,
// come out 3.5 LU under the release (-14.1 LUFS to its -10.5).
import type { Transmission } from "../transmission/load";
import { letGo, score, type Held, type Where } from "./cache";
import { Limiter, limiterModule } from "./limiter";
import { FADE, LOOKAHEAD, pieces, Scheduler, type Piece, type Track } from "./scheduler";

const TICK_MS = 50;
const LEAD = 0.03; // a start this far ahead of the context's clock
const SOON = 0.01; // the switch takes hold this far ahead (the tracks joining start there, lined up)
const SWITCH = 0.04; // the release ↔ the stems crossfade
const RAMP = 0.01; // a solo or a mute among the stems
const KEEP_BEHIND = 10; // seconds of decoded segments kept behind the playhead, and ahead of it, at most
const KEEP_AHEAD = 30;
const DECODES = 4; // fetched and decoded at once
const FIRST = 0.5; // a start (or the switch) waits for every segment heard in this many seconds after it
const RETRY_MS = 2000; // a segment that didn't come is asked for again after this
const WARM_AHEAD = 12; // seconds decoded ahead of a track that isn't heard but may be any moment
const CEILING_DB = -1;
const LOOKAHEAD_MS = 5;
const RELEASE_MS = 120;

export type EngineState = "idle" | "starting" | "playing";
export type Heard = "release" | "stems";
export type StemState = "silent" | "ready" | "arriving";
export type HeardKind = "cold" | "warm" | "seek" | "solo" | "switch";

interface Live {
  src: AudioBufferSourceNode;
  started: boolean;
}

interface EngineTrack extends Track {
  files: string[];
  mono: boolean[];
  gain: number;
  insert: number | null; // a stem's insert; null for the release
}

/** What the page needs of an engine (a test gives it a fake). */
export interface Player {
  readonly state: EngineState;
  readonly ended: boolean;
  readonly loop: [number, number] | null;
  /** what's heard: the release or the stems */
  readonly heard: Heard;
  /** a change of mix asked for, waiting for its stems to arrive */
  readonly switching: boolean;
  position(): number | null;
  play(song: number): void;
  pause(): void;
  seek(song: number): void;
  setLoop(loop: [number, number] | null): void;
  /** the output's gain (1: the release as released) */
  setVolume(gain: number): void;
  /** null: the release; otherwise the stems that sound, by insert */
  setMix(sounding: Set<number> | null): void;
  /** the faders and pan knobs moved: each stem's gain and pan against how it was rendered, by insert (none: as saved) */
  setTrim(trim: Map<number, Trim>): void;
  /** the mixer's been touched: decode the stems around song time `song`, so a solo's ready when it's asked for */
  warm(song: number): void;
  /** an insert's stem at song time `song`: nothing there, decoded, or on its way */
  stemAt(insert: number, song: number): StemState;
  /** dB the limiter is taking off the stems now (0 when it isn't) */
  limiting(): number;
  /** a drum channel's hit, over whatever plays: false when it has none or it didn't arrive */
  hit(channel: number): Promise<boolean>;
  /** the scopes' taps on what's heard, before the volume (null until the sound's first started) */
  scopes?(): Scopes | null;
  on(fn: () => void): () => void;
  dispose(): void;
}

/** Where the scopes read the sound: each side's samples, and both summed for the spectrum (finer, for the bass). */
export interface Scopes {
  left: AnalyserNode;
  right: AnalyserNode;
  mono: AnalyserNode;
  sampleRate: number;
}

/** A stem's fader and pan as the listener left them, against the project as saved: a gain (1: as saved) and a pan
 *  (−1 to 1, added to where it sits). */
export interface Trim {
  gain: number;
  pan: number;
}

const QUIETEST = 1e-4; // a fader pulled all the way down: −80 dB, still "heard", so raising it again is only a gain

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
export function trackOf(id: string, t: Transmission["manifest"]["release"], sampleRate: number, gain: number, insert: number | null = null): EngineTrack {
  const lag = t.lag ?? 0;
  return {
    id, gain, insert,
    segs: t.segments.map((s) => ({ start: (s.first - lag) / sampleRate, end: (s.first + s.frames - lag) / sampleRate, pre: s.pre / sampleRate, post: s.post / sampleRate })),
    files: t.segments.map((s) => s.file),
    mono: t.segments.map((s) => s.mono),
  };
}

/** The nodes every piece plays into, the same playing and rendering offline: each track's gain, the release (held back
 *  as long as the limiter holds the stems) and the stems (into the limiter, once it's in), and the volume. */
interface Graph {
  out: GainNode;
  heard: GainNode; // the release or the limited stems, before the volume
  stems: GainNode;
  delay: DelayNode;
  track: GainNode[];
  pan: (StereoPannerNode | null)[]; // a stem's knob (the release has none)
  levels: number[]; // where each track's gain was last sent (an AudioParam's value doesn't know what's scheduled)
}

function graphOf(ctx: BaseAudioContext, tracks: number): Graph {
  const out = ctx.createGain();
  out.connect(ctx.destination);
  const heard = ctx.createGain();
  heard.connect(out);
  const delay = ctx.createDelay(0.1);
  delay.connect(heard);
  const stems = ctx.createGain();
  const pan: (StereoPannerNode | null)[] = [];
  const track = Array.from({ length: tracks }, (_, t) => {
    const g = ctx.createGain();
    g.gain.value = 0;
    const p = t > 0 && typeof ctx.createStereoPanner === "function" ? ctx.createStereoPanner() : null;
    pan.push(p);
    if (p) g.connect(p).connect(stems);
    else g.connect(t === 0 ? delay : stems);
    return g;
  });
  return { out, heard, stems, delay, track, pan, levels: track.map(() => 0) };
}

/** A track's gain to `v` from context time `at`, over `dur`. */
function level(g: Graph, t: number, v: number, at: number, dur: number) {
  if (g.levels[t] === v) return;
  const p = g.track[t].gain;
  p.cancelScheduledValues(at);
  p.setValueAtTime(g.levels[t], at);
  if (dur > 0) p.linearRampToValueAtTime(v, at + dur);
  else p.setValueAtTime(v, at);
  g.levels[t] = v;
}

/** The limiter for a context, and how long it holds the sound back: the worklet (its source from a blob), or where
 *  there's no AudioWorklet, the browser's own compressor set as hard as it goes. */
async function limiterFor(ctx: BaseAudioContext, url: () => string): Promise<{ node: AudioNode; delay: number; worklet: AudioWorkletNode | null }> {
  try {
    await ctx.audioWorklet.addModule(url());
    const node = new AudioWorkletNode(ctx, "ot-limiter", {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
      processorOptions: { ceilingDb: CEILING_DB, lookaheadMs: LOOKAHEAD_MS, releaseMs: RELEASE_MS },
    });
    return { node, delay: new Limiter(ctx.sampleRate, CEILING_DB, LOOKAHEAD_MS, RELEASE_MS).latency / ctx.sampleRate, worklet: node };
  } catch {
    const c = ctx.createDynamicsCompressor();
    c.threshold.value = CEILING_DB - 1;
    c.knee.value = 0;
    c.ratio.value = 20;
    c.attack.value = 0.001;
    c.release.value = RELEASE_MS / 1000;
    return { node: c, delay: 0.006, worklet: null };
  }
}

let moduleUrl: string | null = null;
const limiterUrl = () => (moduleUrl ??= URL.createObjectURL(new Blob([limiterModule()], { type: "text/javascript" })));

export class Engine implements Player {
  readonly length: number;
  state: EngineState = "idle";
  ended = false;
  loop: [number, number] | null = null;
  switching = false;
  /** the decoder's offset (seconds), once measured */
  offset = 0;
  /** whether the calibration click came back and was measured (no click: no correction) */
  clickHeard = false;
  /** the output's gain */
  volume = 1;
  /** ms from asking (play, a seek, a solo, the switch) to it being heard, as scheduled, the last 50 times */
  heardAfter: { kind: HeardKind; decoded: boolean; ms: number }[] = [];
  /** decoded audio held, the most it's been, and the budget it's kept to: 256 MB (128 MB on a phone), or if it's more,
   *  what this song needs held at once to play every stem (set when the sound starts) */
  decodedBytes = 0;
  peakBytes = 0;
  budget: number;
  baseBudget: number;
  /** what's been fetched, all told */
  fetchedBytes = 0;
  /** segments that didn't arrive or didn't decode */
  failures = 0;
  /** sources playing or due to (a pause leaves none, once its fade's over) */
  sources = 0;
  /** seconds the limiter holds the stems back (and the release is held back the same), once it's in */
  pathDelay = 0;
  /** whether the limiter is the worklet (not the browser's compressor) */
  worklet = false;
  /** drum hits played */
  hitsPlayed = 0;
  readonly tracks: EngineTrack[];
  private stemTracks: number[];
  private byInsert = new Map<number, number>();
  private tx: Transmission;
  private get: typeof fetch;
  private ctx: AudioContext | null = null;
  private graph: Graph | null = null;
  private limiterIn: Promise<void> | null = null;
  private limitingDb = 0;
  private pbus = new Map<number, GainNode>(); // this playback's bus for each track
  private sched: Scheduler<Live> | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private pending = new Map<string, Promise<AudioBuffer | null>>();
  private pendingBytes = 0;
  private failed = new Map<string, number>(); // when each last failed
  private wanted: { t: number; k: number }[] = [];
  private queue: (() => void)[] = [];
  private running = 0;
  private timer = 0;
  private calibrated: Promise<void> | null = null;
  private measured = false; // the calibration came back (or didn't come: no correction)
  private asked: { song: number; since: number; kind: "cold" | "warm" | "seek"; decoded: boolean } | null = null;
  private sounding: Set<number> | null = null; // the mix heard (null: the release)
  private trims = new Map<number, Trim>(); // the faders and knobs moved, by insert
  private want: Set<number> | null = null; // the mix asked for
  private change = 0; // the mix change on its way (a later one calls it off)
  private warmed = false; // the mixer's been touched: the stems are kept decoded around the playhead
  private cue = 0; // where the playhead is while nothing plays
  private subs = new Set<() => void>();
  private lastPrune = 0;
  private matched: number; // the stems' gain against the release's
  private hits = new Map<string, Promise<AudioBuffer | null>>();

  constructor(tx: Transmission, get: typeof fetch = fetch) {
    this.tx = tx;
    // (window's fetch, called as this.get(), would be called on the engine: "Illegal invocation")
    this.get = (input, init) => get(input, init);
    const m = tx.manifest;
    this.length = m.frames / m.sampleRate;
    const matched = (this.matched = m.gains.release > 0 ? m.gains.stems / m.gains.release : 1);
    this.tracks = [trackOf("release", m.release, m.sampleRate, 1), ...m.stems.map((s) => trackOf(`stem ${s.insert}`, s, m.sampleRate, matched, s.insert))];
    this.stemTracks = this.tracks.map((_, t) => t).filter((t) => t > 0);
    this.tracks.forEach((t, i) => t.insert != null && this.byInsert.set(t.insert, i));
    const phone = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
    this.budget = this.baseBudget = (phone ? 128 : 256) * 1e6;
  }

  /** The most decoded audio playing every stem (and the release) ever holds at once: the segments playing or due
   *  within the scheduler's reach, at their most through the song, and a little room. */
  private needed(sampleRate: number): number {
    let most = 0;
    for (let pos = 0; pos < this.length; pos += 0.25) {
      let bytes = 0;
      this.tracks.forEach((t, ti) =>
        t.segs.forEach((s, k) => {
          const a = s.start - s.pre, b = s.end + s.post;
          if (b > pos && a - pos < LOOKAHEAD + 0.5) bytes += Math.ceil((b - a) * sampleRate) * (this.tracks[ti].mono[k] ? 1 : 2) * 4;
        }),
      );
      most = Math.max(most, bytes);
    }
    return most + 16e6;
  }

  get heard(): Heard {
    return this.sounding ? "stems" : "release";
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

  /** The context (made on the first play: iOS lets one play only from a tap). */
  private context(): AudioContext {
    if (this.ctx) return this.ctx;
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AC({ latencyHint: "interactive" });
    this.ctx = ctx;
    this.budget = Math.max(this.baseBudget, this.needed(ctx.sampleRate));
    const g = (this.graph = graphOf(ctx, this.tracks.length));
    g.out.gain.value = this.volume;
    this.limiterIn = limiterFor(ctx, limiterUrl).then(({ node, delay, worklet }) => {
      if (this.ctx !== ctx) return;
      g.stems.connect(node).connect(g.heard);
      g.delay.delayTime.value = delay;
      this.pathDelay = delay;
      this.worklet = !!worklet;
      if (worklet) worklet.port.onmessage = (e: MessageEvent<number>) => void (this.limitingDb = e.data);
    });
    this.sched = new Scheduler<Live>(this.tracks, this.length, {
      now: () => ctx.currentTime,
      ready: (t, k) => this.buffers.has(`${t}:${k}`),
      want: (t, k) => void this.wanted.push({ t, k }),
      start: (p, when) => {
        const live = this.startPiece(p, when, ctx, this.pbusFor(p.track));
        if (live.started) {
          this.sources++;
          live.src.addEventListener("ended", () => this.sources--);
        }
        return live;
      },
      stop: (h, at) => {
        try {
          h.src.stop(at + FADE);
        } catch {
          // (already stopped, or never started)
        }
      },
      heard: (t) => this.levelOf(t, this.sounding) > 0,
    });
    this.sched.loop = this.loop;
    this.sched.setActive(this.activeTracks(), 0);
    this.applyLevels(0, 0);
    this.applyPans(g, 0);
    return ctx;
  }

  /** The tracks the scheduler plays: the release alone, or every stem (a solo or a mute among them is their gains). */
  private activeTracks(): number[] {
    return this.sounding ? this.stemTracks : [0];
  }

  /** The tracks heard under a mix: what a change waits for. */
  private tracksFor(mix: Set<number> | null): number[] {
    return mix ? this.stemTracks.filter((t) => mix.has(this.tracks[t].insert!)) : [0];
  }

  private levelOf(t: number, mix: Set<number> | null): number {
    if (!mix) return t === 0 ? 1 : 0;
    const i = this.tracks[t].insert;
    return t > 0 && mix.has(i!) ? Math.max(QUIETEST, this.trims.get(i!)?.gain ?? 1) : 0;
  }

  /** Each stem's pan knob where the trim puts it, from context time `at` (over `dur`: a knob turned while it plays). */
  private applyPans(g: Graph, at: number, dur = 0) {
    this.tracks.forEach((tr, t) => {
      const p = g.pan[t];
      if (!p || tr.insert == null) return;
      const v = Math.max(-1, Math.min(1, this.trims.get(tr.insert)?.pan ?? 0));
      if (p.pan.value === v) return;
      p.pan.cancelScheduledValues(at);
      if (dur > 0) {
        p.pan.setValueAtTime(p.pan.value, at);
        p.pan.linearRampToValueAtTime(v, at + dur);
      } else {
        p.pan.setValueAtTime(v, at);
        p.pan.value = v;
      }
    });
  }

  private applyLevels(at: number, dur: number) {
    const g = this.graph!;
    this.tracks.forEach((_, t) => level(g, t, this.levelOf(t, this.sounding), at, dur));
  }

  private pbusFor(t: number): GainNode {
    let b = this.pbus.get(t);
    if (!b) {
      b = this.ctx!.createGain();
      b.connect(this.graph!.track[t]);
      this.pbus.set(t, b);
    }
    return b;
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
    const started = dur > 0 && off < buf.duration;
    if (started) {
      src.start(at, off, Math.min(dur, buf.duration - off));
      src.addEventListener("ended", () => g.disconnect());
    }
    return { src, started };
  }

  /** The bytes a segment takes decoded (32-bit floats at this context's rate). */
  private estimate(t: number, k: number): number {
    const s = this.tracks[t].segs[k];
    return Math.ceil((s.end - s.start + s.pre + s.post) * this.ctx!.sampleRate) * (this.tracks[t].mono[k] ? 1 : 2) * 4;
  }

  /** Fetches and decodes a segment once: four at a time, and one needed now ahead of them (four more at a time). One
   *  needed now by something that's since been called off (`still`) is let go before it's fetched. */
  private load(t: number, k: number, urgent = false, still?: () => boolean): Promise<AudioBuffer | null> {
    const key = `${t}:${k}`;
    const have = this.buffers.get(key);
    if (have) return Promise.resolve(have);
    const going = this.pending.get(key);
    if (going) return going;
    if (!urgent && performance.now() - (this.failed.get(key) ?? -Infinity) < RETRY_MS) return Promise.resolve(null);
    const ctx = this.ctx!;
    const est = this.estimate(t, k);
    this.pendingBytes += est;
    const p = new Promise<AudioBuffer | null>((done) => {
      const run = () => {
        if (still && !still()) {
          this.pending.delete(key);
          this.pendingBytes -= est;
          this.queue.shift()?.();
          return done(null);
        }
        this.running++;
        this.get(this.tx.base + this.tracks[t].files[k])
          .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
          .then((b) => {
            this.fetchedBytes += b.byteLength;
            return ctx.decodeAudioData(b);
          })
          .then(
            (buf) => {
              this.buffers.set(key, buf);
              this.failed.delete(key);
              this.decodedBytes += buf.length * buf.numberOfChannels * 4;
              this.trim();
              this.peakBytes = Math.max(this.peakBytes, this.decodedBytes);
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
            this.pendingBytes -= est;
            this.running--;
            this.queue.shift()?.();
            if (t > 0) this.emit(); // (a stem's arrived: the rows show it)
          });
      };
      if (this.running < DECODES + (urgent ? DECODES : 0)) run();
      else if (urgent) this.queue.unshift(run);
      else this.queue.push(run);
    });
    this.pending.set(key, p);
    return p;
  }

  private drop(key: string) {
    const b = this.buffers.get(key);
    if (!b) return;
    this.decodedBytes -= b.length * b.numberOfChannels * 4;
    this.buffers.delete(key);
  }

  /** What the budget weighs: where the playhead is, what's heard, what may be any moment, what's playing. */
  private where(): Where {
    return {
      pos: this.position() ?? this.cue,
      loop: this.loop,
      standby: (t) => {
        if (this.sched?.isActive(t) && this.levelOf(t, this.want ?? this.sounding) > 0) return "on";
        return t === 0 || this.warmed || this.sched?.isActive(t) ? "warm" : "off";
      },
      pinned: (key) => {
        const [t, k] = key.split(":").map(Number);
        return this.sched?.holds(t, k) ?? false;
      },
      near: LOOKAHEAD + 0.5,
    };
  }

  private held(): Held[] {
    return [...this.buffers].map(([key, b]) => {
      const [t, k] = key.split(":").map(Number);
      const s = this.tracks[t].segs[k];
      return { key, track: t, start: s.start - s.pre, end: s.end + s.post, bytes: b.length * b.numberOfChannels * 4 };
    });
  }

  /** What the scheduler asked for, and what's around the playhead of the tracks that may be heard any moment, fetched
   *  soonest first inside the budget: one needed sooner takes the place of one needed later; past that, the rest wait
   *  (what's decoded ahead shrinks to fit). */
  private fetchWanted() {
    if (!this.ctx) return;
    const w = this.where();
    for (let t = 0; t < this.tracks.length; t++) {
      if (w.standby(t) === "off") continue;
      for (const p of pieces(this.tracks[t], t, w.pos, Math.min(this.length, w.pos + WARM_AHEAD))) this.wanted.push({ t, k: p.seg });
    }
    const seen = new Set<string>();
    const list = this.wanted
      .filter(({ t, k }) => {
        const key = `${t}:${k}`;
        if (seen.has(key) || this.buffers.has(key) || this.pending.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map(({ t, k }) => {
        const s = this.tracks[t].segs[k];
        return { t, k, s: score({ track: t, start: s.start - s.pre, end: s.end + s.post }, w) };
      })
      .sort((a, b) => a.s - b.s);
    this.wanted = [];
    if (!list.length) return;
    const order = letGo(this.held(), w).map((h) => ({ key: h.key, s: score(h, w) }));
    for (const x of list) {
      const need = this.estimate(x.t, x.k);
      while (this.decodedBytes + this.pendingBytes + need > this.budget && order.length && order[0].s > x.s) this.drop(order.shift()!.key);
      if (this.decodedBytes + this.pendingBytes + need > this.budget) break;
      void this.load(x.t, x.k);
    }
  }

  /** Decoded audio back inside the budget: whatever's least needed goes (never what's playing or about to). */
  private trim() {
    if (this.decodedBytes <= this.budget) return;
    const order = letGo(this.held(), this.where());
    while (this.decodedBytes > this.budget && order.length) this.drop(order.shift()!.key);
  }

  /** Room for segments needed now: whatever's least needed goes. */
  private room(need: number) {
    const order = letGo(this.held(), this.where());
    while (this.decodedBytes + this.pendingBytes + need > this.budget && order.length) this.drop(order.shift()!.key);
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

  /** The segments of the given tracks heard first from song time s (both sides of a seam, near one): what a start,
   *  or a change of mix, waits for. */
  private firstSegs(s: number, tracks: number[]): [number, number][] {
    return tracks.flatMap((t) => pieces(this.tracks[t], t, s, Math.min(this.length, s + FIRST)).map((p): [number, number] => [t, p.seg]));
  }

  private decoded(s: number, tracks: number[]) {
    return this.measured && this.pathDelay > 0 && this.firstSegs(s, tracks).every(([t, k]) => this.buffers.has(`${t}:${k}`));
  }

  /** Until the calibration's measured, the limiter's in and the given tracks' first segments from song time at() are
   *  decoded (at() is asked again each round: the playhead moves while it waits), or it's called off (`still`). */
  private async readyFor(tracks: number[], at: () => number, still: () => boolean): Promise<void> {
    this.calibrated ??= this.calibrate();
    await Promise.all([this.calibrated, this.limiterIn]);
    for (let round = 0; round < 8 && still(); round++) {
      const need = this.firstSegs(at(), tracks).filter(([t, k]) => !this.buffers.has(`${t}:${k}`));
      if (!need.length) return;
      this.room(need.reduce((n, [t, k]) => n + (this.pending.has(`${t}:${k}`) ? 0 : this.estimate(t, k)), 0));
      await Promise.all(need.map(([t, k]) => this.load(t, k, true, still)));
    }
  }

  /** The context, woken in the tap that asks for sound (iOS: a silent sample played then unlocks it). */
  private awake(): AudioContext {
    const ctx = this.context();
    if (ctx.state !== "running") {
      const s = ctx.createBufferSource();
      s.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
      s.connect(ctx.destination);
      s.start();
      void ctx.resume();
    }
    return ctx;
  }

  play(song: number) {
    this.awake();
    this.ended = false;
    if (this.loop && (song < this.loop[0] || song >= this.loop[1])) song = this.loop[0];
    this.settle();
    this.begin(song, this.decoded(song, this.tracksFor(this.sounding)) ? "warm" : "cold");
  }

  seek(song: number) {
    if (this.state === "idle") return;
    this.begin(Math.max(0, Math.min(this.length, song)), "seek");
  }

  /** A change of mix on its way is made at once (nothing's playing, or it starts over). */
  private settle() {
    if (!this.switching && this.sounding === this.want) return;
    this.change++;
    this.switching = false;
    this.sounding = this.want;
    if (this.ctx) {
      this.sched!.setActive(this.activeTracks(), this.ctx.currentTime);
      this.applyLevels(this.ctx.currentTime, 0);
    }
    this.emit();
  }

  /** Starts from song time `song` once what's heard first is decoded (at once, if it is). */
  private begin(song: number, kind: "cold" | "warm" | "seek") {
    const ctx = this.ctx!;
    this.settle();
    const tracks = this.tracksFor(this.sounding);
    const ready = this.decoded(song, tracks);
    this.asked = { song, since: performance.now(), kind, decoded: ready };
    if (ready) return this.startAt(song, ctx.currentTime + LEAD);
    this.set("starting");
    // (the old sound stops while the new place is fetched; nothing ticks until it starts, or nothing scheduled would
    // look like the song's end)
    clearInterval(this.timer);
    this.sched!.stop(ctx.currentTime);
    this.fadeBus(ctx.currentTime);
    const asked = this.asked;
    void this.readyFor(tracks, () => song, () => this.asked === asked).then(() => {
      if (this.asked === asked && this.state === "starting") this.startAt(song, this.ctx!.currentTime + LEAD);
    });
  }

  private startAt(song: number, at: number) {
    this.fadeBus(at);
    this.sched!.play(song, at);
    if (this.asked) {
      this.noteHeard(this.asked.kind, this.asked.decoded, this.asked.since, at);
      this.asked = null;
    }
    clearInterval(this.timer);
    this.timer = window.setInterval(() => this.tick(), TICK_MS);
    this.fetchWanted();
    this.set("playing");
  }

  /** How long from being asked (at `since`) to sound changing at context time `at` reaching the speakers. */
  private noteHeard(kind: HeardKind, decoded: boolean, since: number, at: number) {
    const ctx = this.ctx!;
    const latency = (ctx.outputLatency || ctx.baseLatency || 0) + this.pathDelay;
    const ms = performance.now() - since + (at - ctx.currentTime + latency) * 1000;
    this.heardAfter = [...this.heardAfter.slice(-49), { kind, decoded, ms }];
  }

  private tick() {
    const s = this.sched!;
    s.tick();
    this.fetchWanted();
    if (this.state === "playing" && s.playing && this.heardTime() > s.ends + 0.05) {
      this.ended = true;
      this.pause();
      return;
    }
    if (performance.now() - this.lastPrune > 1000) this.prune();
  }

  /** Decoded segments far from the playhead (and outside the loop) go, and the budget's kept. */
  private prune() {
    this.lastPrune = performance.now();
    const p = this.position() ?? this.cue;
    for (const key of [...this.buffers.keys()]) {
      const [t, k] = key.split(":").map(Number);
      const s = this.tracks[t].segs[k];
      const inLoop = this.loop && s.end + s.post > this.loop[0] && s.start - s.pre < this.loop[1];
      if (!inLoop && (s.end + s.post < p - KEEP_BEHIND || s.start - s.pre > p + KEEP_AHEAD + LOOKAHEAD)) this.drop(key);
    }
    if (this.decodedBytes + this.pendingBytes > this.budget) this.room(0);
  }

  private fadeBus(at: number) {
    const ahead = Math.max(0, at - (this.ctx?.currentTime ?? 0)) * 1000;
    for (const b of this.pbus.values()) {
      b.gain.setValueAtTime(1, at);
      b.gain.linearRampToValueAtTime(0, at + FADE);
      setTimeout(() => b.disconnect(), 300 + ahead);
    }
    this.pbus = new Map();
  }

  pause() {
    clearInterval(this.timer);
    const p = this.position();
    if (p != null) this.cue = p;
    this.asked = null;
    if (this.ctx && this.sched) {
      const at = this.ctx.currentTime;
      this.sched.stop(at);
      this.fadeBus(at);
    }
    this.settle();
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
    if (this.ctx && this.graph) this.graph.out.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.015);
  }

  setTrim(trim: Map<number, Trim>) {
    this.trims = new Map(trim);
    const c = this.ctx, g = this.graph;
    if (!c || !g) return;
    const dur = this.state === "playing" ? RAMP : 0;
    this.applyLevels(c.currentTime, dur);
    this.applyPans(g, c.currentTime, dur);
  }

  setMix(mix: Set<number> | null) {
    this.want = mix;
    if (mix) this.warmed = true;
    const ctx = this.ctx;
    if (!ctx || this.state !== "playing") {
      // nothing playing: it's so at once (and a start that's waiting waits for what's heard now)
      this.settle();
      if (this.state === "starting" && this.asked) this.begin(this.asked.song, this.asked.kind);
      return;
    }
    const id = ++this.change, since = performance.now();
    const need = this.tracksFor(mix);
    const at = () => (this.position() ?? this.cue) + SOON + LEAD;
    const decoded = this.decoded(at(), need);
    const apply = () => {
      if (id !== this.change || this.state !== "playing") return;
      const c = this.ctx!, was = this.heard;
      this.sounding = mix;
      this.switching = false;
      if (this.heard === was) {
        // a solo or a mute among the stems (or a change called off before it happened): their gains
        this.applyLevels(c.currentTime, RAMP);
        this.noteHeard("solo", decoded, since, c.currentTime);
      } else {
        // the release ↔ the stems: the tracks joining start at T, lined up, the ones leaving stop once faded
        const T = c.currentTime + SOON, from = was === "release" ? [0] : this.stemTracks;
        this.sched!.setActive([...from, ...this.activeTracks()], T);
        this.sched!.setActive(this.activeTracks(), T, T + SWITCH);
        this.sched!.tick();
        this.applyLevels(T, SWITCH);
        this.noteHeard("switch", decoded, since, T);
      }
      this.fetchWanted();
      this.emit();
    };
    if (decoded) return apply();
    this.switching = true;
    this.emit();
    void this.readyFor(need, at, () => id === this.change && this.state === "playing").then(apply);
  }

  warm(song: number) {
    if (this.state === "idle") this.cue = song;
    if (this.warmed) return;
    this.warmed = true;
    this.fetchWanted();
  }

  stemAt(insert: number, song: number): StemState {
    const t = this.byInsert.get(insert);
    if (t == null) return "silent";
    const k = this.tracks[t].segs.findIndex((x) => song >= x.start && song < x.end);
    if (k < 0) return "silent";
    return this.buffers.has(`${t}:${k}`) ? "ready" : "arriving";
  }

  limiting(): number {
    return this.heard === "stems" && this.state === "playing" ? this.limitingDb : 0;
  }

  /** The context time being heard now (the output's own timestamp where there is one), less the limiter's lookahead:
   *  everything's held back by it. */
  private heardTime(): number {
    const c = this.ctx!;
    const ts = c.getOutputTimestamp?.();
    const t = ts && ts.contextTime && ts.performanceTime ? ts.contextTime + (performance.now() - ts.performanceTime) / 1000 : c.currentTime - (c.outputLatency || c.baseLatency || 0);
    return t - this.pathDelay;
  }

  /** The song time being heard (seconds), or null when nothing plays. While starting: where it will start. */
  position(): number | null {
    if (this.state === "idle") return null;
    if (this.state === "starting") return this.asked?.song ?? null;
    return this.sched!.position(this.heardTime());
  }

  /** A segment of a track, decoded (the seam test reads them). */
  segment(t: number, k: number): Promise<AudioBuffer | null> {
    this.context();
    return this.load(t, k, true);
  }

  /** Lets every decoded segment go (between the long offline renders of the tests). */
  forget() {
    for (const key of [...this.buffers.keys()]) this.drop(key);
  }

  /** The song from `from` to `to` (seconds) rendered offline through the same pieces, gains, limiter and decoder offset
   *  as playing it: what the seam, sum and ramp tests listen to. `tracks` (the release, without them) play throughout
   *  at their own level. With `changes`, it starts as the release and each change of mix takes hold at its song time
   *  (null: the release; otherwise the stems that sound), as playing makes it: the tracks joining start there, part way
   *  in, the ones leaving stop once crossfaded out, and the gains ramp. With `seg`, that segment alone across the whole
   *  stretch, into its overlaps: the seam test's reference. `limit`: through the limiter (the release held back with
   *  it). */
  async render(from: number, to: number, o: { tracks?: number[]; seg?: number; changes?: { at: number; sounding: Set<number> | null }[]; limit?: boolean } = {}): Promise<AudioBuffer> {
    const ctx = this.context();
    this.calibrated ??= this.calibrate();
    await this.calibrated;
    const changes = [...(o.changes ?? [])].sort((a, b) => a.at - b.at);
    // the stretches each track plays: all of it, or (with changes) while what it's part of is heard
    const plays: { t: number; a: number; b: number }[] = [];
    if (changes.length) {
      let kind: Heard = "release", since = from;
      const close = (end: number) => (kind === "release" ? [0] : this.stemTracks).forEach((t) => plays.push({ t, a: since, b: Math.min(to, end) }));
      for (const c of changes) {
        const next: Heard = c.sounding ? "stems" : "release";
        if (next === kind) continue;
        close(c.at + SWITCH);
        [kind, since] = [next, c.at];
      }
      close(to);
    } else for (const t of o.tracks ?? [0]) plays.push({ t, a: from, b: to });
    const list: Piece[] = plays.flatMap(({ t, a, b }) => (o.seg == null ? pieces(this.tracks[t], t, a, b) : [{ track: t, seg: o.seg, a, b, fadeIn: FADE, fadeOut: FADE }]));
    await Promise.all(list.map((p) => this.load(p.track, p.seg, true)));
    const off = new OfflineAudioContext(2, Math.ceil((to - from) * ctx.sampleRate), ctx.sampleRate);
    const g = graphOf(off, this.tracks.length);
    this.applyPans(g, 0);
    if (o.limit) {
      const { node, delay } = await limiterFor(off, limiterUrl);
      g.stems.connect(node).connect(g.heard);
      g.delay.delayTime.value = delay;
    } else g.stems.connect(g.heard);
    if (changes.length) {
      let was: Heard = "release";
      this.tracks.forEach((_, t) => level(g, t, this.levelOf(t, null), 0, 0));
      for (const c of changes) {
        const now: Heard = c.sounding ? "stems" : "release";
        this.tracks.forEach((_, t) => level(g, t, this.levelOf(t, c.sounding), c.at - from, now === was ? RAMP : SWITCH));
        was = now;
      }
    } else plays.forEach(({ t }) => level(g, t, 1, 0, 0));
    for (const p of list) if (this.buffers.has(`${p.track}:${p.seg}`)) this.startPiece(p, p.a - from, off, g.track[p.track]);
    return off.startRendering();
  }

  private taps: Scopes | null = null;
  scopes(): Scopes | null {
    if (this.taps || !this.ctx || !this.graph) return this.taps;
    const ctx = this.ctx, split = ctx.createChannelSplitter(2);
    const tap = (fft: number) => {
      const a = ctx.createAnalyser();
      a.fftSize = fft;
      a.smoothingTimeConstant = 0;
      return a;
    };
    const left = tap(2048), right = tap(2048), mono = tap(8192); // (8,192: a bin every 5.4 Hz, so the sub's notes part)
    mono.minDecibels = -96;
    mono.maxDecibels = -6;
    this.graph.heard.connect(split);
    split.connect(left, 0);
    split.connect(right, 1);
    this.graph.heard.connect(mono); // (an analyser hears its input summed to mono)
    return (this.taps = { left, right, mono, sampleRate: ctx.sampleRate });
  }

  async hit(channel: number): Promise<boolean> {
    const h = this.tx.manifest.hits?.find((x) => x.channels.includes(channel));
    if (!h) return false;
    const ctx = this.awake();
    let buf = this.hits.get(h.file);
    if (!buf) {
      buf = this.get(this.tx.base + h.file)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
        .then((b) => ctx.decodeAudioData(b))
        .catch(() => null);
      this.hits.set(h.file, buf);
    }
    const [b] = await Promise.all([buf, this.limiterIn]);
    if (!b) this.hits.delete(h.file); // (asked for again next time)
    if (!b || this.ctx !== ctx || !this.graph) return false;
    // into the stems' limiter at the stems' gain, as loud as the insert's stem
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = b;
    g.gain.value = this.matched;
    src.connect(g).connect(this.graph.stems);
    src.onended = () => {
      src.disconnect();
      g.disconnect();
    };
    src.start();
    this.hitsPlayed++;
    return true;
  }

  dispose() {
    this.pause();
    this.subs.clear();
    void this.ctx?.close();
    this.ctx = null;
    this.taps = null;
    this.buffers.clear();
  }
}
