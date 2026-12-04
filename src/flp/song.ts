// A Project, made into the Song the page shows (song.json): the stretch the transmission plays, the playlist's rows and
// the clips touching it, the patterns and channels they play, and the mixer's inserts the sound passes through. Which
// inserts carry sound is worked out as ghillie's bounce.py works it out for the stems FL renders (stem_inserts), so
// transmit can hold the two against each other. Nothing private goes in: no sample paths, no plugin states, no paths.
import { CHANNEL_TYPES, INS_SEPARATOR, MP_PAN, MP_PLUGIN, MP_SEND, MP_SLOT_MIX, MP_TRACK, MP_VOL, UNITY, activeSlots, barTicks, itemMuted, paths, seconds, type Arrangement, type AutoLink, type Channel, type Item, type Project } from "./project.ts";
import type { ChannelKind, Song, SongAutoTarget, SongChannel, SongInsert, Stretch } from "../transmission/types.ts";

export const READER = "src/flp 1";

// FL's generators that make no sound of their own (MIDI Out drives another plugin): never a stem
const NO_SOUND = /^(midi out|fruity keyboard controller|control surface|fruity dance)$/i;
// a ghost trigger: a channel named so, on an insert holding a peak or formula controller it drives (unheard in the mix)
const TRIGGER = /peak\s*controller|trigger|ghost/i;
const CONTROLLER = /peak controller|formula controller/i;

/** A channel that can be heard: switched on, not a layer or an automation clip, not a generator with no sound. */
export const makesSound = (c: Channel) => c.enabled && c.type !== 3 && c.type !== 5 && !NO_SOUND.test(c.plugin ?? "");

/** The insert a channel plays into: 0, the Master, when it has none of its own. */
export function insertOf(pr: Project, ch: number): number {
  const k = pr.chan.get(ch)?.insert;
  return k !== null && k !== undefined && k >= 0 && pr.ins.has(k) ? k : 0;
}

/** The arrangement FL opens on, or the first that places anything when that one places nothing. */
export function pickArrangement(pr: Project): Arrangement {
  if (pr.arrangements.some((a) => a.unreadable))
    throw new Error(`can't read the playlist of a project saved by FL ${pr.version}: the reader needs to learn its layout`);
  const a = pr.arrangements.find((x) => x.id === pr.current && x.items.length) ?? pr.arrangements.find((x) => x.items.length);
  if (!a) throw new Error("this project's playlist places nothing");
  return a;
}

/** The arrangement's items that can be heard: not muted themselves, on tracks that are switched on. */
export const sounding = (a: Arrangement) => a.items.filter((it) => !itemMuted(a, it));

/** The channels heard between ticks a and b: notes of sounding pattern clips (not muted, velocity above 0, in the
 *  stretch) and audio clips, a layer's children with it; channels that make sound only. */
export function channelsPlaying(pr: Project, arr: Arrangement, a: number, b: number): Set<number> {
  const out = new Set<number>();
  for (const it of sounding(arr)) {
    if (it.pattern !== undefined) {
      for (const n of pr.patterns.get(it.pattern)?.notes ?? []) {
        if (n.muted || n.vel === 0 || !(it.start! <= n.pos && n.pos < it.end!)) continue;
        const t = it.pos + n.pos - it.start!;
        if (t < b && t + Math.max(1, n.length) > a) out.add(n.channel);
      }
    } else if (it.pos < b && it.pos + it.length > a) out.add(it.channel!);
  }
  for (const c of pr.channels) if (out.has(c.index) && c.type === 3) c.children.forEach((k) => out.add(k));
  return new Set([...out].filter((ch) => pr.chan.has(ch) && makesSound(pr.chan.get(ch)!)));
}

/** The inserts that carry sound between ticks a and b, one stem each, as bounce.py's stem_inserts: a channel heard
 *  there goes to it, it's switched on, it has a way to the Master, and it isn't a ghost trigger's. */
export function stemInserts(pr: Project, arr: Arrangement, a: number, b: number): number[] {
  const feed = new Map<number, number[]>();
  for (const ch of channelsPlaying(pr, arr, a, b)) {
    const k = insertOf(pr, ch);
    feed.set(k, [...(feed.get(k) ?? []), ch]);
  }
  const out: number[] = [];
  for (const k of [...feed.keys()].sort((x, y) => x - y)) {
    const ins = pr.ins.get(k)!;
    if (k && !ins.enabled) continue;
    if (k && !paths(pr, k).length) continue;
    const labels = feed.get(k)!.map((ch) => pr.chan.get(ch)!.label);
    if (k && activeSlots(pr, k).some((s) => CONTROLLER.test(s.label)) && labels.every((x) => TRIGGER.test(x))) continue;
    out.push(k);
  }
  return out;
}

/** The stretch in whole bars, first to last (counted from 1, the last included). */
export function barsStretch(pr: Project, first: number, last: number): Stretch {
  const bt = barTicks(pr);
  if (!(first >= 1 && last >= first)) throw new Error(`bars ${first}-${last} isn't a stretch`);
  return { start: (first - 1) * bt, end: last * bt, firstBar: first, lastBar: last, seconds: seconds(pr, (last - first + 1) * bt) };
}

const kindOf = (c: Channel): ChannelKind =>
  c.type !== null && CHANNEL_TYPES[c.type] ? (CHANNEL_TYPES[c.type] as ChannelKind) : "other";

