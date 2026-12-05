// transmit: a song, made into a transmission (PLAN.md, section 4). Run on Jace's desktop; nothing it reads is committed.
//
//   node tools/transmit/index.ts --config <config.json> [--song-only]
//
// --song-only remakes song.json alone for a transmission already made (resong, below): the reader learned something.
//
// config.json (paths come from here and the song record, never from the code):
//   { "route": "deja-vu", "record": "<ghillie>/tools/release-kit/songs/deja-vu.json",   (title, master; flp too)
//     "flp": "<the project>",                       (instead of the record's)
//     "bars": "1-112",                              (or the project's saved time selection)
//     "bounces": "<ghillie>/tools/release-kit/out/_bounces/<slug>",   (the newest stems and flat copy there), or
//     "stems": "<a stems folder>", "flat": "<the flat copy>", "release": "<the master>",
//     "out": "out/transmissions/deja-vu", "codec": "opus",
//     "rename": { "<a name>": "<what the page calls it>" },    (in every name it's part of; the old one then fails the
//                                                              privacy check if it's left anywhere)
//     "kit": "<ghillie>/tools/release-kit/out/drum-kit/projects/<slug>" }   (the drum kit's takes: each drum channel's hit)
//
// The steps, each checked before the next; it stops on any failure and leaves no half-made transmission:
//   1. the project read into the Song (src/flp), for the stretch named;
//   2. the stems' inserts against the Song's (bounce.py's stems.json), every stem as long as the stretch;
//   3. the stems summed against FL's flat copy: correlation at least 0.99, its peak at lag 0;
//   4. the release lined up with the stems by cross-correlation, within ±10 ms (correlation at least 0.5; a release
//      whose buses make it sound less like the stems than that is lined up by its highs, whose match has to stand out
//      at least twice as strong as any other within a second, the drums' repeat a beat away included);
//   5. the fair levels: the stems' sum under -1 dBTP, the release turned down to its loudness (turn-down only);
//   6. segments on bar lines (silent ones left out, mono where it is), encoded one by one, named by their hash;
//   7. peaks, the meters' envelopes, the calibration click, the drum hits, song.json and manifest.json;
//   8. the privacy check on every file written.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { barTicks, readProject } from "../../src/flp/project.ts";
import { barsStretch, toSong } from "../../src/flp/song.ts";
import { privacyProblems } from "../../src/transmission/privacy.ts";
import type { Hit, Manifest, Segment, Song } from "../../src/transmission/types.ts";
import { bestLag, correlationAt, cut, dbOf, envelope, findLag, findLagByHighs, isMono, mid, peak, peaksPyramid, planSegments, segmentBars, type SegmentPlan } from "./dsp.ts";
import { CODECS, encode as ffEncode, loudness as ffLoudness, type Codec, type Loudness } from "./encode.ts";
import { readWav, writeWav } from "./wav.ts";

export interface Config {
  route: string;
  title?: string;
  record?: string;
  flp?: string;
  bars?: string;
  bounces?: string;
  stems?: string;
  flat?: string;
  release?: string;
  out?: string;
  codec?: Codec;
  rename?: Record<string, string>;
  kit?: string;
  /** The stems-against-flat bar for a project that doesn't render the same twice (a random plugin, FL's own drift),
   *  0.95 to 0.99; say why in minSumWhy. mud 2k25 in FL 24: two full renders agree 0.94, stems against one 0.98. */
  minSum?: number;
  minSumWhy?: string;
}

/** What transmit hands to ffmpeg, swappable so its tests run without it. */
export interface Tools {
  encode: (pcm: Float32Array, channels: 1 | 2, sampleRate: number, codec: Codec, tmp: string, name: string) => Promise<Uint8Array>;
  loudness: (wavPath: string) => Loudness;
  log: (s: string) => void;
}

