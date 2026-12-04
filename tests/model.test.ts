// @vitest-environment node
// What the page reads from a song, the address both ways, the loader and the lanes: against the made-up song.
import { describe, expect, it, vi } from "vitest";
import type { LaneView } from "@jhmcubed/timeline/lanes";
import { barsBeats, clockOf, counter, faderPct, grid, keyName, mixerTree, notesOf, panText, parseBarsBeats, readout, treeRows } from "../src/transmission/model.ts";
import { loadTransmission, MEDIA, mediaBase, NotFound, peakRange, readPeaks } from "../src/transmission/load.ts";
import { readPlace, routeOf, writePlace } from "../src/url.ts";
import { NO_MIX } from "../src/audio/mix.ts";
import { pianoRollLane, trackLanes } from "../src/views/lanes.ts";
import { BAR, madeUpFetch, madeUpManifest, madeUpPeaks, madeUpSong, ROUTE } from "./fixture.ts";
import { peaksPyramid } from "../tools/transmit/dsp.ts";

const song = madeUpSong();
const c = clockOf(song);

describe("the clock", () => {
  it("counts in FL's ticks from the stretch's start", () => {
    expect(c).toMatchObject({ ppq: 96, barTicks: BAR, beatTicks: 96, beatsPerBar: 4, length: 8 * BAR, firstBar: 1, tempo: 140 });
    expect(c.unitMs).toBeCloseTo(60000 / (140 * 96));
  });

  it("reads bars and beats as a person does, and back", () => {
    expect([0, 96, BAR, BAR + 2 * 96 + 40].map((t) => barsBeats(c, t))).toEqual(["1", "1.2", "2", "2.3.40"]);
    for (let t = 0; t <= c.length; t += 7) expect(parseBarsBeats(c, barsBeats(c, t))).toBe(t);
    for (const bad of ["", "x", "0", "1.0", "1.5", "1.1.96", "-1", "1..2"]) expect(parseBarsBeats(c, bad)).toBeNull();
  });

  it("shows FL's own bar when the stretch starts later", () => {
    expect(readout(c, BAR)).toBe("bar 2 ✼ 0:01.71");
    expect(readout({ ...c, firstBar: 17 }, BAR)).toBe("bar 2 ✼ FL bar 18 ✼ 0:01.71");
  });

  it("counts the playhead over the playlist at one width the whole song, as FL's counter does", () => {
    expect(counter(c, BAR + 96 + 5)).toBe("bar 2.2.05 ✼ 0:02.17");
    // a longer song: the bar padded to its last bar's width, and minutes to its last minute's
    const long = { ...c, length: 120 * BAR, firstBar: 3 };
    expect(counter(long, 0)).toBe("bar   1.1.00 ✼ FL bar   3 ✼ 0:00.00");
    expect(counter(long, 99 * BAR + 3 * 96 + 47)).toBe("bar 100.4.47 ✼ FL bar 102 ✼ 2:51.21");
    const widths = new Set<number>();
    for (let t = 0; t <= long.length; t += 37) widths.add(counter(long, t).length);
    expect([...widths]).toHaveLength(1);
  });

  it("steps the ruler in sixteenths, eighths, beats, then bars doubling", () => {
    expect([1, 24, 30, 90, 100, 400, 1000, 1e9].map((raw) => grid(c, raw))).toEqual([24, 24, 48, 96, 384, 768, 1536, 384 * 1024]);
  });
});

describe("the mixer as a tree", () => {
  it("hangs each insert from the one it sends its sound to, sidechain sends beside", () => {
    const rows = treeRows(mixerTree(song));
    expect(rows.map((r) => [r.insert.index, r.depth])).toEqual([[0, 0], [1, 1], [2, 2], [3, 2], [4, 1], [5, 1]]);
    expect(rows.find((r) => r.insert.index === 2)!.also).toEqual([{ to: 4, level: 0 }]);
    expect(rows.find((r) => r.insert.index === 3)!.also).toEqual([]);
  });

  it("cuts a loop instead of following it, and shows every insert once", () => {
    const loop = structuredClone(song);
    loop.inserts.find((i) => i.index === 4)!.routes = [{ to: 5, level: 1 }];
    loop.inserts.find((i) => i.index === 5)!.routes = [{ to: 4, level: 1 }];
    const rows = treeRows(mixerTree(loop));
    expect(rows.map((r) => r.insert.index).sort()).toEqual([0, 1, 2, 3, 4, 5]);
    expect(rows.find((r) => r.insert.index === 4)!.depth).toBe(0);
  });
});

