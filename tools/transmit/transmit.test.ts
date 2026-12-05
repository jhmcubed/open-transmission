// @vitest-environment node
// transmit on a made-up song: 16 bars of bass (mono), pad (stereo) and perc (the first four bars only), its .flp built
// by src/flp/write.ts, its stems, FL's flat copy and a release 100 frames late. Every check passes on it, and each one
// stops transmit when what it checks is wrong. ffmpeg is swapped for a stand-in, except in the last test (which runs
// when ffmpeg is there: FFMPEG names it when it isn't on the path).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { item, note, project } from "../../src/flp/write.ts";
import type { Manifest, Song } from "../../src/transmission/types.ts";
import { bestLag, correlationAt, crossCorrelation, cut, dbOf, envelope, findLag, frames, isMono, mid, peaksPyramid, planSegments, segmentBars } from "./dsp.ts";
import { decode, haveFfmpeg, type Codec } from "./encode.ts";
import { renamed, transmit, Stop, walk, type Config, type Tools } from "./index.ts";
import { buildMedia, HEADERS } from "./upload.ts";
import { readWav, writeWav } from "./wav.ts";

const SR = 44100, BAR = 384, BARS = 16, N = BARS * SR; // 240 BPM in 4/4: a bar a second
const root = mkdtempSync(join(tmpdir(), "transmit-test-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** A little noise that's the same every run. */
function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32) * 2 - 1;
}

function stems(n = N + 4410) {
  const bass = new Float32Array(2 * n), pad = new Float32Array(2 * n), perc = new Float32Array(2 * n);
  const r = rng(7);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    bass[2 * i] = bass[2 * i + 1] = 0.3 * Math.sin(2 * Math.PI * 55 * t);
    pad[2 * i] = 0.2 * Math.sin(2 * Math.PI * 220 * t);
    pad[2 * i + 1] = 0.2 * Math.sin(2 * Math.PI * 330 * t + 1);
    const beat = i % (SR / 4);
    if (i < 4 * SR) perc[2 * i] = perc[2 * i + 1] = 0.5 * r() * Math.exp(-beat / 800) * (beat < SR / 8 ? 1 : 0);
  }
  return { 1: bass, 2: pad, 3: perc } as Record<number, Float32Array>;
}

const addUp = (xs: Float32Array[], n: number) => {
  const out = new Float32Array(2 * n);
  for (const x of xs) for (let i = 0; i < Math.min(2 * n, x.length); i++) out[i] += x[i];
  return out;
};

interface Made {
  cfg: Config;
  dir: string;
  sum: Float32Array;
}

