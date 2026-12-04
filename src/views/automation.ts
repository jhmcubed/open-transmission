// The song's automation clips as the page plays them: each clip's curve (drawn in the playlist), and for everything an
// automation clip moves (a fader, a pan knob, a slot's mix, a send, a plugin's parameter) its value at any moment, as
// FL would have it there. The sound needs none of it (the stems were rendered with their automation): this is what
// ghillie sees move in his own FL while the song plays. No React, no DOM.
import { faderDb } from "../audio/mix";
import { faderPct, panText } from "../transmission/model";
import type { Song, SongAutoTarget } from "../transmission/types";

/** How a segment between two points bends: FL's single curve, its tension -1 to 1 (0: a straight line). The bend's
 *  size is matched by eye, not decoded: déjà vu's rising curves carry negative tension and its falling ones positive,
 *  drawn the same way round, which this keeps. */
export function bend(x: number, tension: number): number {
  if (!tension) return x;
  return Math.pow(x, Math.pow(2, -tension * 4));
}

/** A clip's value (0-1) at `beat` beats from its start: its points are [beat, value, tension] flat, the tension of
 *  each bending the segment that ends at it. Before the first point: its value; after the last: the last's. */
export function curveAt(points: number[], beat: number): number {
  const n = points.length / 3;
  if (!n) return 0;
  if (beat <= points[0]) return points[1];
  for (let k = 1; k < n; k++) {
    const b1 = points[k * 3];
    if (beat < b1) {
      const b0 = points[k * 3 - 3], v0 = points[k * 3 - 2], v1 = points[k * 3 + 1];
      const x = b1 > b0 ? (beat - b0) / (b1 - b0) : 1;
      return v0 + (v1 - v0) * bend(x, points[k * 3 + 2]);
    }
  }
  return points[n * 3 - 2];
}

/** One clip of an automation lane: where it sits (ticks from the stretch's start), where in its points it starts. */
export interface AutoClip {
  a: number;
  b: number;
  offset: number; // ticks
  points: number[];
}

/** Everything that moves one thing, in the order they play: FL's last clip to start is the one in charge. */
export interface AutoLane {
  key: string;
  target: SongAutoTarget;
  names: string[]; // the clips' names
  clips: AutoClip[];
}

/** A target's key: what it is and where, "volume:68", "mix:68:4", "send:68:72", "param:25:5:1". */
export function targetKey(t: SongAutoTarget): string {
  return [t.what, t.insert, t.slot, t.to, t.param].filter((x) => x !== undefined).join(":");
}

export function autoLanes(song: Song): AutoLane[] {
  const lanes = new Map<string, AutoLane>();
  const chans = new Map(song.channels.map((c) => [c.index, c]));
  const s0 = song.stretch.start;
  for (const c of song.clips) {
    const ch = c.channel !== undefined ? chans.get(c.channel) : undefined;
    if (!ch?.auto || c.muted) continue;
    for (const target of ch.auto.targets) {
      const key = targetKey(target);
      const lane = lanes.get(key) ?? { key, target, names: [], clips: [] };
      if (!lane.names.includes(ch.name)) lane.names.push(ch.name);
      lane.clips.push({ a: c.pos - s0, b: c.pos - s0 + c.length, offset: c.offset ?? 0, points: ch.auto.points });
      lanes.set(key, lane);
    }
  }
  for (const l of lanes.values()) l.clips.sort((x, y) => x.a - y.a);
  return [...lanes.values()];
}

/** A lane's value (0-1) at tick t: the last clip to start by then, where it is, or where it ended; null before the
 *  first (the value saved with the project stands). */
export function laneValue(lane: AutoLane, t: number, ppq: number): number | null {
  let at: AutoClip | null = null;
  for (const c of lane.clips) {
    if (c.a > t) break;
    at = c;
  }
  if (!at) return null;
  return curveAt(at.points, (at.offset + Math.min(t, at.b) - at.a) / ppq);
}

/** A value in the units the page keeps the target in: a fader or send level as FL's fader over 12,800 (1 = 100%,
 *  1.25 at the top), a pan as FL's ±6,400, a mix 0-1, anything else as it is. */
export function asTarget(what: SongAutoTarget["what"], v: number): number {
  if (what === "volume" || what === "send") return v * 1.25;
  if (what === "pan") return Math.round((v * 2 - 1) * 6400);
  return v;
}

/** A value as the insert panel shows it. */
export function valueText(what: SongAutoTarget["what"], v: number): string {
  const x = asTarget(what, v);
  if (what === "volume") return `${faderPct(x)} (${faderDb(x)})`;
  if (what === "pan") return panText(x);
  return `${Math.round(x * 100)}%`;
}

/** What a target is, said on its insert's panel. */
export function targetText(t: SongAutoTarget, song: Song): string {
  const ins = song.inserts.find((i) => i.index === t.insert);
  const slot = (k?: number) => {
    const s = k === undefined ? undefined : ins?.slots.find((x) => x.slot === k);
    return `slot ${(k ?? 0) + 1}${s ? ` (${s.plugin})` : ""}`;
  };
  if (t.what === "volume") return "the fader";
  if (t.what === "pan") return "the pan";
  if (t.what === "mix") return `${slot(t.slot)}'s mix`;
  if (t.what === "send") return `the send to ${song.inserts.find((i) => i.index === t.to)?.name ?? `insert ${t.to}`}`;
  if (t.what === "param") return `${slot(t.slot)}, parameter ${t.param}`;
  return `the insert's own parameter ${t.param}`;
}