describe("an insert's notes", () => {
  it("places a pattern's notes where its clips put them", () => {
    const bass = notesOf(song, new Set([2]));
    expect(bass).toHaveLength(16);
    expect(bass.slice(0, 4).map((n) => [n.t, n.key, n.length, n.vel])).toEqual([[2 * BAR, 36, 72, 64], [2 * BAR + 96, 38, 72, 80], [2 * BAR + 192, 41, 72, 96], [2 * BAR + 288, 43, 72, 112]]);
  });

  it("keeps a muted clip's notes, marked, and shows only the part of the pattern a clip shows", () => {
    const drums = notesOf(song, new Set([0, 1]));
    expect(drums).toHaveLength(5 * 12);
    expect(drums.filter((n) => n.muted).every((n) => n.t >= 6 * BAR)).toBe(true);
    expect(drums.filter((n) => n.muted)).toHaveLength(12);
    const cut = structuredClone(song);
    cut.clips.forEach((k) => k.pattern === 1 && (k.end = BAR));
    expect(notesOf(cut, new Set([0, 1]))).toHaveLength(5 * 6);
  });

  it("names keys and reads the faders as FL does", () => {
    expect([60, 61, 36, 0].map(keyName)).toEqual(["C5", "C#5", "C3", "C0"]);
    expect([0, -3200, 6400].map(panText)).toEqual(["centre", "50% left", "100% right"]);
    expect(faderPct(1)).toBe("100%");
  });
});

describe("the address", () => {
  it("finds the song in the path, or in ?s=", () => {
    expect(routeOf("/deja-vu", "")).toBe("deja-vu");
    expect(routeOf("/Deja-Vu/", "")).toBe("deja-vu");
    expect(routeOf("/", "?s=deja-vu")).toBe("deja-vu");
    for (const p of ["/", "/index.html", "/../etc", "/-x", "/%2F"]) expect(routeOf(p, "")).toBeNull();
  });

  it("writes only what differs from opening the song fresh", () => {
    const at = (t: number, view: [number, number] | null = null, insert: number | null = null, loop: [number, number] | null = null, mix = NO_MIX) =>
      writePlace(c, { route: ROUTE, t, view, insert, loop, mix });
    expect(at(0)).toBe("/made-up");
    expect(at(2 * BAR)).toBe("/made-up?t=3.1");
    expect(at(2 * BAR + 96 + 40, [BAR, 5 * BAR], 4)).toBe("/made-up?t=3.2.40&z=2-5&i=4");
    expect(at(0, [0, c.length])).toBe("/made-up");
    expect(at(0, null, null, [2 * BAR, 4 * BAR])).toBe("/made-up?loop=3-4");
    expect(at(0, null, 4, null, { solo: [2, 5], mute: [3] })).toBe("/made-up?i=4&solo=2,5&mute=3");
    // what else is in the address stays (the smoke test's ?media=), what was there before is replaced
    expect(writePlace(c, { route: ROUTE, t: 96, view: null, insert: null, loop: null, mix: NO_MIX }, "?media=http://localhost:5174&t=9&i=2&loop=1-2&solo=4")).toBe("/made-up?media=http%3A%2F%2Flocalhost%3A5174&t=1.2");
  });

  it("reads it back to the same place", () => {
    expect(readPlace(c, "/made-up", "?t=3.2&z=2-5&i=4&loop=3-4&solo=5,2&mute=3")).toEqual({ route: ROUTE, t: 2 * BAR + 96, view: [BAR, 5 * BAR], insert: 4, loop: [2 * BAR, 4 * BAR], mix: { solo: [2, 5], mute: [3] } });
    for (const p of [
      { route: ROUTE, t: 2 * BAR + 96 + 40, view: [BAR, 5 * BAR] as [number, number], insert: 4, loop: null, mix: NO_MIX },
      { route: ROUTE, t: 0, view: null, insert: null, loop: [0, BAR] as [number, number], mix: { solo: [1], mute: [] } },
      { route: ROUTE, t: 7 * BAR, view: [6 * BAR, 8 * BAR] as [number, number], insert: 0, loop: [5 * BAR, 8 * BAR] as [number, number], mix: { solo: [2, 3], mute: [4, 5] } },
    ]) {
      const url = new URL(writePlace(c, p), "https://transmission.ghillie.wiki");
      expect(readPlace(c, url.pathname, url.search)).toEqual(p);
    }
  });

  it("carries the faders and knobs moved", () => {
    const desk = new Map([[4, { volume: 0.805, pan: -1920 }], [2, { volume: 0, pan: NaN }]]);
    const url = writePlace(c, { route: ROUTE, t: 0, view: null, insert: null, loop: null, mix: NO_MIX, desk });
    expect(url).toBe("/made-up?fader=2:0,4:80.5&pan=4:-30");
    const back = readPlace(c, "/made-up", url.split("?")[1]).desk!;
    expect([...back.entries()]).toEqual([[2, { volume: 0, pan: NaN }], [4, { volume: 0.805, pan: -1920 }]]);
    // a knob alone: its fader left for the page to fill in; nonsense: nothing
    expect([...readPlace(c, "/made-up", "?pan=5:100").desk!.entries()]).toEqual([[5, { volume: NaN, pan: 6400 }]]);
    expect(readPlace(c, "/made-up", "?fader=5:200,x&pan=5:-101").desk).toBeUndefined();
  });

  it("ignores what isn't a place, and keeps a time inside the song", () => {
    expect(readPlace(c, "/made-up", "?t=nonsense&z=5-2&i=x&loop=4-2&solo=a,1&mute=2,,3")).toEqual({ route: ROUTE, t: 0, view: null, insert: null, loop: null, mix: NO_MIX });
    expect(readPlace(c, "/made-up", "?loop=7-99").loop).toEqual([6 * BAR, 8 * BAR]);
    expect(readPlace(c, "/made-up", "?t=99&z=0-3").t).toBe(c.length);
    expect(readPlace(c, "/made-up", "?z=0-3").view).toBeNull();
    expect(readPlace(c, "/made-up", "?z=7-40").view).toEqual([6 * BAR, 8 * BAR]);
  });
});