/** The song's files: its project, stems (with stems.json), the flat copy and the release. */
function make(name: string, o: { drop?: number; flip?: number; lag?: number; releaseGain?: number; insertName?: string; hum?: number; other?: boolean } = {}): Made {
  const dir = join(root, name);
  mkdirSync(join(dir, "stems"), { recursive: true });
  const notes = [];
  for (let b = 0; b < BARS; b++) notes.push(note({ pos: b * BAR, channel: 0, length: BAR }), note({ pos: b * BAR, channel: 1, length: BAR }));
  for (let t = 0; t < 4 * BAR; t += BAR / 4) notes.push(note({ pos: t, channel: 2, length: 24 }));
  const flp = project({
    channels: [
      { name: "bass", type: 2, plugin: "3x Osc", insert: 1 },
      { name: "pad", type: 2, vst: "Serum", vendor: "Xfer Records", insert: 2 },
      { name: "perc", sample: "C:\\Users\\someone\\Samples\\perc.wav", insert: 3 },
    ],
    patterns: { 1: notes },
    arrangements: [{ id: 1, name: "song", items: [item({ pos: 0, length: BARS * BAR, pattern: 1, start: 0, end: BARS * BAR, uid: 1 })] }],
    inserts: [{ name: "Master" }, { name: o.insertName ?? "bass", routes: [0] }, { name: "pad", routes: [0] }, { name: "perc", routes: [0] }],
    current: 1, tempo: 240, ppq: 96, timesig: [4, 4], selection: [0, BARS * BAR],
  });
  writeFileSync(join(dir, "song.flp"), flp);
  const s = stems();
  // (a real song's hats vary; the made-up perc's noise repeats itself about a beat on (its generator's), so for a match
  // by the highs the perc is clicks at irregular places instead)
  if (o.hum) {
    s[3].fill(0);
    for (let k = 1; k <= 300; k++) {
      const at = Math.floor(N * ((Math.sin(k * 12.9898) * 43758.5453) % 1 + 1) % N);
      s[3][2 * at] = s[3][2 * at + 1] = 0.8;
    }
  }
  const listed = [];
  for (const k of [1, 2, 3]) {
    if (k === o.drop) continue;
    writeWav(join(dir, "stems", `${k}.wav`), s[k], SR);
    listed.push({ insert: k, name: `insert ${k}`, file: `${k}.wav` });
  }
  writeFileSync(join(dir, "stems", "stems.json"), JSON.stringify({ stems: listed }));
  const sum = addUp([s[1], s[2], s[3]], N);
  const flatParts = [1, 2, 3].map((k) => (k === o.flip ? s[k].map((v) => -v) : s[k]));
  writeWav(join(dir, "flat.wav"), addUp(flatParts, N + 4410), SR);
  const lag = o.lag ?? 100, g = o.releaseGain ?? 1;
  const rel = new Float32Array(2 * (N + lag + 2000));
  for (let i = 0; i < 2 * N; i++) rel[i + 2 * lag] = g * sum[i];
  // a bus's weight in the lows: a 40 Hz hum loud enough that the whole sound no longer says where the release sits
  if (o.hum) for (let i = 0; i < rel.length; i++) rel[i] += o.hum * Math.sin((2 * Math.PI * 40 * Math.floor(i / 2)) / SR);
  // another song altogether: noise
  if (o.other) for (let i = 0, r = 7; i < rel.length; i++) rel[i] = ((r = (r * 1103515245 + 12345) % 2 ** 31) / 2 ** 31 - 0.5) * 0.5;
  writeWav(join(dir, "release.wav"), rel, SR);
  return {
    dir, sum,
    cfg: { route: "test-song", title: "test song", flp: join(dir, "song.flp"), stems: join(dir, "stems"), flat: join(dir, "flat.wav"), release: join(dir, "release.wav"), out: join(dir, "out") },
  };
}

/** ffmpeg's stand-ins: the "encoding" is the samples themselves, after a header; loudness from RMS and sample peak. */
const FAKE = 0x454b4146; // "FAKE"
const fake: Partial<Tools> = {
  log: () => {},
  encode: async (pcm, channels) => {
    const b = new Uint8Array(8 + pcm.byteLength);
    new DataView(b.buffer).setUint32(0, FAKE, true);
    b[4] = channels;
    b.set(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength), 8);
    return b;
  },
  loudness: (path) => {
    const w = readWav(path);
    let ss = 0, p = 0;
    for (const v of w.data) {
      ss += v * v;
      p = Math.max(p, Math.abs(v));
    }
    return { lufs: dbOf(Math.sqrt(ss / w.data.length)) - 0.691, truePeak: dbOf(p) };
  },
};
const unfake = (b: Uint8Array) => ({ channels: b[4], pcm: new Float32Array(Uint8Array.prototype.slice.call(b, 8).buffer) });

