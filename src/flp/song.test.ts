// The Song (song.json) from a project built in code: the stretch, the clips and patterns it shows, the inserts with
// stems (as ghillie's bounce.py picks them for FL to render), and nothing private in it.
import { describe, expect, it } from "vitest";
import { readProject } from "./project.ts";
import { barsStretch, channelsPlaying, pickArrangement, stemInserts, toSong } from "./song.ts";
import { item, note, param, project } from "./write.ts";
import { privacyProblems } from "../transmission/privacy.ts";
import { MP_ROUTE, MP_SLOT_ON, MP_VOL } from "./project.ts";

const BAR = 384;

/** ghillie's test song: kick (insert 3) and clap (4) through a drum bus (5) to the pre-master (1) and the Master; a ghost
 *  trigger on 6 with a peak controller, sending to the bus at level 0; a pad on a muted insert (7); a vox on 8 that sends
 *  only at level 0; a hat with no insert of its own (the Master's, like déjà vu's KNOCK CLAP); a MIDI Out; an automation
 *  clip running past the song; a muted clip and a track switched off after it. The song sits at bars 3-6. */
function song() {
  const chans = [
    { name: "kick", sample: "C:\\Users\\someone\\Samples\\kick.wav", insert: 3, color: [200, 40, 40] as [number, number, number] },
    { name: "clap", sample: "C:\\Users\\someone\\Samples\\clap.wav", insert: 4 },
    { name: "kick peak controller trigger", type: 2, plugin: "Fruit Kick", insert: 6 },
    { name: "pad", sample: "C:\\Users\\someone\\pad.wav", insert: 7 },
    { name: "vox", type: 4, sample: "C:\\Users\\someone\\vox.wav", insert: 8 },
    { name: "hat", sample: "D:\\gone\\hat.wav", insert: 0 },
    { name: "MIDI Out", type: 2, plugin: "MIDI Out", insert: 0 },
    { name: "auto", type: 5, insert: 0 },
    { name: "late", sample: "C:\\Users\\someone\\late.wav", insert: 9 },
    { name: "Serum", type: 2, vst: "Serum", vendor: "Xfer Records", insert: 10 },
  ];
  const notes = [];
  for (let t = 0; t < 4 * BAR; t += BAR / 2) for (const ch of [0, 1, 2, 3, 5, 6, 9]) notes.push(note({ pos: t, channel: ch }));
  const items = [
    item({ pos: 2 * BAR + 2, length: 4 * BAR - 2, track: 0, pattern: 1, start: 0, end: 4 * BAR - 2, uid: 1 }),
    item({ pos: 0, length: 9 * BAR, track: 1, channel: 7, uid: 2 }), // automation from bar 1 to 9
    item({ pos: 3 * BAR, length: BAR, track: 4, channel: 4, uid: 5 }), // the vox's clip
    item({ pos: 7 * BAR, length: BAR, track: 2, pattern: 2, start: 0, end: BAR, uid: 3, muted: true }),
    item({ pos: 8 * BAR, length: BAR, track: 3, pattern: 2, start: 0, end: BAR, uid: 4 }), // track 3 is switched off
  ];
  const inserts = [
    { name: "master", slots: [{ name: "SPAN Plus", path: "C:\\Program Files\\VST\\SPAN.vst3" }] },
    { name: "pre-master", routes: [0], slots: [{ name: "Ozone 10 Maximizer", vendor: "iZotope" }] },
    { name: "sends", routes: [1] },
    { name: "kick", routes: [5, 6], slots: [{ name: "Wider" }], color: [10, 200, 10] as [number, number, number] },
    { name: "clap", routes: [5] },
    { name: "drum bus", routes: [1], slots: [{ name: "OTT" }] },
    { name: "trigger", routes: [5], slots: [{ name: "Fruity Peak Controller" }] },
    { name: "pad", routes: [1], flags: 68 },
    { name: "vox sc", routes: [5] },
    { name: "late", routes: [1] },
    { name: "synth", routes: [1] },
  ];
  const params = [
    param(MP_ROUTE + 6, 3, 0, 0, 0, 0), param(MP_ROUTE + 5, 3, 0, 9000, 0, 0), param(MP_ROUTE + 5, 8, 0, 0, 0, 0),
    param(MP_SLOT_ON, 0, 0, 1, 0, 0), param(MP_VOL, 0, 0, 10000, 0, 0), param(MP_VOL, 3, 0, 11000, 0, 0),
  ];
  return readProject(project({
    channels: chans, patterns: { 1: notes, 2: [note({ pos: 0, channel: 8 })] },
    arrangements: [{ id: 1, name: "song", items, muted: [3], tracks: [{ name: "Drums" }] }],
    inserts, current: 1, params, selection: [2 * BAR, 6 * BAR], version: "26.1.6.5639",
  }));
}

