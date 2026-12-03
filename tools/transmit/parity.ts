// Parity: the TypeScript reader against ghillie's flp.py on every project, local only (Jace's projects never leave his
// desktop). parity_dump.py writes what flp.py reads, one JSON line a project; this reads each project again with
// src/flp and compares, field by field: the channels, the inserts with their slots, routes, levels and paths to the
// Master, the notes each channel plays in the song and its clips, the arrangements and the song's items.
//
//   node tools/transmit/parity.ts <list.json: {"projects": [paths]}> <flp.py's out.jsonl> [--report out.json]
import { readFileSync, writeFileSync } from "node:fs";
import {
  barTicks, paths, readProject, songClips, songNotes, type Project,
} from "../../src/flp/project.ts";

export function dump(pr: Project) {
  const song = pr.song;
  return {
    version: pr.version, tempo: pr.tempo, ppq: pr.ppq, timesig: pr.timesig, loop_active: pr.loopActive,
    selection: pr.selection, current: pr.current, bar_ticks: barTicks(pr),
    channels: pr.channels.map((c) => [
      c.index, c.type, c.typeName, c.insert, c.enabled, c.name, c.display, c.plugin, c.vst, c.vstVendor, c.sample,
      c.children, c.levels, c.label,
    ]),
    patterns: [...pr.patterns.values()].sort((a, b) => a.id - b.id).map((p) => [p.id, p.name, p.notes.length]),
    arrangements: pr.arrangements.map((a) => [a.id, a.name, a.items.length, a.unreadable, [...a.muted].sort((x, y) => x - y), a.tracks.length]),
    song: song ? song.id : null,
    items: (song?.items ?? []).map((it) => [
      it.pos, it.length, it.track, it.clipMuted, it.pattern ?? null, it.start ?? null, it.end ?? null, it.channel ?? null,
    ]),
    notes: Object.fromEntries(pr.channels.map((c) => [
      String(c.index), songNotes(pr, c.index).map(([pid, n, t]) => [pid, n.pos, n.key, n.vel, n.length, t]),
    ])),
    clips: Object.fromEntries(pr.channels.map((c) => [String(c.index), songClips(pr, c.index).map((it) => [it.pos, it.length, it.track])])),
    inserts: pr.inserts.map((i) => [
      i.index, i.name, i.flags, i.routes, [...i.routeLevels].sort((a, b) => a[0] - b[0] || a[1] - b[1]), i.volume, i.pan,
      i.fxOn, i.enabled, i.label,
      i.slots.map((s) => [s.slot, s.internal, s.display, s.name, s.vendor, s.enabled, s.mix, s.label, s.pinsUnconnected]),
    ]),
    paths: Object.fromEntries(
      pr.inserts.filter((i) => pr.channels.some((c) => c.insert === i.index)).map((i) => [String(i.index), paths(pr, i.index)]),
    ),
  };
}

/** Where two JSON values first differ, as a path and both values; null when they're the same. */
export function firstDiff(a: unknown, b: unknown, at = ""): string | null {
  if (a === b) return null;
  if (typeof a === "number" && typeof b === "number" && Math.abs(a - b) < 1e-9) return null;
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const d = firstDiff(a[i], b[i], `${at}[${i}]`);
      if (d) return d;
    }
    return null;
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) {
      const d = firstDiff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${at}.${k}`);
      if (d) return d;
    }
    return null;
  }
  const show = (v: unknown) => JSON.stringify(v)?.slice(0, 120);
  return `${at}: flp.py ${show(a)}, src/flp ${show(b)}`;
}

function main(listing: string, pyOut: string, report?: string) {
  const projects: string[] = JSON.parse(readFileSync(listing, "utf8")).projects;
  const py = new Map<string, { ok: boolean; read?: unknown; error?: string }>();
  for (const line of readFileSync(pyOut, "utf8").split("\n")) if (line.trim()) {
    const r = JSON.parse(line);
    py.set(r.path, r);
  }
  const rows: { path: string; same: boolean; why?: string; ms?: number; bytes?: number }[] = [];
  for (const p of projects) {
    const want = py.get(p);
    if (!want) continue;
    let got: unknown, err: string | null = null, ms = 0, bytes = 0;
    try {
      const b = readFileSync(p);
      bytes = b.length;
      const t0 = performance.now();
      const pr = readProject(new Uint8Array(b.buffer, b.byteOffset, b.byteLength));
      ms = performance.now() - t0;
      got = JSON.parse(JSON.stringify(dump(pr)));
    } catch (e) {
      err = String(e);
    }
    if (!want.ok || err) {
      const same = !want.ok && !!err;
      rows.push({ path: p, same, why: `flp.py: ${want.ok ? "read it" : want.error}; src/flp: ${err ?? "read it"}` });
      continue;
    }
    const d = firstDiff(want.read, got);
    rows.push({ path: p, same: !d, why: d ?? undefined, ms, bytes });
  }
  const same = rows.filter((r) => r.same).length;
  const failedBoth = rows.filter((r) => r.same && r.why).length;
  console.log(`parity: ${same} of ${rows.length} projects read the same by src/flp as by flp.py` +
    (failedBoth ? ` (${failedBoth} of them unreadable to both)` : ""));
  for (const r of rows.filter((r) => !r.same).slice(0, 20)) console.log(`  ${r.path.split(/[\\/]/).slice(-2).join("/")}: ${r.why}`);
  const big = rows.filter((r) => r.bytes).sort((a, b) => b.bytes! - a.bytes!)[0];
  if (big) console.log(`the largest, ${(big.bytes! / 1e6).toFixed(1)} MB, read in ${big.ms!.toFixed(1)} ms`);
  if (report) writeFileSync(report, JSON.stringify({ same, of: rows.length, rows }, null, 1));
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("tools/transmit/parity.ts")) {
  const [listing, pyOut, ...rest] = process.argv.slice(2);
  const r = rest.indexOf("--report");
  main(listing, pyOut, r >= 0 ? rest[r + 1] : undefined);
}
