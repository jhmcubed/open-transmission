// The mixer's meters, from env.bin: transmit measured each stem's peak 30 times a second (-60 dBFS to 0 as a byte), so
// a meter is a lookup at the song time being heard, with nothing computed while it plays.
import type { Transmission } from "../transmission/load";

export interface Meters {
  fps: number;
  /** 0..1 (-60 dBFS to 0) for an insert at song time `sec`, drawn between the measured frames so a meter moves
   *  smoothly at the screen's own rate, or null when it has no meter */
  level(insert: number, sec: number): number | null;
}

/** env.bin: "ENV1", the frames per insert (u32), then each insert's frames in turn. (A file without the header, as
 *  the first transmissions' tests wrote, is read as the frames alone.) */
export function readMeters(buf: ArrayBuffer, inserts: number[], fps: number): Meters {
  const all = new Uint8Array(buf);
  const head = all.length >= 8 && all[0] === 0x45 && all[1] === 0x4e && all[2] === 0x56 && all[3] === 0x31;
  const bytes = head ? all.subarray(8) : all;
  const n = head ? new DataView(buf).getUint32(4, true) : inserts.length ? Math.floor(bytes.length / inserts.length) : 0;
  const at = new Map(inserts.map((ins, k) => [ins, k * n]));
  return {
    fps,
    level(insert, sec) {
      const o = at.get(insert);
      if (o === undefined) return null;
      const x = sec * fps - 0.5; // (a frame's peak stands for its middle)
      const f = Math.floor(x), w = x - f;
      const a = f >= 0 && f < n ? bytes[o + f] : 0, b = f + 1 >= 0 && f + 1 < n ? bytes[o + f + 1] : 0;
      return (a + (b - a) * w) / 255;
    },
  };
}

/** How fast a meter falls once the sound under it drops, as FL's do: steadily, not at once (0..1 a second: the whole
 *  60 dB in about 0.6 s). It rises as fast as the sound does. */
export const FALL = 1.7;

/** A meter's next height: the level, or where it's falling from, whichever is higher. */
export function fallen(shown: number, level: number, dt: number): number {
  return Math.max(level, shown - FALL * Math.max(0, Math.min(dt, 0.25)));
}

export async function loadMeters(tx: Transmission, get: typeof fetch = fetch): Promise<Meters | null> {
  const e = tx.manifest.env;
  const r = await get(tx.base + e.file).catch(() => null);
  if (!r?.ok) return null;
  return readMeters(await r.arrayBuffer(), e.inserts, e.fps);
}
