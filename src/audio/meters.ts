// The mixer's meters, from env.bin: transmit measured each stem's peak 30 times a second (-60 dBFS to 0 as a byte), so
// a meter is a lookup at the song time being heard, with nothing computed while it plays.
import type { Transmission } from "../transmission/load";

export interface Meters {
  fps: number;
  /** 0..1 (-60 dBFS to 0) for an insert at song time `sec`, or null when it has no meter */
  level(insert: number, sec: number): number | null;
}

export function readMeters(buf: ArrayBuffer, inserts: number[], fps: number): Meters {
  const bytes = new Uint8Array(buf);
  const n = inserts.length ? Math.floor(bytes.length / inserts.length) : 0;
  const at = new Map(inserts.map((ins, k) => [ins, k * n]));
  return {
    fps,
    level(insert, sec) {
      const o = at.get(insert);
      if (o === undefined) return null;
      const f = Math.floor(sec * fps);
      return f >= 0 && f < n ? bytes[o + f] / 255 : 0;
    },
  };
}

export async function loadMeters(tx: Transmission, get: typeof fetch = fetch): Promise<Meters | null> {
  const e = tx.manifest.env;
  const r = await get(tx.base + e.file).catch(() => null);
  if (!r?.ok) return null;
  return readMeters(await r.arrayBuffer(), e.inserts, e.fps);
}
