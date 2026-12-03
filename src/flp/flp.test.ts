// The decoder on projects built in code (write.ts), one test for each case ghillie's flp.py learned the hard way on
// Jace's projects: each FL generation's playlist items, FL 25.2.3's event 172, FL 2026's mixer numbering and channel
// inserts, muted clips, tracks and notes, layers, sidechain sends at level 0, channels with no insert of their own.
import { describe, expect, it } from "vitest";
import { build, encEvent, parse, txt, utxt, E_PLAYLIST, E_THREE_BYTES } from "./events.ts";
import {
  activeSlots, audibleRoutes, barTicks, itemSize, mixerRecords, paths, readProject, seconds, songClips, songNotes, stem,
  MP_ROUTE, MP_SEND, MP_SLOT_ON, MP_VOL, UNITY,
} from "./project.ts";
import { item, note, param, project, type ProjectSpec } from "./write.ts";

const BAR = 384; // ppq 96, 4/4

const one = (over: Partial<ProjectSpec> = {}) =>
  readProject(
    project({
      channels: [{ name: "kick", sample: "C:\\Users\\someone\\kick.wav", insert: 2 }],
      patterns: { 1: [note({ pos: 0, channel: 0 })] },
      arrangements: [{ id: 0, name: "song", items: [item({ pos: 0, length: BAR, pattern: 1, start: 0, end: BAR, uid: 1 })] }],
      ...over,
    }),
  );

describe("the framing", () => {
  it("reads back what it builds, blobs of any length included", () => {
    const big = new Uint8Array(200_000).map((_, i) => i & 0xff);
    const header = parse(project({ channels: [], patterns: {}, arrangements: [] })).header;
    const evs = [
      { id: 9, data: Uint8Array.of(1) },
      { id: 66, data: Uint8Array.of(1, 2) },
      { id: 156, data: Uint8Array.of(1, 2, 3, 4) },
      { id: 213, data: big },
      { id: 192, data: new Uint8Array(0) },
    ];
    const back = parse(build(header, evs));
    expect(back.events.map((e) => [e.id, e.data.length])).toEqual([[9, 1], [66, 2], [156, 4], [213, 200_000], [192, 0]]);
    expect(back.events[3].data).toEqual(big);
    expect(encEvent(213, big).slice(1, 4)).toEqual(Uint8Array.of(0xc0, 0x9a, 0x0c)); // 200,000 as a varint
  });

  it("refuses what isn't a project, and a data chunk of the wrong length", () => {
    expect(() => parse(Uint8Array.from("RIFF....WAVEfmt ", (c) => c.charCodeAt(0)))).toThrow(/not an FL Studio project/);
    const b = project({ channels: [], patterns: {}, arrangements: [] });
    expect(() => parse(b.subarray(0, b.length - 1))).toThrow(/data chunk says/);
  });

  it("reads FL 25.2.3's event 172 as three bytes, so everything after it stays in step", () => {
    const pr = one({ version: "26.1.6.5639", three: true });
    expect(pr.events.some((e) => e.id === E_THREE_BYTES && e.data.length === 3)).toBe(true);
    expect(pr.version).toBe("26.1.6.5639");
    expect(pr.channels.map((c) => [c.label, c.insert])).toEqual([["kick", 2]]);
    expect(pr.patterns.get(1)!.notes).toHaveLength(1);
  });

  it("reads text as UTF-16, and older single-byte text too", () => {
    expect(txt(utxt("déjà vu ✼"))).toBe("déjà vu ✼");
    expect(txt(Uint8Array.of(0x64, 0xe9, 0x6a, 0xe0, 0))).toBe("déjà"); // odd length: single bytes
  });
});

