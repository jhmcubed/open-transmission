// The codec spike's files (PLAN.md, phase 0): the test signal cut into segments with padding either side, each
// encoded on its own as WebM/Opus and as AAC in MP4, plus the calibration click in both, into public/spike/audio/.
//
//   node tools/spike/make.mjs                          (FFMPEG names ffmpeg if it isn't on the path)
//   node tools/spike/make.mjs --source <wav> [--from <s>]
//
// With --source, 20 s of a real recording from --from (default 40 s) instead of the sweeps, into out/spike-local/:
// outside public/, so no build ever carries it, and git ignores out/. Jace's music is never committed. Its exact
// samples go alongside (ref.f32) for the page to check against. run.mjs serves it as /spike/local/ (--set local).
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { CAL_S, CLICK_AT, SECONDS, SR, segments, value } from "../../public/spike/signal.js";

const FFMPEG = process.env.FFMPEG || "ffmpeg";
const { values: opt } = parseArgs({ options: { source: { type: "string" }, from: { type: "string", default: "40" } } });
const OUT = new URL(opt.source ? "../../out/spike-local/" : "../../public/spike/audio/", import.meta.url);
const CODECS = [
  { name: "opus", ext: "webm", args: ["-c:a", "libopus", "-b:a", "96k", "-ar", "48000", "-application", "audio"] },
  { name: "aac", ext: "m4a", args: ["-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart"] },
];

/** A stereo 32-bit float WAV of frames [a, b) of fn(ch, i). */
function wav(a, b, fn) {
  const n = b - a;
  const data = Buffer.alloc(n * 8);
  for (let i = 0; i < n; i++) for (let ch = 0; ch < 2; ch++) data.writeFloatLE(fn(ch, a + i), i * 8 + ch * 4);
  const h = Buffer.alloc(58);
  h.write("RIFF", 0);
  h.writeUInt32LE(50 + data.length, 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
  h.writeUInt32LE(18, 16);
  h.writeUInt16LE(3, 20); // IEEE float
  h.writeUInt16LE(2, 22);
  h.writeUInt32LE(SR, 24);
  h.writeUInt32LE(SR * 8, 28);
  h.writeUInt16LE(8, 32);
  h.writeUInt16LE(32, 34);
  h.writeUInt16LE(0, 36);
  h.write("fact", 38);
  h.writeUInt32LE(4, 42);
  h.writeUInt32LE(n, 46);
  h.write("data", 50);
  h.writeUInt32LE(data.length, 54);
  return Buffer.concat([h, data]);
}

function encode(src, dst, args) {
  const r = spawnSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", "-i", src, ...args, dst]);
  if (r.status !== 0) throw new Error(`ffmpeg failed on ${dst}: ${r.stderr}`);
}

/** SECONDS of a recording from `from` seconds, as interleaved stereo float at SR. */
function readSource(path, from) {
  const r = spawnSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-ss", String(from), "-t", String(SECONDS), "-i", path, "-f", "f32le", "-ac", "2", "-ar", String(SR), "-"], { maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`ffmpeg couldn't read the source: ${r.stderr}`);
  const pcm = new Float32Array(r.stdout.buffer.slice(r.stdout.byteOffset, r.stdout.byteOffset + r.stdout.length));
  if (pcm.length < SECONDS * SR * 2) throw new Error(`the source has under ${SECONDS} s after ${from} s`);
  return pcm.subarray(0, SECONDS * SR * 2);
}

mkdirSync(OUT, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), "ot-spike-"));
try {
  const pcm = opt.source ? readSource(opt.source, Number(opt.from)) : null;
  const sig = pcm ? (ch, i) => pcm[2 * i + ch] : (ch, i) => value(ch, i / SR);
  const cal = (_ch, i) => (i === CLICK_AT ? 0.9 : 0);
  const manifest = { sampleRate: SR, seconds: SECONDS, clickAt: CLICK_AT, codecs: {} };
  if (pcm) {
    writeFileSync(new URL("ref.f32", OUT), Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength));
    manifest.reference = "ref.f32";
  }
  writeFileSync(join(tmp, "cal.wav"), wav(0, Math.round(CAL_S * SR), cal));
  const segs = segments();
  for (const s of segs) writeFileSync(join(tmp, `seg${s.i}.wav`), wav(s.start - s.pre, s.end + s.post, sig));
  for (const c of CODECS) {
    const dir = new URL(`${c.name}/`, OUT);
    mkdirSync(dir, { recursive: true });
    encode(join(tmp, "cal.wav"), new URL(`cal.${c.ext}`, dir).pathname.slice(1), c.args);
    for (const s of segs) encode(join(tmp, `seg${s.i}.wav`), new URL(`seg${s.i}.${c.ext}`, dir).pathname.slice(1), c.args);
    manifest.codecs[c.name] = { ext: c.ext, segments: segs.map((s) => ({ ...s, file: `${c.name}/seg${s.i}.${c.ext}` })), cal: `${c.name}/cal.${c.ext}` };
  }
  writeFileSync(new URL("manifest.json", OUT), JSON.stringify(manifest, null, 2) + "\n");
  console.log(`made ${segs.length} segments${pcm ? " of the source" : ""} and a calibration click, in ${CODECS.map((c) => c.name).join(" and ")}`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
