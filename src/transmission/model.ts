// What the page reads from a Song: time as FL counts it, the mixer as a tree, an insert's notes. Pure; no React.
//
// The timeline's unit is FL's tick, counted from the stretch's start: the Song's clips and notes are in ticks already,
// and the timeline's whole-unit rounding (a seek, a selection) lands exactly on one.
import type { Rgb, Song, SongChannel, SongClip, SongInsert } from "./types";

export const rgb = (c: Rgb | null | undefined, alpha = 1) => (c ? `rgba(${c[0]},${c[1]},${c[2]},${alpha})` : null);

/** A song's clock: ticks from the stretch's start, to bars, beats and seconds. */
export interface Clock {
  ppq: number;
  barTicks: number;
  beatTicks: number;
  beatsPerBar: number;
  length: number; // ticks in the stretch
  firstBar: number; // FL's bar where the stretch starts
  tempo: number;
  unitMs: number; // a tick's length, when it plays
}

export function clockOf(song: Song): Clock {
  const [num, den] = song.timesig;
  const beatTicks = Math.round((song.ppq * 4) / (den || 4));
  return {
    ppq: song.ppq, barTicks: song.barTicks, beatTicks, beatsPerBar: num || 4,
    length: song.stretch.end - song.stretch.start, firstBar: song.stretch.firstBar, tempo: song.tempo,
    unitMs: 60000 / (song.tempo * song.ppq),
  };
}

/** A time as a person reads it: bar (from the song's start, as 1), beat, tick: "33", "33.2", "33.2.40". */
export function barsBeats(c: Clock, t: number): string {
  const tt = Math.max(0, Math.round(t));
  const bar = Math.floor(tt / c.barTicks) + 1, within = tt % c.barTicks;
  const beat = Math.floor(within / c.beatTicks) + 1, tick = within % c.beatTicks;
  return tick ? `${bar}.${beat}.${tick}` : beat > 1 ? `${bar}.${beat}` : `${bar}`;
}

/** "33", "33.2" or "33.2.40" back to ticks (null when it isn't one). */
export function parseBarsBeats(c: Clock, s: string): number | null {
  const m = /^(\d+)(?:\.(\d+)(?:\.(\d+))?)?$/.exec(s.trim());
  if (!m) return null;
  const [bar, beat, tick] = [Number(m[1]), Number(m[2] ?? 1), Number(m[3] ?? 0)];
  if (bar < 1 || beat < 1 || beat > c.beatsPerBar || tick >= c.beatTicks) return null;
  return (bar - 1) * c.barTicks + (beat - 1) * c.beatTicks + tick;
}

export const seconds = (c: Clock, t: number) => (t / c.ppq) * (60 / c.tempo);

