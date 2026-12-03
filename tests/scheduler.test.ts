// @vitest-environment node
// The look-ahead scheduler against a fake clock: each segment started once and never late, every seam crossfaded,
// everything started again on a seek, nothing after a pause, a loop going round, a late segment counted.
import { describe, expect, it } from "vitest";
import { FADE, LOOKAHEAD, MARGIN, pieces, Scheduler, XF, type Piece, type Track } from "../src/audio/scheduler.ts";

// 40 s in 8 s segments, a quarter second of overlap either side, bars 24-32 silent (no segment)
const track: Track = {
  id: "release",
  segs: [
    { start: 0, end: 8, pre: 0, post: 0.25 },
    { start: 8, end: 16, pre: 0.25, post: 0.25 },
    { start: 16, end: 24, pre: 0.25, post: 0.25 },
    { start: 32, end: 40, pre: 0.25, post: 0 },
  ],
};

function rig(ready: (seg: number, now: number) => boolean = () => true) {
  const clock = { now: 0 };
  const starts: { p: Piece; when: number; skip: number; at: number; id: number }[] = [];
  const stops: { id: number; at: number }[] = [];
  const wants: { seg: number; at: number }[] = [];
  const s = new Scheduler([track], 40, {
    now: () => clock.now,
    ready: (_t, seg) => ready(seg, clock.now),
    want: (_t, seg) => void wants.push({ seg, at: clock.now }),
    start: (p, when, skip) => (starts.push({ p, when, skip, at: clock.now, id: starts.length }), starts.length - 1),
    stop: (id, at) => void stops.push({ id, at }),
  });
  const run = (to: number) => {
    for (; clock.now < to - 1e-9; clock.now = Math.round((clock.now + 0.05) * 1000) / 1000) s.tick();
  };
  return { s, clock, starts, stops, wants, run };
}

