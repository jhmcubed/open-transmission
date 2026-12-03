// What the decode budget lets go first. Decoded audio is 32-bit floats (déjà vu's 287 segments would be about 900 MB
// held at once), so only what's around the playhead stays, inside a budget, and the segment asked for next can take the
// place of one that's needed later. Pure.

/** A decoded segment held: its song time with its overlaps, and its size. */
export interface Held {
  key: string; // "track:segment"
  track: number;
  start: number;
  end: number;
  bytes: number;
}

export interface Where {
  pos: number; // the song time heard now (or where it will start)
  loop: [number, number] | null;
  /** "on": heard now; "warm": wanted soon (the stems once the mixer's touched, the release while the stems play); "off" */
  standby(track: number): "on" | "warm" | "off";
  /** playing, or about to: never let go */
  pinned(key: string): boolean;
  near: number; // seconds ahead that are never let go (what the scheduler starts ahead of the clock)
}

/** How many seconds of listening until song time [start, end) is heard again from `pos` (Infinity: it isn't, short of
 *  a seek). In a loop, round the loop. */
export function due(start: number, end: number, pos: number, loop: [number, number] | null): number {
  if (loop && pos >= loop[0] && pos < loop[1]) {
    if (end <= loop[0] || start >= loop[1]) return Infinity;
    if (end > pos) return Math.max(0, start - pos);
    return loop[1] - pos + Math.max(0, start - loop[0]);
  }
  return end > pos ? Math.max(0, start - pos) : Infinity;
}

/** How readily a segment goes: the higher, the sooner. Tracks off before warm ones before playing ones; behind the
 *  playhead (the farthest first) before ahead of it; ahead, the farthest first. */
export function score(h: { track: number; start: number; end: number }, w: Where): number {
  const d = due(h.start, h.end, w.pos, w.loop);
  const tier = { off: 3e9, warm: 1e9, on: 0 }[w.standby(h.track)];
  if (d === Infinity) return tier + 1e8 + Math.min(1e7, Math.abs(w.pos - h.end));
  return tier + d;
}

/** The held segments that may go, the first to go first. Pinned ones and ones due within `near` never go. */
export function letGo(held: Held[], w: Where): Held[] {
  return held
    .filter((h) => !w.pinned(h.key) && !(w.standby(h.track) === "on" && due(h.start, h.end, w.pos, w.loop) < w.near))
    .map((h) => ({ h, s: score(h, w) }))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.h);
}