describe("transmit's signal work", () => {
  it("cuts the stretch on bar lines into segments of at least 5 s, with their overlap", () => {
    expect(segmentBars(1)).toBe(8);
    expect(segmentBars(8.69 / 8)).toBe(8);
    expect(segmentBars(0.5)).toBe(16);
    expect(segmentBars(6)).toBe(1);
    const p = planSegments(10 * SR, 3, 10, 4, SR, SR / 4);
    expect(p.map((s) => [s.bars, s.first, s.frames, s.pre, s.post])).toEqual([
      [[3, 6], 0, 4 * SR, 0, SR / 4], [[7, 10], 4 * SR, 4 * SR, SR / 4, SR / 4], [[11, 12], 8 * SR, 2 * SR, SR / 4, 0],
    ]);
  });

  it("knows mono, finds a lag, cuts with zeros past the ends", () => {
    const s = stems(SR);
    expect(isMono(s[1])).toBe(true);
    expect(isMono(s[2])).toBe(false);
    expect(isMono(new Float32Array(100))).toBe(true);
    const m = mid(s[3]), late = new Float32Array(m.length);
    late.set(m.subarray(0, m.length - 37), 37);
    expect(bestLag(m, late, 100, 1)).toEqual({ lag: 37, correlation: expect.closeTo(1, 6) });
    expect(correlationAt(m, m, 0)).toBeCloseTo(1, 9);
    // a held note repeats every 802 frames: a narrow search near the wrong lag takes a repeat; the wide one doesn't
    const mix = mid(addUp([s[1], s[2], s[3]], SR)), off = new Float32Array(mix.length);
    off.set(mix.subarray(0, mix.length - 1000), 1000);
    expect(bestLag(mix, off, 505, 1).lag).not.toBe(1000);
    expect(findLag(mix, off, SR)).toEqual({ lag: 1000, correlation: expect.closeTo(1, 6) });
    expect(findLag(mix, mix, SR).lag).toBe(0);
    const x = Float32Array.of(1, 2, 3), y = Float32Array.of(0, 0, 1, 2, 3);
    expect([...crossCorrelation(x, y, 3)].map((v) => Math.round(v * 1e9) / 1e9)).toEqual([0, 0, 0, 3, 8, 14, 8]); // lags -3..3: at 2, 1·1 + 2·2 + 3·3
    const c = cut(Float32Array.of(1, 2, 3, 4), -1, 3);
    expect([...c]).toEqual([0, 0, 1, 2, 3, 4, 0, 0]);
    expect([...cut(Float32Array.of(1, 3, 5, 7), 0, 2, true)]).toEqual([2, 6]);
  });

  it("writes the waveform's pyramid and the meters' envelope", () => {
    // a quiet signal (peaking at -60 dBFS) keeps its shape: the bytes are scaled to its own peak, the scale stored
    const m = Float32Array.from({ length: 1000 }, (_, i) => (i === 300 ? 0.001 : i === 700 ? -0.0005 : 0));
    const b = peaksPyramid(m, [256, 512]);
    const v = new DataView(b.buffer);
    expect(String.fromCharCode(...b.subarray(0, 4))).toBe("PKS2");
    expect(v.getFloat32(4, true)).toBeCloseTo(0.001, 6);
    expect([v.getUint32(8, true), v.getUint32(12, true), v.getUint32(16, true), v.getUint32(20, true)]).toEqual([2, 256, 512, 1000]);
    const lv0 = new Int8Array(b.buffer, 24, 8), lv1 = new Int8Array(b.buffer, 32, 4);
    expect([...lv0]).toEqual([0, 0, 0, 127, -63, 0, 0, 0]);
    expect([...lv1]).toEqual([0, 127, -63, 0]);
    // and silence is silence
    const z = peaksPyramid(new Float32Array(600), [256]);
    expect([new DataView(z.buffer).getFloat32(4, true), ...z.subarray(20)]).toEqual([0, 0, 0, 0, 0, 0, 0]);
    const x = new Float32Array(2 * SR);
    x[2 * 100] = 1;
    x[2 * (SR / 2)] = 0.001;
    const e = envelope(x, SR, SR, 30);
    expect(e.length).toBe(30);
    expect([e[0], e[1], e[15]]).toEqual([255, 0, 0]);
    expect(e[14]).toBe(0);
    expect(envelope(x, SR, SR, 2)[1]).toBe(0); // -60 dBFS is the bottom
  });

  it("reads WAVs in 16 and 24-bit PCM and float, mono doubled", () => {
    const dir = join(root, "wav");
    mkdirSync(dir, { recursive: true });
    const pcm = (bits: number, channels: number, samples: number[]) => {
      const w = bits / 8, data = Buffer.alloc(samples.length * w);
      samples.forEach((s, i) => data.writeIntLE(Math.round(s * 2 ** (bits - 1)), i * w, w));
      const h = Buffer.alloc(44);
      h.write("RIFF", 0, "latin1");
      h.writeUInt32LE(36 + data.length, 4);
      h.write("WAVEfmt ", 8, "latin1");
      h.writeUInt32LE(16, 16);
      h.writeUInt16LE(1, 20);
      h.writeUInt16LE(channels, 22);
      h.writeUInt32LE(SR, 24);
      h.writeUInt32LE(SR * w * channels, 28);
      h.writeUInt16LE(w * channels, 32);
      h.writeUInt16LE(bits, 34);
      h.write("data", 36, "latin1");
      h.writeUInt32LE(data.length, 40);
      return Buffer.concat([h, data]);
    };
    writeFileSync(join(dir, "16.wav"), pcm(16, 2, [0.5, -0.5, 0.25, 0]));
    writeFileSync(join(dir, "24.wav"), pcm(24, 1, [0.5, -0.25, 0.125]));
    writeWav(join(dir, "f.wav"), Float32Array.of(0.1, 0.2, 0.3, 0.4), SR);
    expect([...readWav(join(dir, "16.wav")).data]).toEqual([0.5, -0.5, 0.25, 0]);
    const w24 = readWav(join(dir, "24.wav"), 2);
    expect([w24.channels, w24.frames, ...w24.data]).toEqual([1, 3, 0.5, 0.5, -0.25, -0.25]);
    expect([...readWav(join(dir, "f.wav")).data]).toEqual([...Float32Array.of(0.1, 0.2, 0.3, 0.4)]);
  });
});