describe("the scheduler", () => {
  it("cuts a track into pieces that crossfade where segments join, and not across a gap", () => {
    const ps = pieces(track, 0, 0, 40);
    expect(ps.map((p) => [p.seg, p.a, p.b, p.fadeIn, p.fadeOut])).toEqual([
      [0, 0, 8 + XF / 2, 0, XF],
      [1, 8 - XF / 2, 16 + XF / 2, XF, XF],
      [2, 16 - XF / 2, 24, XF, 0],
      [3, 32, 40, 0, 0],
    ]);
    // from the middle of a segment: it fades in there
    expect(pieces(track, 0, 10, 20).map((p) => [p.seg, p.a, p.b, p.fadeIn, p.fadeOut])).toEqual([
      [1, 10, 16 + XF / 2, FADE, XF],
      [2, 16 - XF / 2, 20, XF, FADE],
    ]);
  });

  it("starts each piece once, ahead of its time, and asks for each segment well before", () => {
    const r = rig();
    r.s.play(0, 0.1);
    r.run(45);
    expect(r.starts.map((x) => [x.p.seg, x.when])).toEqual([
      [0, 0.1],
      [1, 0.1 + 8 - XF / 2],
      [2, 0.1 + 16 - XF / 2],
      [3, 0.1 + 32],
    ].map(([k, w]) => [k, expect.closeTo(w, 9)]));
    expect(r.starts.every((x) => x.skip === 0 && x.when >= x.at)).toBe(true);
    expect(r.starts.slice(1).every((x) => x.when - x.at >= LOOKAHEAD - 0.06)).toBe(true);
    expect(r.s.late).toBe(0);
    expect(r.s.started).toBe(4);
    expect(r.wants).toEqual([]); // (everything was ready)
    expect(r.s.ends).toBeCloseTo(40.1);
  });

  it("asks for a segment up to 15 s before it's due", () => {
    const r = rig((seg, now) => seg === 0 || now > 20);
    r.s.play(0, 0.1);
    r.run(1);
    expect(new Set(r.wants.map((w) => w.seg))).toEqual(new Set([1])); // due at 8 s; segment 2 (16 s) not yet
    r.run(2);
    expect(r.wants.some((w) => w.seg === 2)).toBe(true);
  });

  it("starts everything again from a seek, and stops what was playing there", () => {
    const r = rig();
    r.s.play(0, 0.1);
    r.run(7);
    expect(r.starts.map((x) => x.p.seg)).toEqual([0, 1]);
    const at = r.clock.now + 0.02;
    r.s.play(20, at);
    expect(r.stops).toEqual([{ id: 0, at }, { id: 1, at }]);
    const after = r.starts.slice(2);
    expect(after[0]).toMatchObject({ when: at, skip: 0, p: { seg: 2, a: 20, fadeIn: FADE } });
    r.run(30);
    expect(r.starts.slice(2).map((x) => x.p.seg)).toEqual([2, 3]);
    expect(r.s.late).toBe(0);
    expect(r.s.position(at + 5)).toBeCloseTo(25);
  });

  it("starts nothing after a pause", () => {
    const r = rig();
    r.s.play(0, 0.1);
    r.run(3);
    const n = r.starts.length;
    r.s.stop(r.clock.now);
    r.run(40);
    expect(r.starts.length).toBe(n);
    expect(r.s.position(r.clock.now)).toBeNull();
  });

  it("goes round a loop, each time started before it's due", () => {
    const r = rig();
    r.s.loop = [4, 12];
    r.s.play(4, 0.1);
    r.run(40.1);
    // eight seconds a time round: segment 0's end of it, then segment 1's start, again and again
    const rounds = r.starts.filter((x) => x.p.seg === 0);
    expect(rounds.length).toBeGreaterThanOrEqual(5);
    rounds.forEach((x, k) => expect(x).toMatchObject({ when: expect.closeTo(0.1 + 8 * k, 9), p: { a: 4, fadeIn: FADE } }));
    expect(r.starts.filter((x) => x.p.seg === 1).every((x) => x.p.b === 12 && x.p.fadeOut === FADE)).toBe(true);
    expect(r.starts.every((x) => x.skip === 0 && x.when >= x.at)).toBe(true);
    expect(r.s.late).toBe(0);
    expect(r.s.ends).toBe(Infinity);
    // where it is, asked as the engine asks: about now
    const q = rig();
    q.s.loop = [4, 12];
    q.s.play(4, 0.1);
    q.run(9.2);
    expect(q.s.position(0.1 + 9)).toBeCloseTo(5);
    q.run(31.7);
    expect(q.s.position(0.1 + 8 * 3 + 7.5)).toBeCloseTo(11.5);
  });

  it("counts a segment that isn't decoded in time, once, and starts it partway when it comes", () => {
    const r = rig((seg, now) => seg !== 1 || now >= 9);
    r.s.play(0, 0.1);
    r.run(20);
    expect(r.s.late).toBe(1);
    const one = r.starts.find((x) => x.p.seg === 1)!;
    expect(one.at).toBeCloseTo(9);
    expect(one.when).toBeCloseTo(9 + MARGIN);
    expect(one.p.a).toBeCloseTo(9 + MARGIN - 0.1);
    expect(one.p.fadeIn).toBe(FADE);
  });

  it("holds the start's position until it's heard, and the end's after", () => {
    const r = rig();
    r.s.play(30, 1);
    expect(r.s.position(0.5)).toBe(30);
    expect(r.s.position(3)).toBeCloseTo(32);
    expect(r.s.position(60)).toBe(40);
    expect(r.s.ends).toBeCloseTo(11);
  });

  it("switches tracks mid-playback: the one joining starts part way in, on time, the one leaving stops there", () => {
    // the release (0) and a stem (1), the same segments
    const clock = { now: 0 };
    const starts: { p: Piece; when: number; at: number; id: number }[] = [];
    const stops: { id: number; at: number }[] = [];
    const s = new Scheduler([track, { ...track, id: "stem" }], 40, {
      now: () => clock.now,
      ready: () => true,
      want: () => {},
      start: (p, when) => (starts.push({ p, when, at: clock.now, id: starts.length }), starts.length - 1),
      stop: (id, at) => void stops.push({ id, at }),
    });
    const run = (to: number) => {
      for (; clock.now < to - 1e-9; clock.now = Math.round((clock.now + 0.05) * 1000) / 1000) s.tick();
    };
    s.setActive([0], 0);
    s.play(0, 0.1);
    run(3);
    expect(starts.map((x) => x.p.track)).toEqual([0]);
    // the stems from 3.01, the release out 0.04 later
    s.setActive([0, 1], 3.01);
    s.setActive([1], 3.01, 3.05);
    s.tick();
    expect(stops).toEqual([{ id: 0, at: 3.05 }]);
    expect(starts[1]).toMatchObject({ when: 3.01, p: { track: 1, seg: 0, fadeIn: FADE } });
    expect(starts[1].p.a).toBeCloseTo(2.91, 9); // song time at 3.01
    run(20);
    expect(starts.slice(2).map((x) => x.p.track)).toEqual([1, 1]); // segments 1 and 2, the stem's only
    // and back: the release rejoins part way into its segment 2
    s.setActive([0], 20.01, 20.05);
    s.tick();
    expect(starts.at(-1)).toMatchObject({ when: 20.01, p: { track: 0, seg: 2 } });
    expect(starts.at(-1)!.p.a).toBeCloseTo(19.91, 9);
    expect(s.late).toBe(0);
  });
});
