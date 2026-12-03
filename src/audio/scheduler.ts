// The look-ahead scheduler: which piece of which segment starts at what context time. Pure: the clock, the decoder and
// Web Audio come in as hooks, so a fake clock tests it (tests/scheduler.test.ts) and the engine runs it for real.
//
// Song time is in seconds from the stretch's start, on the stems' clock. A playback is a list of spans, each a stretch
// of song time from a context time; a loop adds its stretch again before it ends. Every track's segments overlap their
// neighbours (transmit's `pre` and `post`), and joined ones crossfade over XF at the seam, centred on it. Only the
// active tracks play (the release, or the stems): one that joins mid-playback starts at the moment it joins, part way
// into its piece, and one that leaves stops there.

export const XF = 0.005; // the crossfade where two segments join (both carry the same audio there)
export const FADE = 0.01; // a start or a stop in the middle of the sound: a seek, a pause, a loop's ends
export const LOOKAHEAD = 2; // seconds of sound started ahead of the clock
export const FETCH_AHEAD = 15; // seconds of segments decoded ahead
export const MARGIN = 0.005; // the soonest a source can be started from now

/** A segment in song seconds: what it's for [start, end), and the overlap it carries either side. */
export interface Seg {
  start: number;
  end: number;
  pre: number;
  post: number;
}

export interface Track {
  id: string;
  segs: Seg[];
}

/** A stretch of one segment to play: song time [a, b), fading in and out over the given seconds. */
export interface Piece {
  track: number;
  seg: number;
  a: number;
  b: number;
  fadeIn: number;
  fadeOut: number;
}

export interface Span {
  uid: number;
  ctx0: number; // the context time song0 is played at
  song0: number;
  song1: number;
}

export interface Hooks<H> {
  now(): number; // the context's time
  ready(track: number, seg: number): boolean;
  /** decode it: it's needed by context time `by` */
  want(track: number, seg: number, by: number): void;
  /** start a piece at context time `when`, `skip` seconds into it (a late start) */
  start(p: Piece, when: number, skip: number): H;
  stop(h: H, at: number): void;
  /** whether a track is heard now (a late piece of one that's silent isn't counted late); every track, without it */
  heard?(track: number): boolean;
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

/** The pieces of a track's segments that play song time [from, to). */
export function pieces(t: Track, track: number, from: number, to: number): Piece[] {
  const out: Piece[] = [];
  const segs = t.segs;
  for (let k = 0; k < segs.length; k++) {
    const s = segs[k];
    if (s.end + XF <= from || s.start - XF >= to) continue;
    const joinedPrev = k > 0 && near(segs[k - 1].end, s.start) && s.pre >= XF / 2;
    const joinedNext = k + 1 < segs.length && near(segs[k + 1].start, s.end) && s.post >= XF / 2;
    const lo = joinedPrev ? s.start - XF / 2 : s.start, hi = joinedNext ? s.end + XF / 2 : s.end;
    const a = Math.max(lo, from), b = Math.min(hi, to);
    if (b - a <= 1e-9) continue;
    out.push({ track, seg: k, a, b, fadeIn: a > lo + 1e-9 ? FADE : joinedPrev ? XF : 0, fadeOut: b < hi - 1e-9 ? FADE : joinedNext ? XF : 0 });
  }
  return out;
}

export class Scheduler<H> {
  spans: Span[] = [];
  loop: [number, number] | null = null;
  /** pieces that started after their time, or never */
  late = 0;
  /** every piece started, in order (the engine's own record; tests read it) */
  started = 0;
  private uid = 0;
  private live = new Map<string, { h: H; end: number; track: number }>();
  private active: Set<number> | null = null; // null: every track
  private joined = new Map<number, number>(); // a track that joined mid-playback: the context time it did
  private done = new Set<string>();
  private behind = new Set<string>();

  private tracks: Track[];
  private length: number;
  private hooks: Hooks<H>;

  constructor(tracks: Track[], length: number, hooks: Hooks<H>) {
    this.tracks = tracks;
    this.length = length;
    this.hooks = hooks;
  }

  get playing() {
    return this.spans.length > 0;
  }

  /** Which tracks play: those joining start at context time `join` (part way into their pieces, faded in), those
   *  leaving stop at `leave`. */
  setActive(tracks: Iterable<number>, join: number, leave = join) {
    const next = new Set(tracks);
    for (const t of next) if (this.active && !this.active.has(t)) this.joined.set(t, join);
    for (const [key, v] of this.live)
      if (!next.has(v.track)) {
        this.hooks.stop(v.h, leave);
        this.live.delete(key);
      }
    // (a track that comes back plays its pieces again, from where it rejoins)
    const own = (key: string) => !next.has(Number(key.split(":")[1]));
    for (const key of [...this.done]) if (own(key)) this.done.delete(key);
    for (const key of [...this.behind]) if (own(key)) this.behind.delete(key);
    this.active = next;
  }

