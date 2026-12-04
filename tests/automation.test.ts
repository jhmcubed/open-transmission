// The automation clips and the channel rack: what the reader takes from a project (an automation channel's points, what
// it moves, a clip trimmed on the left, the mixer's separators), what the page makes of it (a curve's value at any
// moment, FL's last-clip-in-charge, the units a fader and a knob are in) and the rack's rows. On the made-up song.
import { describe, expect, it } from "vitest";
import { readProject } from "../src/flp/project.ts";
import { barsStretch, toSong } from "../src/flp/song.ts";
import { item, note, project } from "../src/flp/write.ts";
import { asTarget, autoLanes, bend, curveAt, laneValue, targetText, valueText } from "../src/views/automation.ts";
import { rackRows } from "../src/views/Rack.tsx";
import { BAR, madeUpSong } from "./fixture.ts";

const song = madeUpSong();
const PPQ = 96;

describe("the reader", () => {
  it("reads an automation clip's points and what it moves: a fader, a plugin's parameter", () => {
    const level = song.channels.find((c) => c.name === "bass level")!;
    expect(level.kind).toBe("automation");
    expect(level.auto).toEqual({ points: [0, 0.8, 0, 4, 0.4, 0, 8, 0.8, 0], targets: [{ insert: 4, what: "volume" }] });
    const filter = song.channels.find((c) => c.name === "filter")!;
    expect(filter.auto!.points).toEqual([0, 0.2, 0, 32, 0.9, -0.5]);
    expect(filter.auto!.targets).toEqual([{ insert: 4, what: "param", slot: 0, param: 3 }]);
  });

  it("reads where an automation clip was trimmed on the left, and only an automation clip's", () => {
    const pr = readProject(project({
      channels: [{ name: "kick", insert: 1 }, { name: "loop", type: 4, insert: 1 }, { name: "sweep", type: 5, points: [{ beat: 0, value: 0 }, { beat: 8, value: 1 }] }],
      patterns: { 1: [note({ pos: 0, channel: 0 })] },
      arrangements: [{ id: 0, name: "song", items: [
        item({ pos: 0, length: BAR, pattern: 1, start: 0, end: BAR, uid: 1 }),
        item({ pos: 0, length: BAR, track: 1, channel: 1, uid: 2, offset: 1.5 }), // (an audio clip's: not kept)
        item({ pos: 0, length: BAR, track: 2, channel: 2, uid: 3, offset: 2.5 }),
      ] }],
      inserts: [{ name: "Master" }, { name: "kick", routes: [0] }],
    }));
    const s = toSong(pr, barsStretch(pr, 1, 1));
    expect(s.clips.map((c) => c.offset)).toEqual([undefined, undefined, 2.5 * PPQ]);
  });

  it("reads the separators FL draws in the mixer", () => {
    expect(song.inserts.filter((i) => i.separator).map((i) => i.name)).toEqual(["vox"]);
  });
});

describe("a curve", () => {
  it("runs straight with no tension, and bends one way or the other with it", () => {
    expect(bend(0.5, 0)).toBe(0.5);
    expect(bend(0.5, -0.5)).toBeCloseTo(0.0625, 9); // rising slowly, then fast
    expect(bend(0.5, 0.5)).toBeCloseTo(0.5 ** 0.25, 9); // fast, then slowly
    expect(bend(0, 1)).toBe(0);
    expect(bend(1, -1)).toBe(1);
  });

  it("holds its first value before its first point and its last after its last", () => {
    const pts = [1, 0.2, 0, 3, 0.6, 0, 5, 0.6, 0];
    expect(curveAt(pts, 0)).toBe(0.2);
    expect(curveAt(pts, 2)).toBeCloseTo(0.4, 9);
    expect(curveAt(pts, 4)).toBeCloseTo(0.6, 9);
    expect(curveAt(pts, 9)).toBe(0.6);
    expect(curveAt([], 1)).toBe(0);
  });
});

describe("the lanes", () => {
  const lanes = autoLanes(song);
  const level = lanes.find((l) => l.key === "volume:4")!;

  it("gathers what each thing is moved by", () => {
    expect(lanes.map((l) => l.key).sort()).toEqual(["param:4:0:3", "volume:4"]);
    expect(level.names).toEqual(["bass level"]);
    expect(level.clips.map((c) => [c.a, c.b])).toEqual([[2 * BAR, 4 * BAR]]);
  });

  it("leaves the saved value before the first clip, follows the curve in it and holds its end after it", () => {
    expect(laneValue(level, 0, PPQ)).toBeNull();
    expect(laneValue(level, 2 * BAR, PPQ)).toBeCloseTo(0.8, 9);
    expect(laneValue(level, 2 * BAR + 2 * PPQ, PPQ)).toBeCloseTo(0.6, 9);
    expect(laneValue(level, 2 * BAR + 4 * PPQ, PPQ)).toBeCloseTo(0.4, 9);
    expect(laneValue(level, 7 * BAR, PPQ)).toBeCloseTo(0.8, 9);
  });

  it("puts the last clip to start in charge, and starts a trimmed clip into its points", () => {
    const two = { ...level, clips: [{ a: 0, b: 4 * BAR, offset: 0, points: [0, 0, 0, 16, 1, 0] }, { a: BAR, b: 2 * BAR, offset: 2 * PPQ, points: [0, 1, 0, 4, 0, 0] }] };
    expect(laneValue(two, BAR / 2, PPQ)).toBeCloseTo(2 / 16, 9);
    expect(laneValue(two, BAR, PPQ)).toBeCloseTo(0.5, 9); // the second, two beats into its points
    expect(laneValue(two, 3 * BAR, PPQ)).toBeCloseTo(0, 9); // held where the second ended, though the first runs on
  });

  it("speaks a fader's, a knob's and a mix's units, and says what's moved", () => {
    expect(asTarget("volume", 0.8)).toBeCloseTo(1, 9);
    expect(asTarget("pan", 0.5)).toBe(0);
    expect(asTarget("pan", 1)).toBe(6400);
    expect(asTarget("mix", 0.25)).toBe(0.25);
    expect(valueText("volume", 0.8)).toBe("100% (0.0 dB)");
    expect(valueText("pan", 0)).toBe("100% left");
    expect(valueText("mix", 0.25)).toBe("25%");
    expect(targetText(level.target, song)).toBe("the fader");
    expect(targetText({ insert: 4, what: "param", slot: 0, param: 3 }, song)).toBe("slot 1 (Fruity Parametric EQ 2), parameter 3");
    expect(targetText({ insert: 1, what: "send", to: 0 }, song)).toBe("the send to Master");
  });
});

describe("the channel rack", () => {
  it("lists the channels that play notes, in FL's order, as steps or as a piano roll", () => {
    const rows = rackRows(song, PPQ / 4);
    expect(rows.map((r) => r.ch.name)).toEqual(["kick", "snare", "bass"]);
    expect(rows.map((r) => r.steps)).toEqual([false, false, false]); // the drums' notes are half a beat long
    const short = structuredClone(song);
    for (const p of short.patterns) if (p.name === "drums") for (let k = 1; k < p.notes.length; k += 5) p.notes[k] = 12;
    const again = rackRows(short, PPQ / 4);
    expect(again.map((r) => r.steps)).toEqual([true, true, false]); // the bass: four keys
    expect([again[2].lo, again[2].hi]).toEqual([36, 43]);
  });
});
