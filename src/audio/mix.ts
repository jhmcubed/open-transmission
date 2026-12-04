// Solo and mute, as FL's mixer runs: by every route an insert sends sound on, not only the one it hangs from. Pure.
//
// A stem sounds when one of its ways to the Master says so. Along a way, the nearest S or M decides it (an insert with
// both: the S); a way with neither sounds while nothing's soloed. So soloing a bus solos everything that feeds it by
// any route, muting a bus mutes what can only get to the Master through it, a mute inside a soloed bus still mutes,
// and a solo inside a muted bus still plays. A send bus (a reverb's; MixerGraph) isn't in the stems, so what's sent to
// it reaches the Master in them the other way: soloing a send plays what's sent to it (as it is, without what the send adds),
// and a way through a send makes nothing sound by itself, nor does a mute on one silence anything.

import type { MixerGraph } from "../transmission/model";

export interface Mix {
  solo: number[];
  mute: number[];
}

export const NO_MIX: Mix = { solo: [], mute: [] };

/** Nothing soloed or muted: the release plays. */
export const isRelease = (m: Mix) => m.solo.length === 0 && m.mute.length === 0;

/** Whether `insert` sounds under `m`, by any of its ways to the Master through `g`. */
export function sounds(insert: number, m: Mix, g: MixerGraph): boolean {
  const solo = new Set(m.solo), mute = new Set(m.mute);
  const memo = new Map<string, boolean>();
  // sent: this way has passed through a send, so only an S further on makes it sound
  const way = (n: number, sent: boolean): boolean => {
    if (solo.has(n)) return true;
    if (mute.has(n)) return false;
    const key = `${n} ${sent}`;
    const got = memo.get(key);
    if (got != null) return got;
    memo.set(key, false); // (a loop, which FL won't make)
    const outs = g.to.get(n) ?? [];
    const r = outs.length ? outs.some((t) => way(t, sent || g.sends.has(t))) : !sent && solo.size === 0;
    memo.set(key, r);
    return r;
  };
  return way(insert, false);
}

/** The stems that sound under `m` (null: nothing's soloed or muted, so it's the release). */
export function sounding(stems: number[], m: Mix, g: MixerGraph): Set<number> | null {
  return isRelease(m) ? null : new Set(stems.filter((s) => sounds(s, m, g)));
}

/** S or M switched on an insert: on if it was off, off if it was on. */
export function toggle(m: Mix, kind: "solo" | "mute", insert: number): Mix {
  const list = m[kind].includes(insert) ? m[kind].filter((i) => i !== insert) : [...m[kind], insert].sort((a, b) => a - b);
  return { ...m, [kind]: list };
}

/** The inserts with a stem at or under them, by any route: the ones S and M do anything for. */
export function withStems(stems: number[], g: MixerGraph): Set<number> {
  const out = new Set<number>();
  const walk = (n: number) => {
    if (out.has(n)) return;
    out.add(n);
    for (const t of g.to.get(n) ?? []) walk(t);
  };
  for (const s of stems) walk(s);
  return out;
}

// The faders and pan knobs, moved by the listener. The stems were rendered with every fader and knob where the project
// saved it, each insert as it leaves its own fader and without the buses: so a fader moved is a gain on its own stem,
// and a bus's fader moved is a gain on every stem under it, against where they were. That's exact for the stems' own
// faders; a bus's effects (a compressor, say) would have heard the change and answered it, which no gain can redo.

/** FL's fader law: a fader's gain from its value over 12,800 (1: 0 dB; 1.25, the top: +5.5 dB). Measured on FL's send
 *  knobs (ghillie's balein.py), and its faders follow it within 0.1 dB. */
export const FADER_LAW = 2.832;
export const FADER_TOP = 1.25;
export const PAN_FULL = 6400; // FL's pan as saved, at full left or right

export const faderGain = (v: number) => Math.pow(Math.max(0, v), FADER_LAW);

/** A fader's value as dB ("−∞" at the bottom). */
export function faderDb(v: number): string {
  if (v <= 0.0005) return "−∞ dB";
  const db = 20 * Math.log10(faderGain(v));
  return `${db > 0.05 ? "+" : ""}${db.toFixed(1).replace("-", "−")} dB`;
}

/** The faders and knobs the listener has moved, by insert: FL's values (volume over 12,800, pan as saved). */
export type Desk = Map<number, { volume: number; pan: number }>;

export interface Saved {
  index: number;
  volume: number;
  pan: number;
}

/** Each stem's gain and pan against how it was rendered, under the desk: its own fader and every bus's above it as a
 *  gain, its own knob and the buses' as a pan added (FL's pan, ±6,400, as −1 to 1). Only the stems the desk changes. */
export function trims(stems: number[], desk: Desk, saved: Saved[], parents: Map<number, number | null>): Map<number, { gain: number; pan: number }> {
  const out = new Map<number, { gain: number; pan: number }>();
  if (!desk.size) return out;
  const by = new Map(saved.map((s) => [s.index, s]));
  for (const s of stems) {
    let gain = 1, pan = 0;
    const seen = new Set<number>();
    for (let n: number | null | undefined = s; n != null && !seen.has(n); n = parents.get(n)) {
      seen.add(n);
      const d = desk.get(n), o = by.get(n);
      if (!d || !o) continue;
      // (a fader saved all the way down left its stem silent: nothing to raise)
      if (faderGain(o.volume) > 0) gain *= faderGain(d.volume) / faderGain(o.volume);
      pan += (d.pan - o.pan) / PAN_FULL;
    }
    pan = Math.max(-1, Math.min(1, pan));
    if (Math.abs(gain - 1) > 1e-6 || Math.abs(pan) > 1e-6) out.set(s, { gain, pan });
  }
  return out;
}

/** The desk with one insert's fader or knob set (back where it was saved: off the desk). */
export function setDesk(desk: Desk, saved: Saved, to: { volume?: number; pan?: number } | null): Desk {
  const next = new Map(desk);
  const was = desk.get(saved.index) ?? { volume: saved.volume, pan: saved.pan };
  const v = to ? { volume: to.volume ?? was.volume, pan: to.pan ?? was.pan } : null;
  if (!v || (Math.abs(v.volume - saved.volume) < 1e-4 && Math.abs(v.pan - saved.pan) < 0.5)) next.delete(saved.index);
  else next.set(saved.index, v);
  return next;
}