  private heard(track: number) {
    return this.hooks.heard?.(track) ?? true;
  }

  isActive(track: number) {
    return !this.active || this.active.has(track);
  }

  /** Plays from song time `song`, heard from context time `at`. Whatever was playing stops there. */
  play(song: number, at: number) {
    this.stop(at);
    const [a, b] = this.loop ?? [0, this.length];
    const inLoop = this.loop && song >= a && song < b;
    this.spans = [{ uid: ++this.uid, ctx0: at, song0: song, song1: inLoop ? b : this.length }];
    this.tick();
  }

  /** Stops everything at context time `at` (each source fades over FADE from there). */
  stop(at: number) {
    for (const { h } of this.live.values()) this.hooks.stop(h, at);
    this.live.clear();
    this.done.clear();
    this.behind.clear();
    this.joined.clear();
    this.spans = [];
  }

  /** The song time heard at context time `c` (null when nothing plays). Before the first span starts: its start. */
  position(c: number): number | null {
    if (!this.spans.length) return null;
    let s = this.spans[0];
    for (const x of this.spans) if (x.ctx0 <= c) s = x;
    return Math.min(s.song1, s.song0 + Math.max(0, c - s.ctx0));
  }

  /** When the last span ends, in context time (Infinity while a loop goes round). */
  get ends(): number {
    const last = this.spans[this.spans.length - 1];
    if (!last) return -Infinity;
    if (this.loop && near(last.song1, this.loop[1])) return Infinity;
    return last.ctx0 + (last.song1 - last.song0);
  }

  /** Run every 50 ms or so: starts what's due within LOOKAHEAD, asks for what's due within FETCH_AHEAD. */
  tick() {
    if (!this.spans.length) return;
    const now = this.hooks.now();
    // a loop: its stretch again, from the moment the last one ends
    for (let last = this.spans[this.spans.length - 1]; this.loop && near(last.song1, this.loop[1]); last = this.spans[this.spans.length - 1]) {
      const end = last.ctx0 + (last.song1 - last.song0);
      if (end > now + FETCH_AHEAD) break;
      this.spans.push({ uid: ++this.uid, ctx0: end, song0: this.loop[0], song1: this.loop[1] });
    }
    // spans long gone
    while (this.spans.length > 1 && this.spans[1].ctx0 + 1 < now) this.spans.shift();
    for (const span of this.spans) {
      this.tracks.forEach((t, ti) => {
        if (!this.isActive(ti)) return;
        const joined = this.joined.get(ti) ?? -Infinity;
        for (const p of pieces(t, ti, span.song0, span.song1)) {
          const key = `${span.uid}:${ti}:${p.seg}`;
          if (this.done.has(key)) continue;
          const when = span.ctx0 + (p.a - span.song0), end = span.ctx0 + (p.b - span.song0);
          const from = Math.max(when, joined); // (a track that joined mid-piece starts where it joined)
          if (end <= from + 1e-9) {
            // all of it before the track joined: nothing to play
            this.done.add(key);
            continue;
          }
          if (end <= now + MARGIN) {
            // its whole stretch went by unplayed
            this.done.add(key);
            if (!this.behind.has(key) && this.heard(ti)) this.late++;
            continue;
          }
          if (from > now + LOOKAHEAD) {
            if (from < now + FETCH_AHEAD && !this.hooks.ready(ti, p.seg)) this.hooks.want(ti, p.seg, from);
            continue;
          }
          if (!this.hooks.ready(ti, p.seg)) {
            this.hooks.want(ti, p.seg, from);
            if (from < now + MARGIN && !this.behind.has(key)) {
              this.behind.add(key);
              if (this.heard(ti)) this.late++;
            }
            continue;
          }
          const at = Math.max(from, now + MARGIN);
          if (at > from + 1e-9 && !this.behind.has(key)) {
            this.behind.add(key);
            if (this.heard(ti)) this.late++;
          }
          const skip = at - when;
          const piece = skip > 1e-9 ? { ...p, a: p.a + skip, fadeIn: FADE } : p;
          this.live.set(key, { h: this.hooks.start(piece, at, skip), end, track: ti });
          this.done.add(key);
          this.started++;
        }
      });
    }
    for (const [k, v] of this.live) if (v.end < now - 0.5) this.live.delete(k);
  }

  /** Whether a track's segment is playing or started to (the decode budget never lets those go). */
  holds(track: number, seg: number): boolean {
    for (const k of this.live.keys()) {
      const [, t, g] = k.split(":");
      if (Number(t) === track && Number(g) === seg) return true;
    }
    return false;
  }
}