export const SILENT_DB = -70; // a segment whose peak (overlap included) is under this isn't written
export const OVERLAP_S = 0.25;
export const MAX_RELEASE_LAG_S = 0.01;
export const SEARCH_S = 1; // how far either way the release's match is looked for
export const MIN_SUM_CORRELATION = 0.99;
export const MIN_RELEASE_CORRELATION = 0.5; // under it, the whole sound can't say where the release sits: its highs must
export const MIN_HIGHS_STANDOUT = 2; // how far the highs' match has to stand above any other within the search (mud's: 3.2,
// its runner-up the drums one beat on)
export const TRUE_PEAK_CEILING = -1; // dBTP: the stems' sum, at the gain the page plays it
export const CAL = { seconds: 0.25, clickAt: 4800 }; // the codec spike's calibration click, at the sources' rate
export const ENV_FPS = 30;
export const RIGHTS = "© Jace Masters, all rights reserved. The code that plays it is MIT; the music isn't.";

/** A check that failed: transmit says which and stops. */
export class Stop extends Error {}

const newest = (dir: string, test: (f: string) => boolean) => {
  const all = existsSync(dir) ? readdirSync(dir).filter(test).sort() : [];
  if (!all.length) throw new Stop(`nothing in ${basename(dir)} to use`);
  return join(dir, all[all.length - 1]);
};

/** The sum check's bar: 0.99 unless the config lowers it, with its reason, no lower than 0.95. */
function sumBar(cfg: Config): number {
  if (cfg.minSum === undefined) return MIN_SUM_CORRELATION;
  if (!(cfg.minSum >= 0.95 && cfg.minSum <= MIN_SUM_CORRELATION)) throw new Stop(`minSum ${cfg.minSum} is outside 0.95 to ${MIN_SUM_CORRELATION}`);
  if (!cfg.minSumWhy) throw new Stop("minSum lowers the sum check: say why in minSumWhy");
  return cfg.minSum;
}

/** Where everything comes from: the config, the song record, the newest stems and flat copy bounce.py made. */
export function resolveConfig(cfg: Config) {
  const rec = cfg.record ? JSON.parse(readFileSync(cfg.record, "utf8")) : {};
  const flp: string | undefined = cfg.flp ?? rec.flp;
  const release: string | undefined = cfg.release ?? rec.audio;
  let stems = cfg.stems, flat = cfg.flat;
  if (cfg.bounces) {
    const b = cfg.bounces;
    stems ??= newest(b, (f) => f.startsWith("stems ") && statSync(join(b, f)).isDirectory());
    flat ??= newest(join(b, "_check"), (f) => f.endsWith(", flat.wav"));
  }
  for (const [what, p] of Object.entries({ project: flp, release, stems, "flat copy": flat }))
    if (!p || !existsSync(p)) throw new Stop(`no ${what}: name it, or a record or bounces folder that has it`);
  if (cfg.kit && !existsSync(join(cfg.kit, "manifest.json"))) throw new Stop("the kit folder named has no manifest.json: the drum kit hasn't rendered this project");
  return {
    route: cfg.route, title: (cfg.title ?? rec.title ?? cfg.route) as string, flp: flp!, release: release!, stems: stems!,
    flat: flat!, bars: cfg.bars, codec: cfg.codec ?? "opus", rename: cfg.rename ?? {}, kit: cfg.kit, minSum: sumBar(cfg), out: resolve(cfg.out ?? join("out", "transmissions", cfg.route)),
  };
}