export function clockTime(c: Clock, t: number): string {
  const s = seconds(c, t);
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, "0")}`;
}

/** The readout's first line: the song's bar and beat, FL's own bar where they differ, and the time. */
export function readout(c: Clock, t: number): string {
  const fl = c.firstBar > 1 ? ` ✼ FL bar ${Math.floor(t / c.barTicks) + c.firstBar}` : "";
  return `bar ${barsBeats(c, t)}${fl} ✼ ${clockTime(c, t)}`;
}

/** The playhead's counter over the playlist, as FL's own: bar, beat and tick always, each as wide as the song's
 *  longest ("bar  9.1.00 ✼ 0:12.40" under "bar 55.3.48 ✼ 0:59.32"), so in a fixed-width font it never shifts while it
 *  counts. */
export function counter(c: Clock, t: number): string {
  const tt = Math.max(0, Math.round(t));
  const bar = Math.floor(tt / c.barTicks) + 1, within = tt % c.barTicks;
  const beat = Math.floor(within / c.beatTicks) + 1, tick = within % c.beatTicks;
  const lastBar = Math.floor(c.length / c.barTicks) + 1;
  const pad = (n: number, most: number, fill = " ") => String(n).padStart(String(most).length, fill);
  const fl = c.firstBar > 1 ? ` ✼ FL bar ${pad(Math.floor(tt / c.barTicks) + c.firstBar, lastBar + c.firstBar - 1)}` : "";
  const s = seconds(c, tt), most = seconds(c, c.length);
  return `bar ${pad(bar, lastBar)}.${beat}.${pad(tick, c.beatTicks - 1, "0")}${fl} ✼ ${pad(Math.floor(s / 60), Math.floor(most / 60))}:${(s % 60).toFixed(2).padStart(5, "0")}`;
}

/** The ruler's step: sixteenths, eighths and beats close up, then a bar, doubling. */
export function grid(c: Clock, raw: number): number {
  const steps = [c.beatTicks / 4, c.beatTicks / 2, c.beatTicks];
  for (let b = c.barTicks; b <= c.barTicks * 1024; b *= 2) steps.push(b);
  return steps.find((s) => s >= raw) ?? steps[steps.length - 1];
}

/** Every insert with the inserts that play into it, Master first: as the sound runs, back to front. */
export interface TreeNode {
  insert: SongInsert;
  depth: number;
  children: TreeNode[];
  /** sends it makes besides the one it hangs from: to another bus, or sidechain-only (level 0) */
  also: { to: number; level: number }[];
}

/** Where each insert hangs in the mixer: the first insert it sends sound to (a send above 0), or null for one that
 *  sends nowhere audible (it stands at the root beside the Master, as the Master does). */
export function mixerParents(song: Song): Map<number, number | null> {
  const by = new Map(song.inserts.map((i) => [i.index, i]));
  const parent = new Map<number, number | null>([[0, null]]);
  for (const i of song.inserts) {
    if (i.index === 0) continue;
    const audible = i.routes.find((r) => r.level > 0 && by.has(r.to) && r.to !== i.index);
    parent.set(i.index, audible ? audible.to : null);
  }
  // (a loop, which FL won't make, would hang nothing from anything: cut it at the root)
  for (const k of [...parent.keys()]) {
    if (k === 0) continue;
    const seen = new Set<number>();
    for (let p = parent.get(k); p != null && p !== 0; p = parent.get(p)) {
      if (seen.has(p) || p === k) {
        parent.set(k, null);
        break;
      }
      seen.add(p);
    }
  }
  return parent;
}

/** The mixer as a tree, each insert under the one it hangs from (mixerParents). */
export function mixerTree(song: Song): TreeNode[] {
  const parent = mixerParents(song);
  const node = (i: SongInsert, depth: number): TreeNode => {
    const hang = parent.get(i.index);
    const kids = song.inserts.filter((c) => c.index !== 0 && parent.get(c.index) === i.index).sort((a, b) => a.index - b.index);
    return { insert: i, depth, children: kids.map((k) => node(k, depth + 1)), also: i.routes.filter((r) => r.to !== hang || r.level === 0) };
  };
  const roots = song.inserts.filter((i) => i.index === 0 || parent.get(i.index) == null).sort((a, b) => a.index - b.index);
  return roots.map((r) => node(r, 0));
}

/** The tree as rows, depth first. */
export function treeRows(nodes: TreeNode[]): TreeNode[] {
  return nodes.flatMap((n) => [n, ...treeRows(n.children)]);
}

/** A note on the timeline: where it starts (ticks from the stretch's start), how long, its key and velocity. */
export interface PlacedNote {
  t: number;
  length: number;
  key: number;
  vel: number;
  channel: number;
  muted: boolean; // its clip is muted
}

/** The notes the channels play, placed where their pattern clips put them: each clip shows its pattern from start to
 *  end. Notes of muted clips are kept, marked. */
export function notesOf(song: Song, channels: Set<number>): PlacedNote[] {
  const pats = new Map(song.patterns.map((p) => [p.id, p]));
  const out: PlacedNote[] = [];
  for (const c of song.clips) {
    if (c.pattern === undefined) continue;
    const p = pats.get(c.pattern);
    if (!p) continue;
    const a = c.start ?? 0, b = c.end ?? Infinity;
    for (let k = 0; k < p.notes.length; k += 5) {
      const [pos, length, key, vel, ch] = p.notes.slice(k, k + 5);
      if (!channels.has(ch) || pos < a || pos >= b) continue;
      out.push({ t: c.pos - song.stretch.start + pos - a, length: Math.min(length, b - pos), key, vel, channel: ch, muted: c.muted });
    }
  }
  return out.sort((x, y) => x.t - y.t || x.key - y.key);
}

const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
/** A MIDI key's name as FL writes it (60 is C5). */
export const keyName = (k: number) => `${NAMES[((k % 12) + 12) % 12]}${Math.floor(k / 12)}`;

/** What a clip is called and what it is. */
export function clipName(song: Song, c: SongClip, chans: Map<number, SongChannel>): { name: string; kind: "pattern" | "audio" | "automation" | "other" } {
  if (c.pattern !== undefined) {
    const p = song.patterns.find((x) => x.id === c.pattern);
    return { name: p?.name ?? `pattern ${c.pattern}`, kind: "pattern" };
  }
  const ch = chans.get(c.channel ?? -1);
  return { name: ch?.name ?? `channel ${c.channel}`, kind: ch?.kind === "automation" ? "automation" : ch?.kind === "audio clip" ? "audio" : "other" };
}

/** An insert's fader as FL's own percentage (the Song's volume is FL's value over 12,800). FL's fader isn't a plain
 *  gain, so no dB is claimed from it. */
export const faderPct = (v: number) => `${Math.round(v * 100)}%`;

/** FL's pan as saved, as left or right of centre (its mixer's ±6,400 is ±100%). */
export const panText = (p: number) => (p === 0 ? "centre" : `${Math.round(Math.abs(p) / 64)}% ${p < 0 ? "left" : "right"}`);