/** What an automation link moves, as the page reads it (null: not on one of the mixer's inserts). */
export function autoTarget(l: AutoLink): SongAutoTarget | null {
  if (l.insert === null) return null;
  const insert = l.insert;
  if (l.type === MP_TRACK) {
    if (l.pid === MP_VOL) return { insert, what: "volume" };
    if (l.pid === MP_PAN) return { insert, what: "pan" };
    if (l.pid === MP_SLOT_MIX) return { insert, what: "mix", slot: l.slot };
    return { insert, what: "other", param: l.pid };
  }
  if (l.type === MP_SEND) return { insert, what: "send", to: l.pid };
  if (l.type === MP_PLUGIN) return { insert, what: "param", slot: l.slot, param: l.pid };
  return { insert, what: "other", param: l.pid };
}

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;

/** Whether FL draws a separator before insert k, as the page shows the mixer: on it, or on an insert between it and
 *  the one shown before it (left out: nothing plays through it), so a section's gap stays where ghillie put it. */
function separated(pr: Project, kept: number[], k: number): boolean {
  const before = kept[kept.indexOf(k) - 1] ?? -1;
  for (let j = before + 1; j <= k; j++) {
    const f = pr.ins.get(j)?.flags;
    if (f != null && f & INS_SEPARATOR) return true;
  }
  return false;
}

const touches = (it: Item, s: Stretch) => it.pos < s.end && it.pos + it.length > s.start;

export function toSong(pr: Project, stretch: Stretch): Song {
  const arr = pickArrangement(pr);
  const clips = arr.items.filter((it) => touches(it, stretch));
  const patternIds = [...new Set(clips.filter((c) => c.pattern !== undefined).map((c) => c.pattern!))].sort((a, b) => a - b);
  const patterns = patternIds.map((id) => pr.patterns.get(id)).filter((p) => p !== undefined);
  const used = new Set<number>();
  clips.forEach((c) => c.channel !== undefined && used.add(c.channel));
  patterns.forEach((p) => p.notes.forEach((n) => !n.muted && used.add(n.channel)));
  for (const c of pr.channels) if (used.has(c.index) && c.type === 3) c.children.forEach((k) => used.add(k));
  const channels: SongChannel[] = pr.channels.filter((c) => used.has(c.index)).map((c) => {
    const ch: SongChannel = {
      index: c.index, name: c.label, kind: kindOf(c), generator: c.vst ?? (c.type === 2 ? c.plugin || null : null),
      vendor: c.vst ? c.vstVendor : null, insert: insertOf(pr, c.index), color: c.color, on: c.enabled,
    };
    if (c.type === 3) ch.layer = c.children;
    if (c.type === 5 && c.points?.length) {
      const targets = pr.links.filter((l) => l.channel === c.index).map(autoTarget).filter((x) => x !== null);
      ch.auto = { points: c.points.flatMap((p) => [r4(p.beat), r4(p.value), r4(p.tension)]), targets };
    }
    return ch;
  });

  // the mixer: every insert a channel plays into, the inserts their sound passes through, and the Master
  const stems = new Set(stemInserts(pr, arr, stretch.start, stretch.end));
  const keep = new Set<number>([0]);
  for (const c of channels) {
    if (c.kind === "automation") continue;
    keep.add(c.insert);
    for (const p of paths(pr, c.insert)) p.forEach((k) => keep.add(k));
  }
  const kept = [...keep].sort((a, b) => a - b);
  const inserts: SongInsert[] = kept.map((k) => {
    const i = pr.ins.get(k)!;
    return {
      index: k, name: i.label, color: i.color, on: i.enabled, fx: i.fxOn, volume: i.volume / UNITY, pan: i.pan,
      slots: i.slots.map((s) => ({ slot: s.slot, plugin: s.label, vendor: s.vendor, on: s.enabled, mix: s.mix / UNITY })),
      routes: i.routes.filter((d) => pr.ins.has(d)).map((d) => ({ to: d, level: (i.routeLevels.get(d) ?? UNITY) / UNITY })),
      stem: stems.has(k),
      channels: channels.filter((c) => c.insert === k && c.kind !== "automation").map((c) => c.index),
      ...(separated(pr, kept, k) ? { separator: true } : {}),
    };
  });

  const lastTrack = Math.max(-1, ...clips.map((c) => c.track));
  return {
    format: 1, reader: READER, fl: pr.version, ppq: pr.ppq, tempo: pr.tempo, timesig: pr.timesig, barTicks: barTicks(pr),
    stretch, arrangement: arr.name,
    tracks: arr.tracks.slice(0, lastTrack + 1).map((t) => ({ index: t.index, name: t.name, color: t.color, on: t.on })),
    clips: clips.map((it) => ({
      track: it.track, pos: it.pos, length: it.length, muted: itemMuted(arr, it),
      ...(it.pattern !== undefined
        ? { pattern: it.pattern, start: it.start, end: it.end }
        : { channel: it.channel, ...(it.offset && pr.chan.get(it.channel!)?.type === 5 ? { offset: Math.round(it.offset * pr.ppq) } : {}) }),
    })),
    patterns: patterns.map((p) => ({
      id: p.id, name: p.name, color: p.color,
      notes: p.notes.filter((n) => !n.muted).flatMap((n) => [n.pos, n.length, n.key, n.vel, n.channel]),
    })),
    channels, inserts,
  };
}
