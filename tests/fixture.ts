// A made-up transmission for the tests and the smoke test: a song built in code (write.ts), read by the decoder, and a
// manifest with no sound in it. Nothing here is Jace's music.
import { readProject } from "../src/flp/project.ts";
import { MP_PLUGIN, MP_ROUTE, MP_VOL } from "../src/flp/project.ts";
import { barsStretch, toSong } from "../src/flp/song.ts";
import { item, note, param, project } from "../src/flp/write.ts";
import type { Manifest, Song } from "../src/transmission/types.ts";
import { peaksPyramid } from "../tools/transmit/dsp.ts";

export const BAR = 384;
export const ROUTE = "made-up";
type Rgb = [number, number, number];

/** Eight bars at 140: drums on insert 1 (kick on 2, sidechaining the bass at level 0; snare on 3), the bass on 4, a vox
 *  recording on 5 (a separator before it), a filter automation (the bass's EQ), the bass's fader automated down and up
 *  in bars 3-4, and the drums again on a track switched off. */
export function madeUpSong(): Song {
  const channels = [
    { name: "kick", insert: 2, color: [220, 60, 60] as Rgb },
    { name: "snare", insert: 3 },
    { name: "bass", type: 2, plugin: "3x Osc", insert: 4, color: [60, 140, 230] as Rgb },
    { name: "vox", type: 4, insert: 5 },
    { name: "filter", type: 5, insert: 0, points: [{ beat: 0, value: 0.2 }, { beat: 32, value: 0.9, tension: -0.5 }] },
    { name: "bass level", type: 5, insert: 0, points: [{ beat: 0, value: 0.8 }, { beat: 4, value: 0.4 }, { beat: 8, value: 0.8 }] },
  ];
  const drums = [];
  for (let t = 0; t < 2 * BAR; t += 96) {
    drums.push(note({ pos: t, channel: 0, key: 60, vel: 110 }));
    if (t % 192 === 96) drums.push(note({ pos: t, channel: 1, key: 62, vel: 90 }));
  }
  const bass = [];
  for (let t = 0, k = 0; t < 4 * BAR; t += 96, k++) bass.push(note({ pos: t, channel: 2, key: [36, 38, 41, 43][k % 4], vel: 64 + (k % 4) * 16, length: 72 }));
  const items = [
    ...[0, 2, 4, 6].map((b, k) => item({ pos: b * BAR, length: 2 * BAR, track: 0, pattern: 1, start: 0, end: 2 * BAR, uid: 1 + k })),
    item({ pos: 2 * BAR, length: 4 * BAR, track: 1, pattern: 2, start: 0, end: 4 * BAR, uid: 10 }),
    item({ pos: 4 * BAR, length: 4 * BAR, track: 2, channel: 3, uid: 11 }),
    item({ pos: 0, length: 8 * BAR, track: 3, channel: 4, uid: 12 }),
    item({ pos: 6 * BAR, length: 2 * BAR, track: 4, pattern: 1, start: 0, end: 2 * BAR, uid: 13 }),
    item({ pos: 2 * BAR, length: 2 * BAR, track: 5, channel: 5, uid: 14 }),
  ];
  const inserts = [
    { name: "Master", slots: [{ name: "Fruity Limiter" }] },
    { name: "drums", routes: [0], slots: [{ name: "Fruity Compressor" }, { name: "Fruity Reeverb 2" }], color: [240, 120, 40] as Rgb },
    { name: "kick", routes: [1, 4] },
    { name: "snare", routes: [1] },
    { name: "bass", routes: [0], slots: [{ name: "Fruity Parametric EQ 2" }] },
    { name: "vox", routes: [0], flags: 76 | 1024 },
  ];
  const pr = readProject(project({
    channels,
    patterns: { 1: { notes: drums, name: "drums", color: [240, 120, 40] }, 2: { notes: bass, name: "bass line", color: [60, 140, 230] } },
    arrangements: [{ id: 1, name: "song", items, muted: [4], tracks: [{ name: "Drums", color: [240, 120, 40] }, { name: "Bass" }, { name: "Vox" }, { name: "Filter" }, { name: "Old drums" }, { name: "Bass level" }] }],
    inserts, current: 1, tempo: 140, selection: null,
    // the Master's fader, as FL saves every insert's; the kick sidechains the bass: a send at level 0
    // (both in the older numbering: no base, the insert in the low 7 bits; the automation links read the same way)
    params: [param(MP_VOL, 0, 0, 12800, 0, 0), param(MP_ROUTE + 4, 2, 0, 0, 0, 0)],
    links: [{ channel: 4, pid: 3, type: MP_PLUGIN, insert: 4, slot: 0, base: 0 }, { channel: 5, pid: MP_VOL, insert: 4, base: 0 }],
  }));
  return toSong(pr, barsStretch(pr, 1, 8));
}