describe("the song", () => {
  it("picks the inserts that carry sound as bounce.py does for the stems", () => {
    const pr = song();
    const arr = pickArrangement(pr);
    expect([...channelsPlaying(pr, arr, 2 * BAR, 6 * BAR)].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 9]);
    // the hat on the Master; kick and clap; the Serum. Not the trigger (a ghost), the pad (muted insert), the vox
    // (sends at level 0 only), the MIDI Out, the late clip (muted, and on a track switched off)
    expect(stemInserts(pr, arr, 2 * BAR, 6 * BAR)).toEqual([0, 3, 4, 10]);
    expect(stemInserts(pr, arr, 7 * BAR, 9 * BAR)).toEqual([]);
  });

  it("holds the stretch, the clips touching it, their patterns and channels, and the mixer they pass through", () => {
    const pr = song();
    const s = toSong(pr, barsStretch(pr, 3, 6));
    expect(s.stretch).toEqual({ start: 768, end: 2304, firstBar: 3, lastBar: 6, seconds: expect.closeTo(6.857, 3) });
    expect(s.clips.map((c) => [c.track, c.pos, c.pattern ?? c.channel, c.muted])).toEqual([[0, 770, 1, false], [1, 0, 7, false], [4, 1152, 4, false]]);
    expect(s.tracks.map((t) => t.name)).toEqual(["Drums", null, null, null, null]);
    expect(s.patterns.map((p) => [p.id, p.notes.length / 5])).toEqual([[1, 56]]);
    expect(s.channels.map((c) => [c.name, c.kind, c.insert])).toEqual([
      ["kick", "sampler", 3], ["clap", "sampler", 4], ["kick peak controller trigger", "plugin", 6], ["pad", "sampler", 7],
      ["vox", "audio clip", 8], ["hat", "sampler", 0], ["MIDI Out", "plugin", 0], ["auto", "automation", 0], ["Serum", "plugin", 10],
    ]);
    expect(s.channels.find((c) => c.name === "Serum")).toMatchObject({ generator: "Serum", vendor: "Xfer Records" });
    expect(s.inserts.map((i) => [i.index, i.stem])).toEqual([
      [0, true], [1, false], [3, true], [4, true], [5, false], [6, false], [7, false], [8, false], [10, true],
    ]);
    const master = s.inserts[0];
    expect(master.channels).toEqual([5, 6]); // the hat and the MIDI Out play straight into it; the automation doesn't count
    const kick = s.inserts.find((i) => i.index === 3)!;
    expect(kick.routes).toEqual([{ to: 5, level: 9000 / 12800 }, { to: 6, level: 0 }]); // a sidechain send at 0
    expect([kick.color, kick.volume, kick.slots[0].plugin]).toEqual([[10, 200, 10], 11000 / 12800, "Wider"]);
    expect(s.inserts.find((i) => i.index === 7)!.on).toBe(false);
  });

  it("puts nothing private in song.json: no sample or plugin paths, no user's name", () => {
    const pr = song();
    const text = JSON.stringify(toSong(pr, barsStretch(pr, 3, 6)));
    expect(privacyProblems(text, ["someone"])).toEqual([]);
    expect(text).not.toMatch(/wav|vst3|Program Files/i);
    // and the check itself catches what it's for
    expect(privacyProblems(JSON.stringify({ a: "C:\\Users\\x\\kick.wav" }))).not.toEqual([]);
    expect(privacyProblems(JSON.stringify({ a: "/Users/x/Music/a.flp" }))).not.toEqual([]);
    expect(privacyProblems(JSON.stringify({ a: "folder\\sub\\file" }))).not.toEqual([]);
    expect(privacyProblems("made by Someone", ["someone"])).toHaveLength(1);
    expect(privacyProblems("déjà vu ✼ 1:30 a/b")).toEqual([]);
    // a recording a phone named after where it was made (made-up addresses)
    for (const a of ["4410 Example Rd 12 14", "77 Quarry Hill Ave", "9 W 23rd St #2"])
      expect(privacyProblems(JSON.stringify({ name: a }))).toEqual([expect.stringMatching(/^a street address/)]);
    for (const ok of ["12 - Lane", "2 way delay", "808 st", "Insert 12", "3x Osc #2", "OTT 2 Way", "1 Lane"])
      expect(privacyProblems(JSON.stringify({ name: ok }))).toEqual([]);
  });

  it("refuses a stretch that isn't one", () => {
    const pr = song();
    expect(() => barsStretch(pr, 0, 4)).toThrow(/isn't a stretch/);
    expect(() => barsStretch(pr, 5, 4)).toThrow(/isn't a stretch/);
  });
});
