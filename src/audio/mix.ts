// Solo and mute, as the mixer tree runs (each insert under the one it sends its sound to). Pure.
//
// The nearest S or M on the way from a stem up to the root decides it: an S there and it sounds, an M and it's silent
// (an insert with both: the S). With any S on anywhere, a stem with neither above it is silent. So soloing a bus solos
// everything that feeds it, muting a bus mutes it, a mute inside a soloed bus still mutes, and a solo inside a muted
// bus still plays.

export interface Mix {
  solo: number[];
  mute: number[];
}

export const NO_MIX: Mix = { solo: [], mute: [] };

/** Nothing soloed or muted: the release plays. */
export const isRelease = (m: Mix) => m.solo.length === 0 && m.mute.length === 0;

/** Whether `insert` sounds under `m`, walking `parents` (mixerParents) up to the root. */
export function sounds(insert: number, m: Mix, parents: Map<number, number | null>): boolean {
  const solo = new Set(m.solo), mute = new Set(m.mute);
  const seen = new Set<number>();
  for (let n: number | null | undefined = insert; n != null && !seen.has(n); n = parents.get(n)) {
    seen.add(n);
    if (solo.has(n)) return true;
    if (mute.has(n)) return false;
  }
  return solo.size === 0;
}

/** The stems that sound under `m` (null: nothing's soloed or muted, so it's the release). */
export function sounding(stems: number[], m: Mix, parents: Map<number, number | null>): Set<number> | null {
  return isRelease(m) ? null : new Set(stems.filter((s) => sounds(s, m, parents)));
}

/** S or M switched on an insert: on if it was off, off if it was on. */
export function toggle(m: Mix, kind: "solo" | "mute", insert: number): Mix {
  const list = m[kind].includes(insert) ? m[kind].filter((i) => i !== insert) : [...m[kind], insert].sort((a, b) => a - b);
  return { ...m, [kind]: list };
}

/** The inserts with a stem at or under them: the ones S and M do anything for. */
export function withStems(stems: number[], parents: Map<number, number | null>): Set<number> {
  const out = new Set<number>();
  for (const s of stems) {
    const seen = new Set<number>();
    for (let n: number | null | undefined = s; n != null && !seen.has(n); n = parents.get(n)) {
      seen.add(n);
      out.add(n);
    }
  }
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
