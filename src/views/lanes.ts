// The song's lanes for the timeline: a playlist track each (its clips, a pattern clip's notes small inside it, an audio
// clip's waveform, an automation clip's curve), and an insert's piano roll. Drawn on canvas; no React.
import type { Lane, LaneView } from "@jhmcubed/timeline/lanes";
import { clipName, keyName, rgb, seconds, type Clock, type PlacedNote } from "../transmission/model";
import { peakRange, type Peaks } from "../transmission/load";
import type { Song, SongChannel, SongClip, SongPattern } from "../transmission/types";
import { curveAt } from "./automation";

export const TRACK_HEIGHT = 30;
const HEAD = 12; // a clip's header strip, where its name is
export const NAMED = 22; // px: rows shorter than this leave their clips' names out (the strip would fill them)
const SMALL = "11px ui-monospace, 'Cascadia Mono', Menlo, Consolas, monospace";
const FALLBACK: [number, number, number] = [92, 102, 108];

/** Waveforms as they arrive: `get` what's there, `want` asks for an insert's (the page fetches it and redraws). */
export interface PeaksSource {
  get(insert: number): Peaks | null;
  want(insert: number): void;
  sampleRate: number;
}

interface Drawn {
  t: number;
  length: number;
  name: string;
  kind: "pattern" | "audio" | "automation" | "other";
  muted: boolean;
  color: [number, number, number];
  insert: number | null; // an audio clip's insert, for its waveform
  inserts: number[]; // the inserts its sound goes through, the most played first
  notes: number[] | null; // a pattern clip's notes in view: [t, length, key] flat, ticks from the stretch's start
  keys: [number, number];
  curve: { points: number[]; offset: number; ppq: number } | null; // an automation clip's
}

/** The inserts a clip's sound goes into: an audio clip's channel's, a pattern clip's channels' (the one with the most
 *  notes in it first). An automation clip's: the inserts it moves something on. */
export function clipInserts(c: SongClip, chans: Map<number, SongChannel>, pats: Map<number, SongPattern>): number[] {
  if (c.pattern === undefined) {
    const ch = c.channel !== undefined ? chans.get(c.channel) : undefined;
    if (ch?.kind === "automation") return [...new Set((ch.auto?.targets ?? []).map((x) => x.insert))];
    return ch ? [ch.insert] : [];
  }
  const p = pats.get(c.pattern), count = new Map<number, number>();
  const a = c.start ?? 0, b = c.end ?? Infinity;
  for (let k = 0; p && k < p.notes.length; k += 5) {
    if (p.notes[k] < a || p.notes[k] >= b) continue;
    const ch = chans.get(p.notes[k + 4]);
    if (ch && ch.kind !== "automation") count.set(ch.insert, (count.get(ch.insert) ?? 0) + 1);
  }
  return [...count].sort((x, y) => y[1] - x[1] || x[0] - y[0]).map(([i]) => i);
}

/** A playlist track's clips in the stretch, as ticks from its start, for finding the one under the pointer. */
export interface PlacedClip {
  t: number;
  length: number;
  name: string;
  inserts: number[];
}

export function placedClips(song: Song): Map<number, PlacedClip[]> {
  const chans = new Map(song.channels.map((c) => [c.index, c]));
  const pats = new Map(song.patterns.map((p) => [p.id, p]));
  const out = new Map<number, PlacedClip[]>();
  for (const c of song.clips) {
    const d = { t: c.pos - song.stretch.start, length: c.length, name: clipName(song, c, chans).name, inserts: clipInserts(c, chans, pats) };
    out.set(c.track, [...(out.get(c.track) ?? []), d]);
  }
  return out;
}

/** The clip on a track at a time (the last one drawn, on top, where they overlap). */
export function clipAt(clips: PlacedClip[] | undefined, t: number): PlacedClip | null {
  let hit: PlacedClip | null = null;
  for (const c of clips ?? []) if (c.t <= t && t < c.t + c.length) hit = c;
  return hit;
}

/** A lane for every playlist track the stretch shows, top to bottom, `height` px each (FL's track height handle). With
 *  `lit`, the clips whose sound goes through none of those inserts are drawn faint (the insert opened, and those under
 *  it). */
