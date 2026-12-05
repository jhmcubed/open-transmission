// A transmission from the media site: song.json and manifest.json first (the song drawn from them alone), then each
// track's waveform peaks when a clip that needs them comes into view.
import type { Manifest, Song } from "./types";

export const MEDIA = "https://open-transmission-media.pages.dev";

/** The transmissions there are, newest last: the index lists them. */
export const TRANSMISSIONS: { route: string; title: string; feat?: string; released: string }[] = [
  { route: "deja-vu", title: "déjà vu", released: "04/19/2024" },
  { route: "mud", title: "mud", feat: "jace masters", released: "09/19/2025" },
];

/** Where the media is: its own site, or (on this computer only, for the smoke test and development) ?media=. */
export function mediaBase(loc: { hostname: string; search: string }): string {
  const asked = new URLSearchParams(loc.search).get("media");
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(loc.hostname);
  return asked && local && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(asked) ? asked : MEDIA;
}

export interface Transmission {
  route: string;
  base: string; // the route's folder on the media site
  song: Song;
  manifest: Manifest;
}

export class NotFound extends Error {}

export async function loadTransmission(route: string, media: string, get: typeof fetch = fetch): Promise<Transmission> {
  const base = `${media}/${route}/`;
  const json = async <T,>(f: string): Promise<T> => {
    const r = await get(base + f);
    if (r.status === 404) throw new NotFound(route);
    if (!r.ok) throw new Error(`${f}: ${r.status}`);
    return (await r.json()) as T;
  };
  const [song, manifest] = await Promise.all([json<Song>("song.json"), json<Manifest>("manifest.json")]);
  if (song.format !== 1 || manifest.format !== 1) throw new Error("a transmission in a format this page doesn't read");
  return { route, base, song, manifest };
}

/** A track's waveform: for each bucket size, every bucket's lowest and highest sample as bytes (-127..127), as transmit's
 *  peaksPyramid lays it out. "PKS2" scales the bytes to the track's own loudest sample and stores that scale; "PKS1"
 *  (the first upload) has them at full scale. */
export interface Peaks {
  sizes: number[];
  length: number; // frames
  levels: Int8Array[];
  scale: number; // what a byte of 127 stands for
  peak: number; // its loudest sample (0..1): a waveform is drawn scaled to it, so a quiet stem still shows its shape
}

export function readPeaks(buf: ArrayBuffer): Peaks {
  const v = new DataView(buf);
  const magic = buf.byteLength >= 8 ? String.fromCharCode(...new Uint8Array(buf, 0, 4)) : "";
  if (magic !== "PKS1" && magic !== "PKS2") throw new Error("not a peaks file");
  const scale = magic === "PKS2" ? v.getFloat32(4, true) : 1;
  const o = magic === "PKS2" ? 8 : 4;
  const n = v.getUint32(o, true);
  const sizes = Array.from({ length: n }, (_, i) => v.getUint32(o + 4 + 4 * i, true));
  const length = v.getUint32(o + 4 + 4 * n, true);
  let at = o + 8 + 4 * n;
  const levels = sizes.map((s) => {
    const count = 2 * Math.ceil(length / s);
    const l = new Int8Array(buf, at, count);
    at += count;
    return l;
  });
  const top = levels[levels.length - 1] ?? new Int8Array(0);
  let peak = 0;
  for (let i = 0; i < top.length; i++) peak = Math.max(peak, Math.abs(top[i]));
  return { sizes, length, levels, scale, peak: (peak / 127) * scale };
}

/** The lowest and highest sample (-1..1) over frames [a, b), from the coarsest level that still has a bucket in it. */
export function peakRange(p: Peaks, a: number, b: number): [number, number] {
  const span = Math.max(1, b - a);
  let k = 0;
  while (k + 1 < p.sizes.length && p.sizes[k + 1] <= span) k++;
  const size = p.sizes[k], l = p.levels[k];
  let lo = 0, hi = 0;
  for (let i = Math.max(0, Math.floor(a / size)), e = Math.min(l.length / 2, Math.ceil(b / size)); i < e; i++) {
    if (l[2 * i] < lo) lo = l[2 * i];
    if (l[2 * i + 1] > hi) hi = l[2 * i + 1];
  }
  return [(lo / 127) * p.scale, (hi / 127) * p.scale];
}
