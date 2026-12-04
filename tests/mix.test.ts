// @vitest-environment node
// Solo and mute as FL's mixer runs (by every route, the sends set apart), and what the decode budget lets go first.
import { describe, expect, it } from "vitest";
import { faderDb, faderGain, isRelease, NO_MIX, setDesk, sounding, toggle, trims, withStems, type Desk } from "../src/audio/mix.ts";
import { due, letGo, type Held, type Where } from "../src/audio/cache.ts";
import { feeding, mixerGraph, mixerParents } from "../src/transmission/model.ts";
import type { Song } from "../src/transmission/types.ts";
import { madeUpSong } from "./fixture.ts";

// the made-up song's mixer: the Master (0) ← drums (1) ← kick (2), snare (3); bass (4) and vox (5) into the Master
const song = madeUpSong();
const parents = mixerParents(song);
const graph = mixerGraph(song);
const stems = song.inserts.filter((i) => i.stem).map((i) => i.index);

describe("solo and mute", () => {
  it("reads the tree the page draws", () => {
    expect(Object.fromEntries(parents)).toEqual({ 0: null, 1: 0, 2: 1, 3: 1, 4: 0, 5: 0 });
    expect(stems).toEqual([2, 3, 4, 5]);
    expect([...withStems(stems, graph)].sort()).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("is the release with nothing soloed or muted", () => {
    expect(isRelease(NO_MIX)).toBe(true);
    expect(sounding(stems, NO_MIX, graph)).toBeNull();
  });

  it("solos a bus with everything that feeds it, and a mute inside it still mutes", () => {
    const set = (m: { solo: number[]; mute: number[] }) => [...sounding(stems, m, graph)!].sort();
    expect(set({ solo: [4], mute: [] })).toEqual([4]);
    expect(set({ solo: [1], mute: [] })).toEqual([2, 3]);
    expect(set({ solo: [1], mute: [3] })).toEqual([2]);
    expect(set({ solo: [1, 5], mute: [] })).toEqual([2, 3, 5]);
    expect(set({ solo: [0], mute: [] })).toEqual([2, 3, 4, 5]);
  });

  it("mutes a bus with everything under it, and a solo inside it still plays (solo beats mute)", () => {
    const set = (m: { solo: number[]; mute: number[] }) => [...sounding(stems, m, graph)!].sort();
    expect(set({ solo: [], mute: [1] })).toEqual([4, 5]);
    expect(set({ solo: [2], mute: [1] })).toEqual([2]);
    expect(set({ solo: [3], mute: [3] })).toEqual([3]);
    expect(set({ solo: [], mute: [0] })).toEqual([]);
  });

  // a mixer shaped like déjà vu's: the synths into a dry bus, most also sent to a reverb; the vocals into a vox bus and
  // its reverb, both of which every vocal goes to; a clap that only goes through its reverb; all into the pre-master
  const r = (to: number, level = 1) => ({ to, level });
  const ins = (index: number, routes: { to: number; level: number }[], stem = false) => ({ index, name: `${index}`, routes, stem });
  const shaped = {
    inserts: [
      ins(0, []), ins(1, [r(0)]), ins(10, [r(1)]), ins(11, [r(1)]), ins(20, [r(1)]), ins(21, [r(1)]), ins(51, [r(1)]),
      ins(30, [r(11, 0.4), r(10)], true), ins(31, [r(10)], true), ins(32, [r(11), r(10)], true),
      ins(40, [r(21, 0.8), r(20, 1.08)], true), ins(41, [r(21, 0.2), r(20)], true), ins(50, [r(51)], true),
    ],
  } as unknown as Song;
  const g = mixerGraph(shaped);
  const all = [30, 31, 32, 40, 41, 50];
  const heard = (m: { solo: number[]; mute: number[] }) => [...sounding(all, m, g)!].sort();

  it("tells the sends from the buses, and hangs each insert from the bus its sound goes through", () => {
    expect([...g.sends].sort()).toEqual([11, 21]); // (not 51: the clap gets to the Master only through it)
    expect([30, 32, 40, 41, 50].map((i) => g.parents.get(i))).toEqual([10, 10, 20, 20, 51]);
    expect([...feeding(g, 11)].sort()).toEqual([11, 30, 32]);
    expect([...withStems(all, g)].sort((a, b) => a - b)).toEqual([0, 1, 10, 11, 20, 21, 30, 31, 32, 40, 41, 50, 51]);
  });

  it("solos a bus with everything that reaches it by any route, a send with what's sent to it", () => {
    expect(heard({ solo: [10], mute: [] })).toEqual([30, 31, 32]);
    expect(heard({ solo: [20], mute: [] })).toEqual([40, 41]);
    expect(heard({ solo: [11], mute: [] })).toEqual([30, 32]);
    expect(heard({ solo: [51], mute: [] })).toEqual([50]);
    expect(heard({ solo: [1], mute: [] })).toEqual(all);
  });

  it("mutes what can only reach the Master through a bus, and nothing for a send", () => {
    expect(heard({ solo: [], mute: [20] })).toEqual([30, 31, 32, 50]); // (the vocals' reverb isn't in the stems)
    expect(heard({ solo: [], mute: [11] })).toEqual(all);
    expect(heard({ solo: [], mute: [1] })).toEqual([]);
    expect(heard({ solo: [21], mute: [40] })).toEqual([41]);
    expect(heard({ solo: [40], mute: [20] })).toEqual([40]);
  });

  it("switches S and M on and off, kept in order", () => {
    let m = toggle(NO_MIX, "solo", 5);
    m = toggle(m, "solo", 2);
    expect(m).toEqual({ solo: [2, 5], mute: [] });
    m = toggle(toggle(m, "mute", 4), "solo", 5);
    expect(m).toEqual({ solo: [2], mute: [4] });
  });
});

describe("the decode budget", () => {
  const seg = (track: number, start: number, end: number): Held => ({ key: `${track}:${start}`, track, start, end, bytes: 1 });
  const where = (o: Partial<Where> = {}): Where => ({ pos: 20, loop: null, standby: (t) => (t === 0 ? "warm" : "on"), pinned: () => false, near: 2, ...o });

  it("counts how far off a segment is heard, round a loop too", () => {
    expect(due(30, 40, 20, null)).toBe(10);
    expect(due(15, 25, 20, null)).toBe(0); // playing
    expect(due(0, 10, 20, null)).toBe(Infinity); // behind
    expect(due(10, 18, 20, [10, 30])).toBe(10); // behind in the loop: after its end comes round
    expect(due(40, 50, 20, [10, 30])).toBe(Infinity); // outside the loop
  });

  it("lets go of tracks not playing first, then what's behind, then what's farthest ahead; never what's due", () => {
    const held = [seg(1, 15, 25), seg(1, 25, 35), seg(1, 35, 45), seg(1, 0, 10), seg(1, 5, 15), seg(0, 25, 35), seg(2, 21, 23)];
    const order = letGo(held, where({ standby: (t) => (t === 0 ? "warm" : t === 2 ? "off" : "on") }));
    expect(order.map((h) => h.key)).toEqual(["2:21", "0:25", "1:0", "1:5", "1:35", "1:25"]);
    // pinned or due within `near`: never
    expect(letGo(held, where({ pinned: (k) => k === "1:35" })).map((h) => h.key)).not.toContain("1:35");
    expect(letGo([seg(1, 21, 30)], where())).toEqual([]);
  });
});

describe("the faders and knobs", () => {
  const saved = song.inserts.map((i) => ({ index: i.index, volume: i.volume, pan: i.pan }));
  const at = (i: number) => saved.find((s) => s.index === i)!;

  it("follows FL's fader law", () => {
    expect(faderGain(1)).toBe(1);
    expect(20 * Math.log10(faderGain(1.25))).toBeCloseTo(5.49, 2);
    expect(faderDb(1)).toBe("0.0 dB");
    expect(faderDb(1.25)).toBe("+5.5 dB");
    expect(faderDb(0.8)).toBe("−5.5 dB");
    expect(faderDb(0)).toBe("−∞ dB");
  });

  it("moves a stem's own fader and pan against where it was saved", () => {
    const desk: Desk = setDesk(new Map(), at(4), { volume: at(4).volume * 0.5, pan: at(4).pan + 3200 });
    const t = trims(stems, desk, saved, parents);
    expect([...t.keys()]).toEqual([4]);
    expect(t.get(4)!.gain).toBeCloseTo(Math.pow(0.5, 2.832), 6);
    expect(t.get(4)!.pan).toBeCloseTo(0.5, 6);
  });

  it("moves every stem under a bus by the bus's fader", () => {
    const t = trims(stems, setDesk(new Map(), at(1), { volume: at(1).volume / 2 ** (1 / 2.832) }), saved, parents);
    expect([...t.keys()].sort()).toEqual([2, 3]);
    expect(t.get(2)!.gain).toBeCloseTo(0.5, 6);
    expect(t.get(3)!.gain).toBeCloseTo(0.5, 6);
  });

  it("drops a fader set back where it was saved off the desk", () => {
    let desk = setDesk(new Map(), at(5), { volume: 0.2 });
    expect(desk.size).toBe(1);
    desk = setDesk(desk, at(5), { volume: at(5).volume });
    expect(desk.size).toBe(0);
    expect(setDesk(setDesk(new Map(), at(5), { pan: 100 }), at(5), null).size).toBe(0);
    expect(trims(stems, new Map(), saved, parents).size).toBe(0);
  });
});