/** The manifest for it: every stem's waveform, no segments (nothing to hear). */
export function madeUpManifest(song: Song): Manifest {
  const sampleRate = 44100;
  const frames = Math.round(song.stretch.seconds * sampleRate);
  return {
    format: 1, route: ROUTE, title: "a made-up song", rights: "Made up for the tests. The code that plays it is MIT.",
    codec: "opus", ext: "webm", sampleRate, frames, segmentBars: 4, overlap: 0.25,
    release: { lag: 0, segments: [], peaks: "peaks/release.bin" },
    stems: song.inserts.filter((i) => i.stem).map((i) => ({ insert: i.index, name: i.name, segments: [], peaks: `peaks/${i.index}.bin` })),
    gains: { stems: 1, release: 1 },
    levels: { stemsLufs: -14, stemsTruePeak: -1, releaseLufs: -14, releaseTruePeak: -1 },
    env: { file: "env.bin", fps: 30, inserts: song.inserts.filter((i) => i.stem).map((i) => i.index) },
    calibration: { file: "cal.webm", sampleRate: 48000, clickAt: 4800 },
    hits: [{ channels: [0], file: "hit/kick.webm", seconds: 0.2, mono: true, bytes: madeUpClick(48000, 480).length }],
    checks: { stemsMatchSong: true, sumCorrelation: 1, sumLag: 0, releaseLag: 0, releaseCorrelation: 1, privacy: [] },
  };
}

/** A waveform for a stem: a tone swelling over the song. */
export function madeUpPeaks(frames: number): Uint8Array {
  const m = new Float32Array(frames);
  for (let i = 0; i < frames; i++) m[i] = Math.sin(i / 20) * (0.2 + 0.7 * (i / frames));
  return peaksPyramid(m);
}

/** The calibration click as a WAV (a browser decodes what the bytes are, whatever the name): one sample at
 *  `clickAt` of 0.2 s at `rate`, which a PCM decoder puts exactly there. */
export function madeUpClick(rate: number, clickAt: number): Uint8Array {
  const n = Math.round(rate * 0.2);
  const b = new DataView(new ArrayBuffer(44 + 2 * n));
  const text = (o: number, s: string) => [...s].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
  text(0, "RIFF");
  b.setUint32(4, 36 + 2 * n, true);
  text(8, "WAVEfmt ");
  b.setUint32(16, 16, true);
  b.setUint16(20, 1, true); // PCM
  b.setUint16(22, 1, true); // mono
  b.setUint32(24, rate, true);
  b.setUint32(28, rate * 2, true);
  b.setUint16(32, 2, true);
  b.setUint16(34, 16, true);
  text(36, "data");
  b.setUint32(40, 2 * n, true);
  b.setInt16(44 + 2 * clickAt, 29000, true);
  return new Uint8Array(b.buffer);
}

/** Every file of the transmission by its path under the route's folder. */
export function madeUpFiles(): Map<string, Uint8Array | string> {
  const song = madeUpSong();
  const manifest = madeUpManifest(song);
  const files = new Map<string, Uint8Array | string>([["song.json", JSON.stringify(song)], ["manifest.json", JSON.stringify(manifest)]]);
  const peaks = madeUpPeaks(manifest.frames);
  for (const s of manifest.stems) files.set(s.peaks, peaks);
  files.set(manifest.release.peaks, peaks);
  // the meters: each stem rising over the song, a byte a frame
  const n = Math.ceil((manifest.frames / manifest.sampleRate) * manifest.env.fps);
  const env = new Uint8Array(8 + n * manifest.env.inserts.length); // "ENV1", the frames per insert, then the frames
  env.set([0x45, 0x4e, 0x56, 0x31]);
  new DataView(env.buffer).setUint32(4, n, true);
  manifest.env.inserts.forEach((_, k) => {
    for (let f = 0; f < n; f++) env[8 + k * n + f] = Math.round((255 * f) / n);
  });
  files.set(manifest.env.file, env);
  files.set(manifest.calibration.file, madeUpClick(manifest.calibration.sampleRate, manifest.calibration.clickAt));
  files.set("hit/kick.webm", madeUpClick(48000, 480)); // the kick's hit (a click: a browser decodes what the bytes are)
  return files;
}

/** A fetch that answers from those files at media/<route>/, 404 for anything else. */
export function madeUpFetch(media = "https://media.test"): typeof fetch {
  const files = madeUpFiles();
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    const path = url.startsWith(`${media}/${ROUTE}/`) ? url.slice(`${media}/${ROUTE}/`.length) : null;
    const f = path != null ? files.get(path) : undefined;
    if (f === undefined) return new Response("not here", { status: 404 });
    return new Response(typeof f === "string" ? f : f.slice().buffer, { status: 200 });
  }) as typeof fetch;
}
