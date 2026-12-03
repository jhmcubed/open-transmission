// Everything in the address, so any moment can be shared as a link: /deja-vu?t=33.1&z=17-49&i=12&loop=33-40&solo=12,34
// &mute=5. Bars in it, for people to read; ticks in the page.
import { NO_MIX, type Mix } from "./audio/mix";
import { barsBeats, parseBarsBeats, type Clock } from "./transmission/model";

export interface Place {
  route: string | null;
  t: number; // ticks from the stretch's start
  view: [number, number] | null; // ticks; null: the whole song
  insert: number | null; // the insert opened
  loop: [number, number] | null; // ticks, whole bars
  mix: Mix; // the inserts soloed and muted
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
  return { route: routeOf(path, search), t: Math.min(t, c.length), view, insert: i, loop: bars(c, q.get("loop")), mix: { solo: inserts(q.get("solo")), mute: inserts(q.get("mute")) } };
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

/** The address for a place: only what differs from opening the song fresh. */
export function writePlace(c: Clock, p: Place, keep = ""): string {
  const q = new URLSearchParams(keep);
  for (const k of ["t", "z", "i", "loop", "solo", "mute", "s"]) q.delete(k);
  if (p.t > 0) q.set("t", barsBeats(c, p.t).includes(".") ? barsBeats(c, p.t) : `${barsBeats(c, p.t)}.1`);
  if (p.view) {
    const a = Math.floor(p.view[0] / c.barTicks) + 1, b = Math.max(a, Math.ceil(p.view[1] / c.barTicks));
    if (!(a === 1 && b * c.barTicks >= c.length)) q.set("z", `${a}-${b}`);
  }
  if (p.insert != null) q.set("i", String(p.insert));
  const mix = p.mix ?? NO_MIX;
  if (mix.solo.length) q.set("solo", mix.solo.join(","));
  if (mix.mute.length) q.set("mute", mix.mute.join(","));
  if (p.loop) q.set("loop", `${Math.floor(p.loop[0] / c.barTicks) + 1}-${Math.max(Math.floor(p.loop[0] / c.barTicks) + 1, Math.ceil(p.loop[1] / c.barTicks))}`);
  const s = q.toString().replace(/%2C/g, ",");
  return `/${p.route ?? ""}${s ? `?${s}` : ""}`;
}