describe("the playlist", () => {
  const sizes: [string, number][] = [["20.0.3.532", 32], ["24.2.1.4526", 60], ["26.1.6.5639", 88]];
  for (const [version, size] of sizes) {
    it(`reads FL ${version.split(".")[0]}'s ${size}-byte items`, () => {
      // 15 items of 88 bytes (1,320) fit 60 as well: the size is checked against the items, not only the length
      for (const n of [7, 15]) {
        const items = Array.from({ length: n - 1 }, (_, k) =>
          item({ pos: k * BAR, length: BAR, track: k % 4, pattern: 1, start: 0, end: BAR, size, uid: k + 1 }),
        );
        items.push(item({ pos: 0, length: (n + 3) * BAR, track: 5, channel: 1, size, uid: n }));
        const pr = one({ version, arrangements: [{ id: 0, items }], channels: [{ name: "kick", insert: 2 }, { name: "auto", type: 5 }] });
        const got = pr.song!.items;
        expect(got.slice(0, -1).map((it) => [it.pos, it.length, it.track, it.pattern])).toEqual(
          Array.from({ length: n - 1 }, (_, k) => [k * BAR, BAR, k % 4, 1]),
        );
        expect([got.at(-1)!.channel, got.at(-1)!.length]).toEqual([1, (n + 3) * BAR]);
      }
    });
  }

  it("reads an older project's 60-byte items saved under FL 2026's name, and says so when no size reads them", () => {
    const old = [0, 1, 2].map((k) => item({ pos: k * BAR, length: BAR, pattern: 1, start: 0, end: BAR, uid: k + 1 }));
    const join = (xs: Uint8Array[]) => Uint8Array.from(xs.flatMap((x) => [...x]));
    expect(itemSize("26.1.6.5639", join(old))).toBe(60);
    const odd = [0, 1, 2].map((k) => item({ pos: k * BAR, length: BAR, pattern: 1, start: 0, end: BAR, size: 100, uid: k + 1 }));
    expect(itemSize("27.0.0.1", join(odd))).toBeNull();
    const pr = one({ version: "27.0.0.1", arrangements: [{ id: 0, items: odd }] });
    expect(pr.arrangements[0].unreadable).toBe(true);
    expect(pr.arrangements[0].items).toEqual([]); // better no clips than clips read across each other's bytes
    expect(pr.events.find((e) => e.id === E_PLAYLIST)!.data.length).toBe(300);
  });

  it("plays a pattern clip's part of its pattern, and nothing muted: clips, tracks or notes", () => {
    const notes = [0, 96, 192, 288, 384, 480].map((pos) => note({ pos, channel: 0 }));
    notes.push(note({ pos: 48, channel: 0, muted: true })); // a muted note plays nothing
    const pr = one({
      channels: [{ name: "kick", insert: 2 }, { name: "loop", type: 4, insert: 3 }],
      patterns: { 1: notes },
      arrangements: [{
        id: 0,
        items: [
          item({ pos: 0, length: 2 * BAR, track: 0, pattern: 1, start: 96, end: 400, uid: 1 }), // shows 96-400 of it
          item({ pos: 4 * BAR, length: BAR, track: 1, pattern: 1, start: 0, end: BAR, uid: 2, muted: true }),
          item({ pos: 6 * BAR, length: BAR, track: 2, pattern: 1, start: 0, end: BAR, uid: 3 }), // on a track switched off
          item({ pos: 0, length: BAR, track: 3, channel: 1, uid: 4 }),
          item({ pos: BAR, length: BAR, track: 2, channel: 1, uid: 5 }), // switched off
        ],
        muted: [2],
      }],
    });
    expect(songNotes(pr, 0).map(([, n, t]) => [n.pos, t])).toEqual([[96, 0], [192, 96], [288, 192], [384, 288]]);
    expect(songClips(pr, 1).map((it) => it.pos)).toEqual([0]);
    expect(pr.song!.tracks[2].on).toBe(false);
  });

  it("plays the arrangement FL opens on, or the first that places anything when that one is empty", () => {
    const a = (id: number, pos: number) => ({ id, name: `arr ${id}`, items: [item({ pos, length: BAR, pattern: 1, start: 0, end: BAR, uid: 1 })] });
    expect(one({ arrangements: [a(0, 0), a(1, BAR)], current: 1 }).song!.name).toBe("arr 1");
    expect(one({ arrangements: [{ id: 0, items: [] }, a(1, BAR)], current: 0 }).song!.id).toBe(1);
  });
});