export function trackLanes(song: Song, clock: Clock, peaks?: PeaksSource, lit?: Set<number> | null, height = TRACK_HEIGHT): Lane[] {
  const chans = new Map(song.channels.map((c) => [c.index, c]));
  const pats = new Map(song.patterns.map((p) => [p.id, p]));
  const s0 = song.stretch.start;
  const byTrack = new Map<number, Drawn[]>();
  for (const c of song.clips) {
    const { name, kind } = clipName(song, c, chans);
    const ch: SongChannel | undefined = c.channel !== undefined ? chans.get(c.channel) : undefined;
    let notes: number[] | null = null, keys: [number, number] = [60, 60], color = ch?.color ?? null;
    if (c.pattern !== undefined) {
      const p = pats.get(c.pattern);
      color = p?.color ?? null;
      const a = c.start ?? 0, b = c.end ?? Infinity;
      notes = [];
      let lo = 127, hi = 0;
      for (let k = 0; p && k < p.notes.length; k += 5) {
        const pos = p.notes[k];
        if (pos < a || pos >= b) continue;
        notes.push(c.pos - s0 + pos - a, Math.min(p.notes[k + 1], b - pos), p.notes[k + 2]);
        lo = Math.min(lo, p.notes[k + 2]);
        hi = Math.max(hi, p.notes[k + 2]);
      }
      keys = lo <= hi ? [lo, hi] : [60, 60];
    }
    const d: Drawn = {
      t: c.pos - s0, length: c.length, name, kind, muted: c.muted, color: color ?? FALLBACK, notes, keys,
      insert: kind === "audio" && ch ? ch.insert : null,
      inserts: clipInserts(c, chans, pats),
      curve: ch?.auto?.points.length ? { points: ch.auto.points, offset: c.offset ?? 0, ppq: song.ppq } : null,
    };
    byTrack.set(c.track, [...(byTrack.get(c.track) ?? []), d]);
  }
  return song.tracks.map((tr) => {
    const clips = (byTrack.get(tr.index) ?? []).sort((a, b) => a.t - b.t);
    const label = tr.name ?? `Track ${tr.index + 1}`;
    return {
      id: `track-${tr.index}`,
      label: tr.on ? label : `${label} (off)`,
      height,
      swatch: rgb(tr.color) ?? undefined,
      draw: (ctx, v) => drawClips(ctx, v, clips, clock, peaks, lit),
      describe: (t) => {
        const here = clips.filter((c) => c.t <= t && t < c.t + c.length);
        const at = (c: Drawn) => (c.curve ? ` ${Math.round(curveAt(c.curve.points, (c.curve.offset + t - c.t) / c.curve.ppq) * 100)}%` : "");
        return here.length ? here.map((c) => `${c.name}${at(c)}${c.muted ? " (muted)" : ""}`).join(", ") : null;
      },
    } satisfies Lane;
  });
}