// (each test makes whole transmissions, some twice: seconds each, more on a busy machine)
describe("transmit", { timeout: 60_000 }, () => {
  const good = make("good");
  let m: Manifest;

  it("makes a transmission: the song, its stems and the release lined up, at fair levels", async () => {
    m = await transmit(good.cfg, fake);
    const out = good.cfg.out!;
    expect(m.frames).toBe(N);
    expect(m.sampleRate).toBe(SR);
    expect(m.segmentBars).toBe(8);
    expect(m.stems.map((s) => [s.insert, s.name, s.segments.length])).toEqual([[1, "bass", 2], [2, "pad", 2], [3, "perc", 1]]);
    expect(m.stems.map((s) => s.segments.every((g) => g.mono))).toEqual([true, false, true]);
    expect(m.release.lag).toBe(100);
    expect(m.checks).toEqual({ stemsMatchSong: true, sumCorrelation: expect.closeTo(1, 6), sumLag: 0, releaseLag: 100, releaseCorrelation: expect.closeTo(1, 6), privacy: [] });
    // the fair levels: the stems' sum at -1 dBTP, the release brought to its loudness, neither turned up
    expect(dbOf(m.gains.stems)).toBeCloseTo(Math.min(0, -1 - m.levels.stemsTruePeak), 6);
    expect(m.levels.releaseLufs + dbOf(m.gains.release)).toBeCloseTo(m.levels.stemsLufs + dbOf(m.gains.stems), 6);
    expect(m.gains.release).toBeLessThanOrEqual(1);
    expect(m.levels.stemsTruePeak).toBeGreaterThan(-1); // so the ceiling was what turned them down

    const song: Song = JSON.parse(readFileSync(join(out, "song.json"), "utf8"));
    expect(song.stretch).toEqual({ start: 0, end: BARS * BAR, firstBar: 1, lastBar: 16, seconds: 16 });
    expect(song.inserts.filter((i) => i.stem).map((i) => i.index)).toEqual([1, 2, 3]);
    expect(readFileSync(join(out, "song.json"), "utf8")).not.toMatch(/someone|Samples|perc\.wav/);
    expect(JSON.parse(readFileSync(join(out, "manifest.json"), "utf8"))).toEqual(m);
    expect(existsSync(`${out}.making`)).toBe(false);

    const files = walk(out).map((f) => f.slice(out.length + 1).replace(/\\/g, "/")).sort();
    expect(files).toEqual([
      "cal.webm", "env.bin", "manifest.json",
      "peaks/1.bin", "peaks/2.bin", "peaks/3.bin", "peaks/release.bin",
      ...[...m.stems.flatMap((s) => s.segments), ...m.release.segments].map((g) => g.file).sort(),
      "song.json",
    ].sort());
    const env = readFileSync(join(out, "env.bin"));
    expect([env.toString("latin1", 0, 4), env.readUInt32LE(4), env.length]).toEqual(["ENV1", 16 * 30, 8 + 3 * 16 * 30]);
  });

  it("cuts every segment where the manifest says: the release's on the stems' clock", () => {
    for (const s of [...m.stems, m.release]) {
      for (const g of s.segments) {
        const { channels, pcm } = unfake(readFileSync(join(good.cfg.out!, g.file)));
        expect(channels).toBe(g.mono ? 1 : 2);
        expect(pcm.length / channels).toBe(g.pre + g.frames + g.post);
        expect(g.file).toMatch(/^seg\/(\d+|release)\/[0-9a-f]{16}\.webm$/);
      }
    }
    // the release, put back where the manifest says, is the stems' sum
    const second = m.release.segments[1];
    const { pcm } = unfake(readFileSync(join(good.cfg.out!, second.file)));
    const from = second.first - second.pre;
    const want = cut(good.sum, from, from + frames(pcm));
    let worst = 0;
    for (let i = 0; i < pcm.length; i++) worst = Math.max(worst, Math.abs(pcm[i] - want[i]));
    expect(worst).toBeLessThan(1e-6);
  });

  it("makes the same files from the same song", async () => {
    const again = await transmit({ ...good.cfg, out: join(good.dir, "again") }, fake);
    expect(JSON.stringify(again)).toBe(JSON.stringify(m));
  });

  it("never turns the release up: the stems come down to it instead", async () => {
    const quiet = make("quiet", { releaseGain: 0.3 });
    const q = await transmit(quiet.cfg, fake);
    expect(q.gains.release).toBe(1);
    expect(q.levels.releaseLufs).toBeCloseTo(q.levels.stemsLufs + dbOf(q.gains.stems), 6);
    expect(dbOf(q.gains.stems) + q.levels.stemsTruePeak).toBeLessThan(-1);
  });

  it("lines up a release whose buses change its sound too much for the whole of it to say, by its highs", async () => {
    const bussed = make("bussed", { hum: 3 });
    const b = await transmit(bussed.cfg, fake);
    expect(b.release.lag).toBe(100);
    expect(b.checks.releaseCorrelation).toBeLessThan(0.5);
    expect(b.checks.releaseBy).toBe("highs");
    expect(b.checks.releaseStandout).toBeGreaterThan(2);
    expect(m.checks.releaseBy).toBeUndefined(); // (a release that sounds like its stems: by the whole sound, as ever)
  });

  const stops: [string, Parameters<typeof make>[1], RegExp][] = [
    ["a stem is missing", { drop: 3 }, /no stem for inserts 3/],
    ["the stems don't add up to the flat copy", { flip: 2 }, /don't add up to FL's flat copy/],
    ["the release is out by more than 10 ms", { lag: 1000 }, /doesn't line up with the stems within ±10 ms: it matches best 1000 frames/],
    ["the release is another song", { other: true }, /doesn't line up with the stems within ±10 ms: .*its highs single out no match/],
    ["a name would carry a path", { insertName: "D:\\bounces\\bass" }, /the privacy check failed/],
    ["a name is a street address", { insertName: "4410 Example Rd 12 14" }, /a street address/],
  ];
  for (const [what, o, msg] of stops) {
    it(`stops, leaving nothing, when ${what}`, async () => {
      const bad = make(what.replace(/\W+/g, "-"), o);
      await expect(transmit(bad.cfg, fake)).rejects.toThrow(msg);
      await expect(transmit(bad.cfg, fake)).rejects.toBeInstanceOf(Stop);
      expect(existsSync(bad.cfg.out!)).toBe(false);
      expect(existsSync(`${bad.cfg.out}.making`)).toBe(false);
    });
  }

  it("renames what the config says to, everywhere, and checks the old name is gone", async () => {
    expect(renamed({ a: "4410 Example Rd 12 14 #2", b: ["x 4410 example rd 12 14"], n: 3, z: null }, { "4410 Example Rd 12 14": "outside ambience" }))
      .toEqual({ a: "outside ambience #2", b: ["x outside ambience"], n: 3, z: null });
    expect(renamed({ a: "a.b (c) $1" }, { "a.b (c)": "$&d" })).toEqual({ a: "$&d $1" }); // the name taken as it's written
    const addr = make("renamed", { insertName: "4410 Example Rd 12 14" });
    const r = await transmit({ ...addr.cfg, rename: { "4410 Example Rd 12 14": "outside ambience" } }, fake);
    expect(r.stems[0].name).toBe("outside ambience");
    const text = walk(addr.cfg.out!).filter((f) => f.endsWith(".json")).map((f) => readFileSync(f, "utf8")).join();
    expect(text).toContain("outside ambience");
    expect(text).not.toMatch(/Example Rd/i);
    // a rename that only changes the case is for looks: what it leaves isn't taken for a private name
    const loud = make("lowercased", { insertName: "BASS" });
    const l = await transmit({ ...loud.cfg, rename: { BASS: "bass" } }, fake);
    expect(l.stems[0].name).toBe("bass");
  });

  it("takes each drum channel's hit from the kit, only where the kit's channels are this song's, and uploads them", async () => {
    const made = make("hits");
    const kit = join(made.dir, "kit");
    const sounds = [
      { id: "ch2", label: "perc", channels: [2] }, // this song's perc: taken (mono)
      { id: "layers-0-1", label: "2 layers: bass + pad", channels: [0, 1] }, // both layers: taken (stereo)
      { id: "ch9", label: "snare", channels: [9] }, // no channel 9 here
      { id: "ch0", label: "kick", channels: [0] }, // channel 0 is the bass: another project's kit
      { id: "ch1", label: "pad", channels: [1] }, // no take (it came out silent)
    ];
    mkdirSync(kit, { recursive: true });
    writeFileSync(join(kit, "manifest.json"), JSON.stringify({ sounds }));
    const perc = new Float32Array(2 * 2205), both = new Float32Array(2 * 4410);
    for (let i = 0; i < 2205; i++) perc[2 * i] = perc[2 * i + 1] = Math.exp(-i / 300) * Math.sin(i / 3);
    for (let i = 0; i < 4410; i++) [both[2 * i], both[2 * i + 1]] = [0.5 * Math.sin(i / 9), 0.4 * Math.sin(i / 7)];
    for (const [id, x] of [["ch2", perc], ["layers-0-1", both], ["ch9", perc], ["ch0", perc]] as const) {
      mkdirSync(join(kit, "takes", id), { recursive: true });
      writeWav(join(kit, "takes", id, `song_x-01_chain_take1.wav`), new Float32Array(x.length), SR); // (copy 2: not this one)
      writeWav(join(kit, "takes", id, `song_x-01_channel_take1.wav`), x, SR);
    }
    const lines: string[] = [];
    const tx = join(made.dir, "transmissions");
    const m = await transmit({ ...made.cfg, out: join(tx, "test-song"), kit }, { ...fake, log: (l) => lines.push(l) });
    expect(m.hits!.map((h) => [h.channels, h.mono, h.seconds])).toEqual([[[0, 1], false, 0.1], [[2], true, 0.05]]);
    expect(lines.find((l) => l.startsWith("7. "))).toBe("7. 2 drum hits from the kit; left out: channel 9 (not this project's), channel 0 (not this project's), channel 1 (no take)");
    for (const [h, x] of [[m.hits![0], both], [m.hits![1], perc]] as const) {
      expect(h.file).toMatch(/^hit\/[0-9a-f]{16}\.webm$/);
      const b = readFileSync(join(tx, "test-song", h.file));
      expect(b.length).toBe(h.bytes);
      const { channels, pcm } = unfake(b);
      expect(channels).toBe(h.mono ? 1 : 2);
      expect(Array.from(pcm)).toEqual(Array.from(h.mono ? x.filter((_, i) => i % 2 === 0) : x));
    }
    const media = join(made.dir, "media");
    buildMedia(tx, media);
    expect(existsSync(join(media, "test-song", m.hits![0].file))).toBe(true);
    expect(HEADERS).toMatch(/\/:route\/hit\/\*\n {2}Cache-Control: public, max-age=31536000, immutable/);
    await expect(transmit({ ...made.cfg, kit: join(made.dir, "nowhere") }, fake)).rejects.toThrow(/no manifest\.json/);
  });

  it("takes the project's time selection when no bars are named, and the newest stems from a bounces folder", async () => {
    const dir = join(root, "bounces");
    const src = make("for-bounces");
    mkdirSync(join(dir, "_check"), { recursive: true });
    for (const [from, to] of [["stems", "stems 2026-01-01 0000"], ["stems", "stems 2026-02-01 0000"]]) {
      mkdirSync(join(dir, to), { recursive: true });
      for (const f of ["1.wav", "2.wav", "3.wav", "stems.json"]) writeFileSync(join(dir, to, f), readFileSync(join(src.dir, from, f)));
    }
    writeFileSync(join(dir, "stems 2026-02-01 0000", "stems.json"), JSON.stringify({ stems: [] })); // the newest: transmit must use it
    writeFileSync(join(dir, "_check", "2026-01-01 0000 bars 1-16, flat.wav"), readFileSync(join(src.dir, "flat.wav")));
    const cfg: Config = { route: "b", flp: src.cfg.flp, release: src.cfg.release, bounces: dir, out: join(dir, "out") };
    await expect(transmit(cfg, fake)).rejects.toThrow(/no stem for inserts 1, 2, 3/);
  });

  it.skipIf(!haveFfmpeg())("encodes with ffmpeg: Opus segments that decode back in place", async () => {
    for (const codec of ["opus", "aac"] as Codec[]) {
      const out = join(good.dir, `ff-${codec}`);
      const r = await transmit({ ...good.cfg, out, codec }, { log: () => {} });
      const ext = codec === "opus" ? "webm" : "m4a";
      expect(r.ext).toBe(ext);
      const cal = mid(decode(join(out, `cal.${ext}`), SR));
      const at = cal.reduce((b, v, i) => (Math.abs(v) > Math.abs(cal[b]) ? i : b), 0);
      expect(Math.abs(at - r.calibration.clickAt)).toBeLessThanOrEqual(codec === "opus" ? 2 : 2048);
      const g = r.stems[1].segments[1]; // the pad, stereo, bars 9-16
      const back = decode(join(out, g.file), SR);
      const want = cut(stems()[2], g.first - g.pre, g.first + g.frames + g.post);
      // AAC's priming isn't trimmed by every decoder; Opus's pre-skip is: within a few frames either way
      const lined = findLag(mid(want), mid(back), 2048);
      expect(Math.abs(lined.lag)).toBeLessThanOrEqual(codec === "opus" ? 1 : 2048);
      expect(lined.correlation).toBeGreaterThan(0.99);
      if (codec === "opus") expect(Math.abs(frames(back) - frames(want))).toBeLessThanOrEqual(2);
    }
  }, 60_000);
});

describe("upload's media folder", { timeout: 60_000 }, () => {
  it("holds every transmission made, its headers and the rights, and refuses one that's wrong", async () => {
    const made = make("for-media");
    const tx = join(root, "transmissions");
    const m = await transmit({ ...made.cfg, out: join(tx, "test-song") }, fake);
    mkdirSync(join(tx, "half.making"), { recursive: true }); // one still being made: left out
    const media = join(root, "media");
    const r = buildMedia(tx, media);
    expect(r.routes).toEqual(["test-song"]);
    const files = walk(media).map((f) => f.slice(media.length + 1).replace(/\\/g, "/"));
    expect(files).toEqual(expect.arrayContaining(["_headers", "index.html", "test-song/manifest.json", "test-song/song.json", `test-song/${m.release.segments[0].file}`]));
    expect(readFileSync(join(media, "_headers"), "utf8")).toBe(HEADERS);
    expect(HEADERS).toMatch(/\/:route\/seg\/\*\n {2}Cache-Control: public, max-age=31536000, immutable/);
    const page = readFileSync(join(media, "index.html"), "utf8");
    expect(page).toContain("© Jace Masters, all rights reserved");
    expect(page).toContain('href="test-song/manifest.json"');

    const song = join(tx, "test-song", "song.json"), kept = readFileSync(song);
    writeFileSync(song, JSON.stringify({ name: "4410 Example Rd 12 14" }));
    expect(() => buildMedia(tx, media)).toThrow(/a street address/);
    writeFileSync(song, kept);
    const seg = join(tx, "test-song", m.stems[0].segments[0].file);
    const bytes = readFileSync(seg);
    rmSync(seg);
    expect(() => buildMedia(tx, media)).toThrow(/is missing/);
    writeFileSync(seg, bytes.subarray(1));
    expect(() => buildMedia(tx, media)).toThrow(/isn't the \d+ bytes/);
    writeFileSync(seg, bytes);
    writeFileSync(join(tx, "test-song", "stray.wav"), "x");
    expect(() => buildMedia(tx, media)).toThrow(/files its manifest doesn't name: stray\.wav/);
    rmSync(join(tx, "test-song", "stray.wav"));
    expect(buildMedia(tx, media).routes).toEqual(["test-song"]);
  });
});