describe("the mixer", () => {
  const every = Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 0x40, 0, 0x32, 0, 0); // the one global record every project has
  const records = (base: number) => [
    every, param(MP_SLOT_ON, 0, 0, 1, base), param(MP_SLOT_ON, 0, 1, 0, base), param(MP_VOL, 0, 0, 10000, base),
    param(MP_SLOT_ON, 1, 0, 1, base), param(MP_VOL, 1, 0, 14400, base), param(MP_ROUTE + 0, 2, 0, 9000, base),
    param(14, 4, 0, 7736, base, MP_SEND), // FL 2026's send record: insert 4 to 14
  ];
  const join = (xs: Uint8Array[]) => Uint8Array.from(xs.flatMap((x) => [...x]));

  it("reads FL 20 and 24's track numbering (128) and FL 2026's (448) as the same inserts", () => {
    const want = [[MP_SLOT_ON, 0, 0, 1], [MP_SLOT_ON, 0, 1, 0], [MP_VOL, 0, 0, 10000], [MP_SLOT_ON, 1, 0, 1], [MP_VOL, 1, 0, 14400], [MP_ROUTE, 2, 0, 9000]];
    for (const base of [128, 448]) {
      const got = mixerRecords(join(records(base))).map((r) => [r.pid, r.insert, r.slot, r.value]);
      expect(got.slice(1, -1)).toEqual(want);
      expect(got[0][1]).toBeNull(); // the global record
      expect(got.at(-1)).toEqual([MP_ROUTE + 14, 4, 0, 7736]);
    }
    expect(mixerRecords(param(MP_VOL, 3, 0, 1, 0, 0)).map((r) => r.insert)).toEqual([3]); // no type byte: the low 7 bits
  });

  it("reads an FL 2026 project's switches, levels and channel inserts (event 104)", () => {
    const pr = one({
      version: "26.1.6.5639",
      inserts: [
        { name: "master", slots: [{ name: "Edison" }, { name: "SoundID Reference" }] },
        { name: "pre-master", routes: [0], slots: [{ name: "Ozone 10 Maximizer", vendor: "iZotope" }] },
        { name: "kick", routes: [1] },
      ],
      params: records(448),
    });
    expect(pr.events.some((e) => e.id === 22)).toBe(false);
    expect(pr.channels[0].insert).toBe(2);
    expect(pr.ins.get(0)!.slots.map((s) => s.enabled)).toEqual([true, false]);
    expect(activeSlots(pr, 1).map((s) => [s.label, s.vendor])).toEqual([["Ozone 10 Maximizer", "iZotope"]]);
    expect([pr.ins.get(0)!.volume, pr.ins.get(1)!.volume, [...pr.ins.get(2)!.routeLevels]]).toEqual([10000, 14400, [[0, 9000]]]);
  });

  it("hears a send at level 0 as a sidechain, not a way to the Master; a muted insert passes nothing", () => {
    const pr = one({
      channels: [{ name: "kick", insert: 3 }, { name: "vox", insert: 4 }, { name: "pad", insert: 5 }],
      inserts: [
        { name: "master" }, { name: "pre-master", routes: [0] }, { name: "bus", routes: [1] },
        { name: "kick", routes: [2, 4] }, // to the bus, and a sidechain send to the vox
        { name: "vox", routes: [2] },
        { name: "pad", routes: [1], flags: 68 }, // muted
      ],
      params: [param(MP_ROUTE + 4, 3, 0, 0, 0, 0), param(MP_ROUTE + 2, 3, 0, 9000, 0, 0)], // (no type byte: as ghillie's tests)
    });
    expect(audibleRoutes(pr, 3)).toEqual([2]);
    expect(paths(pr, 3)).toEqual([[3, 2, 1, 0]]);
    expect(paths(pr, 4)).toEqual([[4, 2, 1, 0]]);
    expect(paths(pr, 5)).toEqual([]);
    expect(pr.ins.get(3)!.routeLevels.get(4)).toBe(0);
    expect(pr.ins.get(4)!.routeLevels.get(2) ?? UNITY).toBe(UNITY);
  });

  it("reads a channel with no insert of its own as the Master's, and a layer's children", () => {
    const pr = one({
      channels: [
        { name: "KNOCK CLAP", type: 4, insert: 0 }, { name: "nowhere", insert: -1 },
        { name: "layer", type: 3, children: [3, 4] }, { name: "a", insert: 2 }, { name: "b", insert: 2 },
      ],
    });
    expect(pr.channels.map((c) => c.insert)).toEqual([0, -1, 0, 2, 2]);
    expect(pr.channels[2].children).toEqual([3, 4]);
    expect(pr.channels[2].typeName).toBe("layer");
  });
});