function drawClips(ctx: CanvasRenderingContext2D, v: LaneView, clips: Drawn[], clock: Clock, peaks?: PeaksSource, lit?: Set<number> | null) {
  const h = v.h;
  ctx.font = SMALL;
  ctx.textBaseline = "middle";
  for (const c of clips) {
    if (c.t + c.length < v.from || c.t > v.to) continue;
    const x0 = Math.max(-2, v.x(c.t)), x1 = Math.min(v.w + 2, v.x(c.t + c.length));
    const w = Math.max(1, x1 - x0);
    const [r, g, b] = c.color;
    // a clip wide enough for its name has a header strip, as FL draws one; what's in it sits underneath
    const head = w > 34 && h >= NAMED ? HEAD : 0, top = 1 + head, room = h - 2 - head;
    const faint = !!lit && !c.inserts.some((i) => lit.has(i));
    ctx.globalAlpha = (c.muted ? 0.32 : 1) * (faint ? 0.22 : 1);
    ctx.fillStyle = `rgba(${r},${g},${b},${c.kind === "automation" ? 0.16 : 0.3})`;
    ctx.fillRect(x0, 1, w, h - 2);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(x0, 1, w, 2);
    if (w > 2) ctx.fillRect(x0, 1, 1, h - 2);
    if (head) {
      ctx.fillStyle = `rgba(${r},${g},${b},0.45)`;
      ctx.fillRect(x0, 3, w, head - 2);
    }
    if (c.notes && c.notes.length && w > 3) {
      const [lo, hi] = c.keys, span = Math.max(1, hi - lo), nt = top + 2, nr = room - 4;
      ctx.fillStyle = "rgba(255,255,255,0.85)";
      for (let k = 0; k < c.notes.length; k += 3) {
        const x = v.x(c.notes[k]), e = v.x(c.notes[k] + c.notes[k + 1]);
        if (e < 0 || x > v.w) continue;
        ctx.fillRect(x, nt + nr - ((c.notes[k + 2] - lo) / span) * nr - 1, Math.max(1, e - x - 0.5), 1.5);
      }
    } else if (c.curve && w > 3) {
      // the curve, as FL draws an automation clip's: a line over a faint fill, the clip's height its 0-100%
      const { points, offset, ppq } = c.curve, bot = top + room - 1, span = room - 3;
      const px0 = Math.max(0, Math.floor(x0)), px1 = Math.min(v.w, Math.ceil(x1));
      ctx.beginPath();
      for (let px = px0; px <= px1; px++) {
        const tt = Math.min(c.t + c.length, Math.max(c.t, v.from + px * v.upp));
        const y = bot - curveAt(points, (offset + tt - c.t) / ppq) * span;
        if (px === px0) ctx.moveTo(px, y);
        else ctx.lineTo(px, y);
      }
      // (the line is the clip's colour, lightened, so a curve reads on any clip)
      ctx.strokeStyle = `rgb(${(r + 2 * 255) / 3},${(g + 2 * 255) / 3},${(b + 2 * 255) / 3})`;
      ctx.lineWidth = 1.25;
      ctx.stroke();
      ctx.lineTo(px1, bot);
      ctx.lineTo(px0, bot);
      ctx.closePath();
      ctx.fillStyle = `rgba(${r},${g},${b},0.35)`;
      ctx.fill();
    } else if (c.insert != null && peaks && w > 6) {
      const p = peaks.get(c.insert);
      if (!p) peaks.want(c.insert);
      else {
        ctx.fillStyle = "rgba(255,255,255,0.75)";
        // scaled to the track's own peak, so a quiet stem shows its shape as a loud one does
        const mid = top + room / 2, half = (room - 2) / 2, g = p.peak > 0 ? 1 / p.peak : 0, sr = peaks.sampleRate;
        for (let px = Math.max(0, Math.floor(x0)); px < Math.min(v.w, x1); px++) {
          const ta = v.from + px * v.upp;
          const [l, u] = peakRange(p, seconds(clock, ta) * sr, seconds(clock, ta + v.upp) * sr);
          const lo = l * g, hi = u * g;
          if (hi - lo > 0.004) ctx.fillRect(px, mid - hi * half, 1, Math.max(1, (hi - lo) * half));
        }
      }
    }
    if (head) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, 0, w - 2, h);
      ctx.clip();
      ctx.fillStyle = "#fff";
      ctx.fillText(c.name, Math.max(x0, 0) + 4, 2 + head / 2);
      ctx.restore();
    }
  }
  ctx.globalAlpha = 1;
}

/** An insert's notes by key, as FL's piano roll shows them: brighter the harder they're played. */
export function pianoRollLane(o: { id: string; label: string; notes: PlacedNote[]; color: string; swatch?: string }): Lane {
  const keys = o.notes.map((n) => n.key);
  const lo = (keys.length ? Math.min(...keys) : 60) - 1, hi = (keys.length ? Math.max(...keys) : 60) + 1;
  const rows = hi - lo + 1, row = Math.max(3, Math.min(10, Math.floor(220 / rows)));
  const height = Math.max(48, rows * row + 2);
  return {
    id: o.id,
    label: o.label,
    height,
    swatch: o.swatch,
    draw(ctx, v) {
      for (let k = lo; k <= hi; k++) {
        const y = (hi - k) * row + 1;
        if ([1, 3, 6, 8, 10].includes(((k % 12) + 12) % 12)) {
          ctx.fillStyle = "rgba(255,255,255,0.035)";
          ctx.fillRect(0, y, v.w, row);
        }
        if (k % 12 === 0) {
          ctx.fillStyle = "rgba(255,255,255,0.12)";
          ctx.fillRect(0, y + row - 1, v.w, 1);
        }
      }
      ctx.fillStyle = o.color;
      for (const n of o.notes) {
        if (n.t + n.length < v.from || n.t > v.to) continue;
        const a = v.x(n.t), e = v.x(n.t + n.length);
        ctx.globalAlpha = (n.muted ? 0.25 : 1) * (0.35 + 0.65 * Math.min(1, n.vel / 128));
        ctx.fillRect(a, (hi - n.key) * row + 1, Math.max(1.5, e - a - 0.5), row - 1);
      }
      ctx.globalAlpha = 1;
    },
    describe(t) {
      const on = o.notes.filter((n) => n.t <= t && t < n.t + n.length);
      if (!on.length) return null;
      const names = on.slice(0, 6).map((n) => keyName(n.key)).join(" ");
      return `${names}${on.length > 6 ? ` +${on.length - 6}` : ""} (velocity ${on[0].vel})`;
    },
  };
}