describe("the loader", () => {
  it("takes ?media= only on this computer, and only for this computer", () => {
    expect(mediaBase({ hostname: "transmission.ghillie.wiki", search: "?media=http://localhost:1" })).toBe(MEDIA);
    expect(mediaBase({ hostname: "localhost", search: "?media=http://localhost:5174" })).toBe("http://localhost:5174");
    expect(mediaBase({ hostname: "localhost", search: "?media=https://example.com" })).toBe(MEDIA);
    expect(mediaBase({ hostname: "localhost", search: "" })).toBe(MEDIA);
  });

  it("loads a transmission's song and manifest, and says when there isn't one", async () => {
    const tx = await loadTransmission(ROUTE, "https://media.test", madeUpFetch());
    expect([tx.base, tx.song.tempo, tx.manifest.title, tx.manifest.stems.map((s) => s.insert)]).toEqual(["https://media.test/made-up/", 140, "a made-up song", [2, 3, 4, 5]]);
    await expect(loadTransmission("nope", "https://media.test", madeUpFetch())).rejects.toBeInstanceOf(NotFound);
    const later = (async () => new Response(JSON.stringify({ format: 2 }))) as unknown as typeof fetch;
    await expect(loadTransmission(ROUTE, "https://media.test", later)).rejects.toThrow(/format/);
  });

  it("reads a waveform's peaks at any zoom", () => {
    const frames = madeUpManifest(song).frames;
    const p = readPeaks(madeUpPeaks(frames).slice().buffer);
    expect(p.length).toBe(frames);
    expect(p.peak).toBeCloseTo(0.9, 1);
    const [lo, hi] = peakRange(p, 0, frames);
    expect(hi).toBeGreaterThan(0.85);
    expect(lo).toBeLessThan(-0.85);
    expect(peakRange(p, 0, 2000)[1]).toBeLessThan(0.3); // quiet at the start, as the tone swells
    expect(() => readPeaks(new ArrayBuffer(16))).toThrow(/peaks/);
    // the first upload's PKS1, at full scale, still reads
    const v1 = new Uint8Array([0x50, 0x4b, 0x53, 0x31, 1, 0, 0, 0, 2, 0, 0, 0, 4, 0, 0, 0, 0xc1, 64, 0, 127]);
    const p1 = readPeaks(v1.buffer);
    expect([p1.sizes, p1.length, p1.scale, p1.peak]).toEqual([[2], 4, 1, 1]);
    expect(peakRange(p1, 0, 2)).toEqual([-63 / 127, 64 / 127]);
  });

  it("keeps a quiet stem's shape", () => {
    const quiet = new Float32Array(44100).map((_, i) => 0.002 * Math.sin(i / 10));
    const p = readPeaks(peaksPyramid(quiet).slice().buffer);
    expect(p.peak).toBeCloseTo(0.002, 4);
    const [lo, hi] = peakRange(p, 0, 44100);
    expect([lo / p.peak, hi / p.peak].map((x) => Math.round(x * 100) / 100)).toEqual([-1, 1]);
  });
});

