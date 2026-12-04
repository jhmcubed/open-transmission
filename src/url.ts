// Everything in the address, so any moment can be shared as a link: /deja-vu?t=33.1&z=17-49&i=12&loop=33-40&solo=12,34
// &mute=5&fader=4:80.5&pan=4:-30. Bars in it, for people to read; ticks in the page.
import { NO_MIX, PAN_FULL, type Desk, type Mix } from "./audio/mix";
import { barsBeats, parseBarsBeats, type Clock } from "./transmission/model";

export interface Place {
  route: string | null;
  t: number; // ticks from the stretch's start
  view: [number, number] | null; // ticks; null: the whole song
  insert: number | null; // the insert opened
  loop: [number, number] | null; // ticks, whole bars
  mix: Mix; // the inserts soloed and muted
  desk?: Desk; // the faders and knobs moved (fader= in FL's percent, pan= in percent left − or right +)
}

const ROUTE = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** The route from a path ("/deja-vu", "/deja-vu/") or, failing that, ?s=. */
export function routeOf(path: string, search: string): string | null {
  const first = path.split("/").filter(Boolean)[0] ?? new URLSearchParams(search).get("s") ?? "";
  const r = decodeURIComponent(first).toLowerCase();
  return ROUTE.test(r) ? r : null;
}

export function readPlace(c: Clock, path: string, search: string): Place {
  const q = new URLSearchParams(search);
  const t = parseBarsBeats(c, q.get("t") ?? "") ?? 0;
  let view: Place["view"] = null;
  const z = /^(\d+)-(\d+)$/.exec(q.get("z") ?? "");
  if (z) {
    const a = (Number(z[1]) - 1) * c.barTicks, b = Number(z[2]) * c.barTicks;
    if (Number(z[1]) >= 1 && b > a && a < c.length) view = [a, Math.min(c.length, b)];
  }
  const i = /^\d+$/.test(q.get("i") ?? "") ? Number(q.get("i")) : null;
  const desk = deskOf(q.get("fader"), q.get("pan"));
  return { route: routeOf(path, search), t: Math.min(t, c.length), view, insert: i, loop: bars(c, q.get("loop")), mix: { solo: inserts(q.get("solo")), mute: inserts(q.get("mute")) }, ...(desk.size ? { desk } : {}) };
}

/** "4:80.5,12:0" and "4:-30": the faders moved (FL's percent, 0–125) and the knobs (percent, −100 to 100), as FL's
 *  values. A knob alone keeps its fader where it was saved: the page fills that in (NaN here). */
function deskOf(f: string | null, p: string | null): Desk {
  const d: Desk = new Map();
  const pairs = (s: string | null) => (s && /^\d+:-?\d+(\.\d+)?(,\d+:-?\d+(\.\d+)?)*$/.test(s) ? s.split(",").map((x) => x.split(":").map(Number) as [number, number]) : []);
  for (const [i, v] of pairs(f)) if (i <= 999 && v >= 0 && v <= 125) d.set(i, { volume: v / 100, pan: NaN });
  for (const [i, v] of pairs(p)) if (i <= 999 && v >= -100 && v <= 100) d.set(i, { volume: d.get(i)?.volume ?? NaN, pan: Math.round((v / 100) * PAN_FULL) });
  return d;
}

/** "12,34": inserts, in order, once each (none when it isn't a list of them). */
function inserts(s: string | null): number[] {
  if (!s || !/^\d+(,\d+)*$/.test(s)) return [];
  return [...new Set(s.split(",").map(Number))].filter((n) => n <= 999).sort((a, b) => a - b);
}

/** "17-49": bars 17 to 49, both whole, as ticks (null when it isn't a stretch of the song). */
function bars(c: Clock, s: string | null): [number, number] | null {
  const m = /^(\d+)-(\d+)$/.exec(s ?? "");
  if (!m) return null;
  const a = (Number(m[1]) - 1) * c.barTicks, b = Math.min(c.length, Number(m[2]) * c.barTicks);
  return Number(m[1]) >= 1 && b > a ? [a, b] : null;
}

/** Whether this page was opened by reloading it (the browser's refresh), not by following a link or typing it. */
export function reloaded(): boolean {
  try {
    const nav = performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (nav) return nav.type === "reload";
    return (performance as unknown as { navigation?: { type: number } }).navigation?.type === 1; // (older Safari)
  } catch {
    return false;
  }
}

/** A place with everything that changes what's heard taken out: no solo, mute, fader, knob or loop, so the release
 *  plays as released. Where it is stays (the playhead, the bars in view, the insert opened). A refresh opens this: a
 *  link opens the mix in it as shared. */
export function asReleased(p: Place): Place {
  return { ...p, loop: null, mix: NO_MIX, desk: undefined };
}

/** The address for a place: only what differs from opening the song fresh. */
export function writePlace(c: Clock, p: Place, keep = ""): string {
  const q = new URLSearchParams(keep);
  for (const k of ["t", "z", "i", "loop", "solo", "mute", "fader", "pan", "s"]) q.delete(k);
  if (p.t > 0) q.set("t", barsBeats(c, p.t).includes(".") ? barsBeats(c, p.t) : `${barsBeats(c, p.t)}.1`);
  if (p.view) {
    const a = Math.floor(p.view[0] / c.barTicks) + 1, b = Math.max(a, Math.ceil(p.view[1] / c.barTicks));
    if (!(a === 1 && b * c.barTicks >= c.length)) q.set("z", `${a}-${b}`);
  }
  if (p.insert != null) q.set("i", String(p.insert));
  const mix = p.mix ?? NO_MIX;
  if (mix.solo.length) q.set("solo", mix.solo.join(","));
  if (mix.mute.length) q.set("mute", mix.mute.join(","));
  const desk = [...(p.desk ?? new Map()).entries()].sort((a, b) => a[0] - b[0]);
  const fader = desk.filter(([, v]) => !Number.isNaN(v.volume)).map(([i, v]) => `${i}:${+(v.volume * 100).toFixed(1)}`);
  const pan = desk.filter(([, v]) => !Number.isNaN(v.pan)).map(([i, v]) => `${i}:${Math.round((v.pan / PAN_FULL) * 100)}`);
  if (fader.length) q.set("fader", fader.join(","));
  if (pan.length) q.set("pan", pan.join(","));
  if (p.loop) q.set("loop", `${Math.floor(p.loop[0] / c.barTicks) + 1}-${Math.max(Math.floor(p.loop[0] / c.barTicks) + 1, Math.ceil(p.loop[1] / c.barTicks))}`);
  const s = q.toString().replace(/%2C/g, ",").replace(/(\d)%3A(-?\d)/g, "$1:$2"); // (fader=4:80.5, readable)
  return `/${p.route ?? ""}${s ? `?${s}` : ""}`;
}