/** Step 1: the project read into the Song, for the stretch named (or the project's saved time selection), renamed. */
export function songOf(c: { flp: string; bars?: string; rename: Record<string, string> }) {
  const t0 = performance.now();
  const bytes = readFileSync(c.flp);
  const pr = readProject(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  const readMs = performance.now() - t0;
  let stretch;
  if (c.bars) {
    const [a, b] = c.bars.split("-").map(Number);
    stretch = barsStretch(pr, a, b);
  } else if (pr.selection) {
    const bt = barTicks(pr);
    stretch = barsStretch(pr, Math.floor(pr.selection[0] / bt) + 1, Math.ceil(pr.selection[1] / bt));
  } else throw new Stop("the project saves no time selection: name the bars");
  const named = toSong(pr, stretch);
  const song: Song = renamed(named, c.rename);
  return { pr, stretch, named, song, readMs };
}

/** song.json alone, made again from the project for a transmission already made (the reader learned something new:
 *  automation, separators): the stems, segments and the rest stay as they are. It stops unless the song still has a
 *  stem for exactly the inserts the transmission's manifest has, and runs the same privacy check as transmit. */
export function resong(cfg: Config, log: (s: string) => void = console.log): Song {
  const c = resolveConfig(cfg);
  const manPath = join(c.out, "manifest.json");
  if (!existsSync(manPath)) throw new Stop(`no transmission in ${c.out} to remake the song of: run transmit first`);
  const man: Manifest = JSON.parse(readFileSync(manPath, "utf8"));
  const { pr, song } = songOf(c);
  const ours = song.inserts.filter((i) => i.stem).map((i) => i.index).join(), theirs = man.stems.map((s) => s.insert).sort((a, b) => a - b).join();
  if (ours !== theirs) throw new Stop(`the project's stems (inserts ${ours}) aren't the transmission's (${theirs}): run transmit in full`);
  const text = JSON.stringify(song);
  const problems = privacyProblems(text, privateStrings(c, pr));
  if (problems.length) throw new Stop(`the privacy check failed:\n  ${problems.join("\n  ")}`);
  const tmpFile = join(c.out, "song.json.making");
  writeFileSync(tmpFile, text);
  renameSync(tmpFile, join(c.out, "song.json"));
  const auto = song.channels.filter((ch) => ch.auto).length;
  log(`song.json ${(text.length / 1024).toFixed(0)} KB remade in ${c.out}: ${song.clips.length} clips, ${auto} automation clips with their curves, the privacy check clean`);
  return song;
}

/** A few at a time, in the list's order. */
async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

export function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]));
}

/** Every string in x with each name renamed wherever it's part of one, in any case: "<old> #2" becomes "<new> #2". */
export function renamed<T>(x: T, rename: Record<string, string>): T {
  const pairs = Object.entries(rename).map(([from, to]) => [new RegExp(from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), to] as const);
  if (!pairs.length) return x;
  return JSON.parse(JSON.stringify(x), (_k, v) => (typeof v === "string" ? pairs.reduce((s, [re, to]) => s.replace(re, () => to), v) : v));
}

/** The strings no file of a transmission may carry: where things live on this computer, and the names renamed. */
export function privateStrings(c: { flp: string; release: string; stems: string; flat: string; kit?: string; rename?: Record<string, string> }, pr: ReturnType<typeof readProject>): string[] {
  const home = homedir(), user = userInfo().username;
  const all = [
    home, home.replace(/\\/g, "/"), `Users\\${user}`, `Users/${user}`, `home/${user}`,
    c.flp, dirname(c.flp), c.release, dirname(c.release), c.stems, c.flat, c.kit ?? "",
    ...pr.channels.flatMap((ch) => (ch.sample ? [ch.sample, dirname(ch.sample.replace(/\\/g, "/"))] : [])),
    ...pr.inserts.flatMap((i) => i.slots.flatMap((s) => (s.path ? [s.path] : []))),
    // (a rename that only changes the case, WHIP to whip, is for looks: the name isn't private)
    ...Object.entries(c.rename ?? {}).filter(([from, to]) => from.toLowerCase() !== to.toLowerCase()).map(([from]) => from),
  ];
  return [...new Set(all.filter((s) => s && s.length >= 3 && s !== "."))];
}