describe("the lanes", () => {
  const view: LaneView = { from: 0, to: c.length, w: 600, h: 24, dpr: 1, x: (t) => (t * 600) / c.length, upp: c.length / 600 };
  const ctx = () => {
    const calls: string[] = [];
    const o: Record<PropertyKey, unknown> = {};
    return {
      calls,
      ctx: new Proxy(o, {
        get: (x, k) => (k in x ? x[k] : k === "measureText" ? (s: string) => ({ width: s.length * 7 }) : () => calls.push(String(k))),
        set: (x, k, v) => ((x[k] = v), true),
      }) as unknown as CanvasRenderingContext2D,
    };
  };

  it("makes a lane for every playlist track, naming the clips under the pointer", () => {
    const lanes = trackLanes(song, c);
    expect(lanes.map((l) => l.label)).toEqual(["Drums", "Bass", "Vox", "Filter", "Old drums (off)", "Bass level"]);
    expect(lanes.map((l) => l.id)).toEqual(["track-0", "track-1", "track-2", "track-3", "track-4", "track-5"]);
    expect(lanes[0].swatch).toBe("rgba(240,120,40,1)");
    expect(lanes[0].describe!(0)).toBe("drums");
    expect(lanes[1].describe!(BAR)).toBeNull();
    expect(lanes[1].describe!(3 * BAR)).toBe("bass line");
    expect(lanes[2].describe!(5 * BAR)).toBe("vox");
    expect(lanes[4].describe!(7 * BAR)).toBe("drums (muted)");
    // an automation clip, with its value under the pointer: 0.8 down to 0.4 over its first bar
    expect(lanes[5].describe!(2 * BAR + BAR / 2)).toBe("bass level 60%");
  });

  it("asks for an audio clip's waveform when it's drawn, then draws it", () => {
    const want = vi.fn();
    let have: ReturnType<typeof readPeaks> | null = null;
    const lanes = trackLanes(song, c, { sampleRate: 44100, get: () => have, want });
    const a = ctx();
    lanes[2].draw(a.ctx, view);
    expect(want).toHaveBeenCalledWith(5);
    const before = a.calls.filter((k) => k === "fillRect").length;
    have = readPeaks(madeUpPeaks(madeUpManifest(song).frames).slice().buffer);
    const b = ctx();
    lanes[2].draw(b.ctx, view);
    expect(b.calls.filter((k) => k === "fillRect").length).toBeGreaterThan(before + 200); // a column a pixel
  });

  it("draws an insert's piano roll by key, and reads the notes under the pointer", () => {
    const lane = pianoRollLane({ id: "roll-4", label: "bass: notes", notes: notesOf(song, new Set([2])), color: "#b9ff00" });
    expect(lane.height).toBe(10 * 10 + 2); // C3 to G3, a key either side, 10 px a key
    expect(lane.describe!(2 * BAR)).toBe("C3 (velocity 64)");
    expect(lane.describe!(2 * BAR + 80)).toBeNull();
    const a = ctx();
    lane.draw(a.ctx, view);
    expect(a.calls.filter((k) => k === "fillRect").length).toBeGreaterThan(16);
  });
});
