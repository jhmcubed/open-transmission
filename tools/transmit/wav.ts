// WAV files in and out, for transmit: FL's 32-bit float stems and a master in 16, 24 or 32-bit PCM or float, read as
// interleaved stereo Float32 (mono doubled).
import { closeSync, openSync, readSync, writeFileSync } from "node:fs";

export interface Wav {
  sampleRate: number;
  channels: number;
  frames: number; // in the file
  data: Float32Array; // stereo, interleaved: up to maxFrames of them
}

const readAt = (fd: number, pos: number, n: number) => {
  const b = Buffer.alloc(n);
  const got = readSync(fd, b, 0, n, pos);
  return b.subarray(0, got);
};

/** A WAV's first maxFrames frames (all of them by default) as interleaved stereo. */
export function readWav(path: string, maxFrames = Infinity): Wav {
  const fd = openSync(path, "r");
  try {
    const riff = readAt(fd, 0, 12);
    if (riff.toString("latin1", 0, 4) !== "RIFF" || riff.toString("latin1", 8, 12) !== "WAVE") throw new Error(`${path}: not a WAV`);
    let pos = 12, fmt: Buffer | null = null;
    for (;;) {
      const h = readAt(fd, pos, 8);
      if (h.length < 8) throw new Error(`${path}: no data chunk`);
      const id = h.toString("latin1", 0, 4), size = h.readUInt32LE(4);
      if (id === "fmt ") fmt = readAt(fd, pos + 8, size);
      else if (id === "data") {
        if (!fmt) throw new Error(`${path}: data before its format`);
        let tag = fmt.readUInt16LE(0);
        const channels = fmt.readUInt16LE(2), sampleRate = fmt.readUInt32LE(4), bits = fmt.readUInt16LE(14);
        if (tag === 0xfffe) tag = fmt.readUInt16LE(24); // WAVE_FORMAT_EXTENSIBLE: the sub-format's first two bytes
        const width = bits / 8, frameBytes = width * channels;
        const total = Math.floor(size / frameBytes);
        const n = Math.min(total, maxFrames);
        const raw = readAt(fd, pos + 8, n * frameBytes);
        const out = new Float32Array(2 * n);
        const sample = (o: number): number => {
          if (tag === 3 && bits === 32) return raw.readFloatLE(o);
          if (tag === 3 && bits === 64) return raw.readDoubleLE(o);
          if (tag === 1 && bits === 16) return raw.readInt16LE(o) / 32768;
          if (tag === 1 && bits === 24) return raw.readIntLE(o, 3) / 8388608;
          if (tag === 1 && bits === 32) return raw.readInt32LE(o) / 2147483648;
          throw new Error(`${path}: a WAV of ${bits}-bit format ${tag} isn't read here`);
        };
        for (let i = 0; i < n; i++) {
          const l = sample(i * frameBytes);
          out[2 * i] = l;
          out[2 * i + 1] = channels > 1 ? sample(i * frameBytes + width) : l;
        }
        return { sampleRate, channels, frames: total, data: out };
      }
      pos += 8 + size + (size & 1);
    }
  } finally {
    closeSync(fd);
  }
}

/** A 32-bit float WAV of interleaved samples. */
export function writeWav(path: string, data: Float32Array, sampleRate: number, channels = 2) {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0, "latin1");
  h.writeUInt32LE(36 + data.byteLength, 4);
  h.write("WAVEfmt ", 8, "latin1");
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(3, 20);
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(sampleRate * 4 * channels, 28);
  h.writeUInt16LE(4 * channels, 32);
  h.writeUInt16LE(32, 34);
  h.write("data", 36, "latin1");
  h.writeUInt32LE(data.byteLength, 40);
  writeFileSync(path, Buffer.concat([h, Buffer.from(data.buffer, data.byteOffset, data.byteLength)]));
}