/** Renames a folder, trying again for a few seconds: on Windows a watcher or the indexer can hold a folder a moment. */
function moveInto(from: string, to: string) {
  for (let i = 0; ; i++) {
    try {
      return renameSync(from, to);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (i >= 40 || !["EPERM", "EBUSY", "EACCES"].includes(code ?? "")) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
}

export async function transmit(cfg: Config, tools: Partial<Tools> = {}): Promise<Manifest> {
  const { encode = ffEncode, loudness = ffLoudness, log = console.log } = tools;
  const c = resolveConfig(cfg);
  const codec = CODECS[c.codec];
  const work = `${c.out}.making`;
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  const tmp = mkdtempSync(join(tmpdir(), "transmit-"));
  try {
    // 1. the Song
    const { pr, stretch, named, song, readMs } = songOf(c);
    const stemInserts = song.inserts.filter((i) => i.stem).map((i) => i.index);
    log(`1. ${basename(c.flp)} (FL ${song.fl}, read in ${readMs.toFixed(0)} ms): ${song.tempo} BPM, bars ${stretch.firstBar}-${stretch.lastBar} ` +
      `(${stretch.seconds.toFixed(2)} s), ${song.clips.length} clips, ${song.channels.length} channels, ${song.inserts.length} inserts, ${stemInserts.length} with stems`);

    // 2. the stems against the Song
    const listed: { insert: number; name: string; file: string }[] = JSON.parse(readFileSync(join(c.stems, "stems.json"), "utf8")).stems;
    const have = listed.map((s) => s.insert);
    const missing = stemInserts.filter((k) => !have.includes(k)), extra = have.filter((k) => !stemInserts.includes(k));
    if (missing.length || extra.length)
      throw new Stop(`the stems don't match the song: no stem for inserts ${missing.join(", ") || "-"}; stems for inserts it doesn't play through ${extra.join(", ") || "-"}`);
    const sr = readWav(join(c.stems, listed[0].file), 1).sampleRate;
    const N = Math.round(stretch.seconds * sr);
    const sum = new Float64Array(2 * N);
    for (const s of listed) {
      const w = readWav(join(c.stems, s.file), N);
      if (w.sampleRate !== sr) throw new Stop(`${s.file} is at ${w.sampleRate} Hz, the others at ${sr}`);
      if (w.frames < N) throw new Stop(`${s.file} lasts ${(w.frames / sr).toFixed(3)} s, less than the stretch (${(N / sr).toFixed(3)} s)`);
      for (let i = 0; i < 2 * N; i++) sum[i] += w.data[i];
    }
    log(`2. ${listed.length} stems, one for every insert the song's sound passes through, each at least ${(N / sr).toFixed(3)} s`);

    // 3. the sum against FL's flat copy
    const sum32 = Float32Array.from(sum);
    const flat = readWav(c.flat, N);
    if (flat.frames < N) throw new Stop("the flat copy is shorter than the stretch");
    if (flat.sampleRate !== sr) throw new Stop(`the flat copy is at ${flat.sampleRate} Hz, the stems at ${sr}`);
    const sm = mid(sum32);
    const at0 = correlationAt(sm, mid(flat.data), 0);
    const best = bestLag(sm, mid(flat.data), 64, 1);
    const bar = (c as { minSum?: number }).minSum ?? MIN_SUM_CORRELATION;
    if (best.lag !== 0 || at0 < bar)
      throw new Stop(`the stems don't add up to FL's flat copy: correlation ${at0.toFixed(5)} at lag 0, best at lag ${best.lag}`);
    log(`3. the stems summed against FL's flat copy: correlation ${at0.toFixed(5)}, its peak at lag 0` +
      (bar < MIN_SUM_CORRELATION ? ` (the bar lowered to ${bar} by the config)` : ""));

    // 4. the release lined up
    const rel = readWav(c.release);
    if (rel.sampleRate !== sr) throw new Stop(`the release is at ${rel.sampleRate} Hz, the stems at ${sr}`);
    const maxLag = Math.round(MAX_RELEASE_LAG_S * sr);
    const rm = mid(rel.data), search = Math.round(SEARCH_S * sr);
    const lined: { lag: number; correlation: number; by: "sound" | "highs"; standout?: number; next?: number } = { ...findLag(sm, rm, search), by: "sound" }; // the true match within a second
    const ms = (lag: number) => `${lag} frames (${((lag / sr) * 1000).toFixed(1)} ms)`;
    if (lined.correlation < MIN_RELEASE_CORRELATION) {
      // its buses (mud's) change the sound too much for the whole of it to say: the highs, where they sit, still can
      const h = findLagByHighs(sm, rm, search, maxLag);
      if (h.standout < MIN_HIGHS_STANDOUT)
        throw new Stop(`the release doesn't line up with the stems within ±10 ms: it matches best ${ms(lined.lag)} late, correlation ${lined.correlation.toFixed(3)}, ` +
          `and its highs single out no match (the best, ${ms(h.lag)}, stands only ${h.standout.toFixed(1)} times above the next, ${ms(h.next)})`);
      Object.assign(lined, { lag: h.lag, correlation: correlationAt(sm, rm, h.lag), by: "highs", standout: h.standout, next: h.next });
    }
    if (Math.abs(lined.lag) > maxLag)
      throw new Stop(`the release doesn't line up with the stems within ±10 ms: it matches best ${ms(lined.lag)} late, correlation ${lined.correlation.toFixed(3)}`);
    const relAligned = cut(rel.data, lined.lag, lined.lag + N);
    log(`4. the release sits ${lined.lag} frames (${((lined.lag / sr) * 1000).toFixed(2)} ms) after the stems, correlation ${lined.correlation.toFixed(3)}` +
      (lined.by === "highs" ? `: too unlike the stems (its buses) for the whole sound to say, so lined up by its highs, whose match stands ${lined.standout!.toFixed(1)} times above any other within a second (the next, ${ms(lined.next!)})` : ""));

    // 5. the fair levels: one gain for all the stems, one for the release, never turned up
    writeWav(join(tmp, "sum.wav"), sum32, sr);
    writeWav(join(tmp, "release.wav"), relAligned, sr);
    const ls = loudness(join(tmp, "sum.wav")), lr = loudness(join(tmp, "release.wav"));
    let stemGain = Math.min(1, 10 ** ((TRUE_PEAK_CEILING - ls.truePeak) / 20));
    let relGain = 10 ** ((ls.lufs + dbOf(stemGain) - lr.lufs) / 20);
    if (relGain > 1) {
      stemGain /= relGain; // the release is the quieter: the stems come down to it instead
      relGain = 1;
    }
    log(`5. the stems' sum ${ls.lufs} LUFS, ${ls.truePeak} dBTP; the release ${lr.lufs} LUFS, ${lr.truePeak} dBTP: ` +
      `the stems play at ${dbOf(stemGain).toFixed(2)} dB, the release at ${dbOf(relGain).toFixed(2)} dB`);

    // 6. segments
    const bars = stretch.lastBar - stretch.firstBar + 1;
    const segBars = segmentBars(stretch.seconds / bars);
    const plan = planSegments(N, stretch.firstBar, bars, segBars, N / bars, Math.round(OVERLAP_S * sr));
    let bytesOut = 0, written = 0, silent = 0, mono = 0;
    const makeTrack = async (key: string, x: Float32Array): Promise<{ segments: Segment[]; peaks: string }> => {
      const keep = plan.filter((p) => dbOf(peak(x, p.first - p.pre, p.first + p.frames + p.post)) >= SILENT_DB);
      silent += plan.length - keep.length;
      mkdirSync(join(work, "seg", key), { recursive: true });
      const segments = await pool(keep, 8, async (p: SegmentPlan): Promise<Segment> => {
        const a = p.first - p.pre, b = p.first + p.frames + p.post;
        const m = isMono(x, a, b);
        const data = await encode(cut(x, a, b, m), m ? 1 : 2, sr, c.codec, tmp, `${key}-${p.index}`);
        const name = `${createHash("sha256").update(data).digest("hex").slice(0, 16)}.${codec.ext}`;
        writeFileSync(join(work, "seg", key, name), data);
        bytesOut += data.length;
        written++;
        if (m) mono++;
        return { bars: p.bars, first: p.first, frames: p.frames, pre: p.pre, post: p.post, file: `seg/${key}/${name}`, mono: m, bytes: data.length };
      });
      mkdirSync(join(work, "peaks"), { recursive: true });
      writeFileSync(join(work, "peaks", `${key}.bin`), peaksPyramid(mid(x)));
      return { segments, peaks: `peaks/${key}.bin` };
    };
    const release = { lag: lined.lag, ...(await makeTrack("release", relAligned)) };
    const env: Uint8Array[] = [];
    const stems: Manifest["stems"] = [];
    for (const s of [...listed].sort((a, b) => a.insert - b.insert)) {
      const w = readWav(join(c.stems, s.file), N);
      const t = await makeTrack(String(s.insert), w.data);
      env.push(envelope(w.data, sr, N, ENV_FPS));
      stems.push({ insert: s.insert, name: song.inserts.find((i) => i.index === s.insert)!.name, ...t });
    }
    log(`6. ${plan.length} segments of ${segBars} bars a track: ${written} written (${mono} mono, ${(bytesOut / 1e6).toFixed(1)} MB), ${silent} silent ones left out`);

    // 7. the meters, the calibration click, song.json and manifest.json
    const per = env[0]?.length ?? 0;
    const envBin = new Uint8Array(8 + per * env.length);
    envBin.set([0x45, 0x4e, 0x56, 0x31], 0); // "ENV1", frames per insert, then each insert's frames in turn
    new DataView(envBin.buffer).setUint32(4, per, true);
    env.forEach((e, k) => envBin.set(e, 8 + k * per));
    writeFileSync(join(work, "env.bin"), envBin);
    const cal = new Float32Array(2 * Math.round(CAL.seconds * sr));
    cal[2 * CAL.clickAt] = cal[2 * CAL.clickAt + 1] = 0.9;
    writeFileSync(join(work, `cal.${codec.ext}`), await encode(cal, 2, sr, c.codec, tmp, "cal"));
    const hits = c.kit ? await drumHits(c.kit, named, work, (x, ch, rate, name) => encode(x, ch, rate, c.codec, tmp, name), codec.ext, log) : [];
    const manifest: Manifest = {
      format: 1, route: c.route, title: c.title, rights: RIGHTS, codec: c.codec, ext: codec.ext, sampleRate: sr, frames: N,
      segmentBars: segBars, overlap: OVERLAP_S, release, stems,
      gains: { stems: stemGain, release: relGain },
      levels: { stemsLufs: ls.lufs, stemsTruePeak: ls.truePeak, releaseLufs: lr.lufs, releaseTruePeak: lr.truePeak },
      env: { file: "env.bin", fps: ENV_FPS, inserts: stems.map((s) => s.insert) },
      calibration: { file: `cal.${codec.ext}`, sampleRate: sr, clickAt: CAL.clickAt },
      ...(hits.length ? { hits } : {}),
      checks: { stemsMatchSong: true, sumCorrelation: at0, sumLag: best.lag, releaseLag: lined.lag, releaseCorrelation: lined.correlation, ...(lined.by === "highs" && { releaseBy: "highs" as const, releaseStandout: lined.standout }), privacy: [] },
    };

    // 8. privacy: the JSON read as text, then every file's bytes
    const forbid = privateStrings(c, pr);
    const songText = JSON.stringify(song), manText = JSON.stringify(manifest, null, 1);
    const problems = [...privacyProblems(songText, forbid).map((p) => `song.json: ${p}`), ...privacyProblems(manText, forbid).map((p) => `manifest.json: ${p}`)];
    writeFileSync(join(work, "song.json"), songText);
    writeFileSync(join(work, "manifest.json"), manText);
    const needles = forbid.flatMap((s) => [Buffer.from(s, "utf8"), Buffer.from(s, "utf16le")]);
    for (const f of walk(work)) {
      const b = readFileSync(f);
      if (needles.some((n) => b.indexOf(n) >= 0)) problems.push(`${f.slice(work.length + 1)} carries a path from this computer`);
    }
    if (problems.length) throw new Stop(`the privacy check failed:\n  ${[...new Set(problems)].join("\n  ")}`);
    rmSync(c.out, { recursive: true, force: true });
    moveInto(work, c.out);
    const files = walk(c.out);
    const total = files.reduce((s, f) => s + statSync(f).size, 0);
    log(`7-8. song.json ${(songText.length / 1024).toFixed(0)} KB, the privacy check clean on ${files.length} files; ${(total / 1e6).toFixed(1)} MB in all, in ${c.out}`);
    return manifest;
  } catch (e) {
    rmSync(work, { recursive: true, force: true });
    throw e;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** Each drum channel's hit from ghillie's drum kit (its manifest.json and takes/<sound>/): copy 1's first take, the
 *  sound through its own insert after its fader. A sound is taken only when every channel it names is in the song, by
 *  the same name (before any rename), so a kit rendered from another version of the project can't put in the wrong
 *  sound; one with no take (it came out silent) is left out. */
export async function drumHits(
  kit: string, song: Song, work: string,
  enc: (pcm: Float32Array, channels: 1 | 2, sampleRate: number, name: string) => Promise<Uint8Array>, ext: string, log: (s: string) => void,
): Promise<Hit[]> {
  const sounds: { id: string; label: string; channels: number[] }[] = JSON.parse(readFileSync(join(kit, "manifest.json"), "utf8")).sounds ?? [];
  const same = (s: string) => s.replace(/\s+/gu, " ").trim();
  const names = new Map(song.channels.map((ch) => [ch.index, same(ch.name)]));
  const hits: Hit[] = [], left: string[] = [];
  for (const s of sounds) {
    const ours = s.channels.map((k) => names.get(k));
    const label = same(s.label);
    const matches = ours.every((n) => n !== undefined) && (ours.length === 1 ? label === ours[0] : label === `${ours.length} layers: ${ours.join(" + ")}`);
    const dir = join(kit, "takes", s.id);
    const take = matches && existsSync(dir) ? readdirSync(dir).find((f) => f.endsWith("_channel_take1.wav")) : undefined;
    if (!take) {
      left.push(`channel ${s.channels.join("+")} (${matches ? "no take" : "not this project's"})`);
      continue;
    }
    const w = readWav(join(dir, take));
    const mono = isMono(w.data, 0, w.frames);
    const data = await enc(cut(w.data, 0, w.frames, mono), mono ? 1 : 2, w.sampleRate, `hit-${s.channels.join("-")}`);
    const file = `hit/${createHash("sha256").update(data).digest("hex").slice(0, 16)}.${ext}`;
    mkdirSync(join(work, "hit"), { recursive: true });
    writeFileSync(join(work, file), data);
    hits.push({ channels: s.channels, file, seconds: w.frames / w.sampleRate, mono, bytes: data.length });
  }
  hits.sort((a, b) => a.channels[0] - b.channels[0]);
  log(`7. ${hits.length} drum hits from the kit${left.length ? `; left out: ${left.join(", ")}` : ""}`);
  return hits;
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("tools/transmit/index.ts")) {
  const i = process.argv.indexOf("--config");
  if (i < 0) {
    console.error("node tools/transmit/index.ts --config <config.json> [--song-only]");
    process.exit(2);
  }
  const cfg = JSON.parse(readFileSync(process.argv[i + 1], "utf8"));
  (process.argv.includes("--song-only") ? Promise.resolve().then(() => resong(cfg)) : transmit(cfg)).catch((e) => {
    console.error(e instanceof Stop ? `transmit stopped: ${e.message}` : e);
    process.exit(1);
  });
}
