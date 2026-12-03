// ffmpeg, for transmit: each segment encoded on its own (WebM/Opus, or AAC in MP4: the codec spike's settings), with no
// metadata and bit-exact muxing so the same audio always makes the same bytes; and the loudness and true peak of a file
// (EBU R128). FFMPEG names ffmpeg when it isn't on the path.
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

export const FFMPEG = process.env.FFMPEG || "ffmpeg";

export const CODECS = {
  opus: { ext: "webm", args: ["-c:a", "libopus", "-b:a", "96k", "-ar", "48000", "-application", "audio"] },
  aac: { ext: "m4a", args: ["-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart"] },
} as const;
export type Codec = keyof typeof CODECS;

const PLAIN = ["-map_metadata", "-1", "-fflags", "+bitexact", "-flags:a", "+bitexact"];

export function haveFfmpeg(): boolean {
  try {
    return spawnSync(FFMPEG, ["-hide_banner", "-version"]).status === 0;
  } catch {
    return false;
  }
}

/** Interleaved float samples (1 or 2 channels) encoded into a file of their own: its bytes. */
export function encode(pcm: Float32Array, channels: 1 | 2, sampleRate: number, codec: Codec, tmpDir: string, name: string): Promise<Buffer> {
  const c = CODECS[codec];
  const out = join(tmpDir, `${name}.${c.ext}`);
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, [
      "-hide_banner", "-loglevel", "error", "-y", "-f", "f32le", "-ar", String(sampleRate), "-ac", String(channels),
      "-i", "pipe:0", ...c.args, ...PLAIN, out,
    ]);
    let err = "";
    p.stderr.on("data", (d) => (err += d));
    p.on("error", reject);
    p.on("close", (code) => {
      if (code !== 0) return reject(new Error(`ffmpeg failed on ${name}: ${err}`));
      const b = readFileSync(out);
      rmSync(out, { force: true });
      resolve(b);
    });
    p.stdin.on("error", () => {}); // (ffmpeg ending first reports through close)
    p.stdin.end(Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength));
  });
}

/** A file decoded back by ffmpeg, as interleaved stereo float at sampleRate. A mono file is copied to both sides at full
 *  level, as Web Audio plays it (ffmpeg's own upmix puts it 3 dB down on each). */
export function decode(path: string, sampleRate: number): Float32Array {
  const r = spawnSync(FFMPEG, ["-hide_banner", "-i", path, "-f", "f32le", "-ar", String(sampleRate), "-"], { maxBuffer: 1 << 30 });
  const log = String(r.stderr);
  const layout = /Output #0[\s\S]*?Audio: pcm_f32le, \d+ Hz, (mono|stereo)/.exec(log)?.[1];
  if (r.status !== 0 || !layout) throw new Error(`ffmpeg couldn't decode ${path}: ${log.slice(-400)}`);
  const pcm = new Float32Array(r.stdout.buffer.slice(r.stdout.byteOffset, r.stdout.byteOffset + r.stdout.length));
  if (layout === "stereo") return pcm;
  const out = new Float32Array(2 * pcm.length);
  for (let i = 0; i < pcm.length; i++) out[2 * i] = out[2 * i + 1] = pcm[i];
  return out;
}

export interface Loudness {
  lufs: number; // integrated
  truePeak: number; // dBTP
}

/** A file's integrated loudness and true peak, as ffmpeg's ebur128 measures them. */
export function loudness(path: string): Loudness {
  const r = spawnSync(FFMPEG, ["-hide_banner", "-nostats", "-i", path, "-af", "ebur128=peak=true", "-f", "null", "-"], { maxBuffer: 1 << 26 });
  const text = String(r.stderr);
  const summary = text.slice(text.lastIndexOf("Summary:"));
  const lufs = Number(/I:\s+(-?[\d.]+|-inf) LUFS/.exec(summary)?.[1]);
  const tp = /True peak:\s+Peak:\s+(-?[\d.]+|-inf) dBFS/.exec(summary)?.[1];
  if (r.status !== 0 || !Number.isFinite(lufs) || tp === undefined) throw new Error(`ffmpeg couldn't measure ${path}: ${text.slice(-400)}`);
  return { lufs, truePeak: tp === "-inf" ? -Infinity : Number(tp) };
}