describe("names and colours", () => {
  it("reads the playlist's track names and colours, and the channels', patterns' and inserts' colours", () => {
    const pr = one({
      channels: [{ name: "kick", insert: 2, color: [72, 81, 86] }],
      patterns: { 1: { notes: [note({ pos: 0, channel: 0 })], name: "drop", color: [200, 30, 90] } },
      arrangements: [{
        id: 0, items: [item({ pos: 0, length: BAR, pattern: 1, start: 0, end: BAR })],
        tracks: [{ name: "Drums", color: [10, 20, 30] }, {}, { name: "Vocals" }],
      }],
      inserts: [{ name: "master" }, { name: "pre-master", routes: [0], color: [71, 69, 134] }, { name: "kick", routes: [1] }],
    });
    const t = pr.song!.tracks;
    expect(t.slice(0, 3).map((x) => [x.name, x.color])).toEqual([["Drums", [10, 20, 30]], [null, [0, 0, 0]], ["Vocals", [0, 0, 0]]]);
    expect(pr.channels[0].color).toEqual([72, 81, 86]);
    expect([pr.patterns.get(1)!.name, pr.patterns.get(1)!.color]).toEqual(["drop", [200, 30, 90]]);
    expect(pr.ins.get(1)!.color).toEqual([71, 69, 134]);
    expect(pr.ins.get(2)!.color).toBeNull();
    expect(pr.inserts.map((i) => i.label)).toEqual(["master", "pre-master", "kick"]);
  });

  it("names a channel by what it shows, its sample's name without the folder or extension, its plugin", () => {
    expect(stem("C:\\Users\\someone\\Samples\\kick 12.wav")).toBe("kick 12");
    expect(stem("/Users/someone/hat.final.WAV")).toBe("hat.final");
    expect(stem("D:.hidden")).toBe(".hidden");
    const pr = one({ channels: [{ name: "", sample: "C:\\x\\snare.wav", insert: 1 }, { name: "", plugin: "Fruit Kick" }] });
    expect(pr.channels.map((c) => c.label)).toEqual(["snare", "Fruit Kick"]);
  });
});

describe("time", () => {
  it("counts bars and seconds from the tempo, the time signature and the PPQ", () => {
    const pr = one({ tempo: 221, timesig: [4, 4], selection: [0, 112 * BAR] });
    expect(barTicks(pr)).toBe(BAR);
    expect(seconds(pr, 112 * BAR)).toBeCloseTo(121.63, 2); // déjà vu's bars 1-112: the master's length
    expect(pr.selection).toEqual([0, 112 * BAR]);
    expect(one({ timesig: [7, 8] }).timesig).toEqual([7, 8]);
    expect(barTicks(one({ timesig: [7, 8] }))).toBe(336);
    expect(one({ selection: null }).selection).toBeNull();
  });
});
