// An FL Studio project read into plain data: channels, patterns and their notes, arrangements and the playlist, the
// mixer. A port of ghillie's flp.py (its Project), which reads all of Jace's projects, plus what flp.py doesn't read:
// the names and colours of playlist tracks, channels, patterns and inserts. Read-only: nothing here writes a project.
import {
  E_ARR_CURRENT, E_ARR_NAME, E_ARR_NEW, E_AUTO_LINK, E_AUTO_POINTS, E_CH_COLOR, E_CH_ENABLED, E_CH_INSERT, E_CH_INSERT_W, E_CH_LEVELS, E_CH_NAME,
  E_CH_NEW, E_CH_TYPE, E_INS_COLOR, E_INS_FLAGS, E_INS_NAME, E_INS_OUTPUT, E_INS_ROUTING, E_LAYER_CHILD, E_LOOP_ACTIVE,
  E_LOOP_RANGE, E_MIXER_PARAMS, E_PAT_COLOR, E_PAT_NAME, E_PAT_NEW, E_PAT_NOTES, E_PLAYLIST, E_PLUG_DATA,
  E_PLUG_INTERNAL, E_PLUG_NAME, E_SAMPLE_PATH, E_SLOT_INDEX, E_TEMPO, E_TEMPO_COARSE, E_TEMPO_FINE, E_TIMESIG_BEAT,
  E_TIMESIG_NUM, E_TRACK_DATA, E_TRACK_NAME, E_VERSION, type FlpEvent, ival, latin1Text, parse, txt, view,
} from "./events.ts";

export const CHANNEL_TYPES: Record<number, string> = { 0: "sampler", 2: "plugin", 3: "layer", 4: "audio clip", 5: "automation" };

// insert flags (PyFLP's InsertFlags)
export const INS_FX_ON = 4; // the insert's "enable effects" switch
export const INS_ENABLED = 8; // the insert's on/off (mute) switch
export const INS_SEPARATOR = 1 << 10; // a separator drawn before the insert (FL's Insert > Group > Separator)
// mixer param ids (PyFLP's MixerParamsEvent)
export const MP_SLOT_ON = 0;
export const MP_SLOT_MIX = 1;
export const MP_ROUTE = 64; // 64 + destination insert: the send level
export const MP_VOL = 192;
export const MP_PAN = 193;
export const UNITY = 12800; // 100% volume or send level
export const MP_TRACK = 0x1f; // a mixer-param record's type byte (its 6th) for a mixer track's own parameters
export const MP_SEND = 0x20; // FL 2026's type byte for a send level: param byte = destination insert, track = source
export const MP_PLUGIN = 0x80; // an automation link's type byte for a parameter of the plugin in an effect slot
export const AUTO_POINT = 24; // bytes per automation point
export const AUTO_HEAD = 21; // bytes before an automation channel's points (the count is its last four)

export const NOTE_SIZE = 24;
export const NOTE_MUTED = 32; // in a note's colour byte: the note is muted in the piano roll (plays nothing)
export const ITEM_SIZES = [32, 60, 88] as const;
export const ITEM_MUTED = 0x2000; // in an item's flags (bytes 18-19): the clip is muted in the playlist

/** A colour as FL saves it: red, green, blue (its fourth byte is 0). */
export type Rgb = [number, number, number];

export interface Channel {
  index: number;
  type: number | null;
  typeName: string;
  insert: number | null;
  enabled: boolean;
  name: string | null;
  display: string | null;
  plugin: string | null; // FL's own plugin name: "Fruity Wrapper" for a VST, "Fruit Kick", ...
  vst: string | null;
  vstVendor: string | null;
  sample: string | null; // a path on Jace's computer: never leaves the decoder (song.ts)
  children: number[];
  levels: { pan: number; vol: number } | null;
  color: Rgb | null;
  label: string;
  points?: AutoPoint[]; // an automation clip's
}

/** A point of an automation clip: where (in beats from the clip's start), its value (0-1) and the bend of the curve
 *  from the point before (-1 to 1). */
export interface AutoPoint {
  beat: number;
  value: number;
  tension: number;
}

/** What an automation clip moves (event 227): the four id bytes of a mixer-param record. type MP_TRACK: an insert's
 *  own parameter (pid MP_VOL, MP_PAN, MP_SLOT_MIX of `slot`, ...); MP_SEND: the send to insert pid; MP_PLUGIN: the
 *  plugin in `slot`'s parameter pid. `insert` is null where its track isn't a mixer insert's. */
export interface AutoLink {
  channel: number;
  type: number;
  pid: number;
  insert: number | null;
  slot: number;
}

export interface Note {
  pos: number;
  flags: number;
  channel: number;
  length: number;
  key: number;
  group: number;
  fine: number;
  release: number;
  midiCh: number;
  pan: number;
  vel: number;
  modX: number;
  modY: number;
  muted: boolean;
}

export interface Pattern {
  id: number;
  name: string | null;
  color: Rgb | null;
  notes: Note[];
}

export interface Item {
  pos: number;
  length: number;
  track: number;
  clipMuted: boolean;
  pattern?: number; // a pattern clip shows its pattern from start to end (ticks into the pattern)
  start?: number;
  end?: number;
  channel?: number; // an audio or automation clip
  offset?: number; // an audio or automation clip trimmed on the left (automation: beats into its points)
}

export interface Track {
  index: number;
  on: boolean;
  name: string | null;
  color: Rgb | null;
}

export interface Arrangement {
  id: number;
  name: string | null;
  items: Item[];
  muted: Set<number>; // the tracks switched off
  tracks: Track[];
  unreadable: boolean; // items of a size no known FL uses
}

export interface Slot {
  slot: number;
  internal: string | null;
  display: string | null;
  name: string | null; // a VST's own name
  vendor: string | null;
  path: string | null; // where the VST lives on Jace's computer: never leaves the decoder
  pinsUnconnected: boolean;
  enabled: boolean;
  mix: number;
  label: string;
}

export interface Insert {
  index: number;
  name: string | null;
  color: Rgb | null;
  flags: number | null;
  slots: Slot[];
  routes: number[];
  routeLevels: Map<number, number>; // a send's level (UNITY = 100%; 0 is a sidechain-only send)
  volume: number;
  pan: number;
  fxOn: boolean;
  enabled: boolean;
  label: string;
}

export interface Project {
  ppq: number;
  version: string;
  tempo: number;
  timesig: [number, number];
  loopActive: number | null;
  selection: [number, number] | null; // the time selection saved with the project, in ticks
  current: number; // the arrangement FL opens on
  channels: Channel[];
  chan: Map<number, Channel>;
  patterns: Map<number, Pattern>;
  arrangements: Arrangement[];
  song: Arrangement | null;
  inserts: Insert[];
  ins: Map<number, Insert>;
  links: AutoLink[];
  events: FlpEvent[];
}

const u16 = (d: Uint8Array, at: number) => d[at] | (d[at + 1] << 8);
const u32 = (d: Uint8Array, at: number) => (d[at] | (d[at + 1] << 8) | (d[at + 2] << 16) | (d[at + 3] << 24)) >>> 0;
const i32 = (d: Uint8Array, at: number) => d[at] | (d[at + 1] << 8) | (d[at + 2] << 16) | (d[at + 3] << 24);
const f32 = (d: Uint8Array, at: number) => new DataView(d.buffer, d.byteOffset + at, 4).getFloat32(0, true);
const f64 = (d: Uint8Array, at: number) => new DataView(d.buffer, d.byteOffset + at, 8).getFloat64(0, true);
const rgb = (d: Uint8Array, at = 0): Rgb | null => (d.length >= at + 3 ? [d[at], d[at + 1], d[at + 2]] : null);

export function readProject(bytes: Uint8Array): Project {
  const f = parse(bytes);
  const ev = f.events;
  let version = "?";
  let tempoEv: Uint8Array | null = null;
  let coarse: number | null = null;
  let fine: number | null = null;
  let selection: [number, number] | null = null;
  let selSeen = false;
  let current = 0;
  for (const { id, data } of ev) {
    if (id === E_VERSION && version === "?") version = latin1Text(data).replace(/\0+$/, "");
    else if (id === E_TEMPO && tempoEv === null) tempoEv = data;
    else if (id === E_TEMPO_COARSE && coarse === null) coarse = ival(data);
    else if (id === E_TEMPO_FINE && fine === null) fine = ival(data);
    else if (id === E_LOOP_RANGE && data.length >= 8 && !selSeen) {
      selSeen = true;
      const a = i32(data, 0), b = i32(data, 4);
      selection = 0 <= a && a < b ? [a, b] : null;
    } else if (id === E_ARR_CURRENT) current = ival(data) ?? 0;
  }
  const tempo = tempoEv !== null ? u32(tempoEv, 0) / 1000 : (coarse ?? 140) + (fine ?? 0) / 1000;
  const first = (id: number) => ev.slice(0, 40).find((e) => e.id === id)?.data[0];
  const timesig: [number, number] = [first(E_TIMESIG_NUM) ?? 4, first(E_TIMESIG_BEAT) ?? 4];
  const loopActive = first(E_LOOP_ACTIVE) ?? null;

  const firstInsert = ev.findIndex((e) => e.id === E_INS_FLAGS);
  if (firstInsert < 0) throw new Error("no mixer in this project (no insert flags)");
  const channels = readChannels(ev, firstInsert);
  const patterns = readPatterns(ev);
  const arrangements = readArrangements(ev, version);
  const song = arrangements.find((a) => a.id === current && a.items.length) ?? arrangements.find((a) => a.items.length) ?? null;
  const inserts = readMixer(ev, firstInsert);
  const links = readLinks(ev, inserts.length);
  return {
    ppq: f.ppq, version, tempo, timesig, loopActive, selection, current, channels,
    chan: new Map(channels.map((c) => [c.index, c])), patterns, arrangements, song, inserts,
    ins: new Map(inserts.map((i) => [i.index, i])), links, events: ev,
  };
}

// ---------------------------------------------------------------- channels

function readChannels(ev: FlpEvent[], end: number): Channel[] {
  const chans: Channel[] = [];
  let cur: Channel | null = null;
  for (let i = 0; i < end; i++) {
    const { id, data: d } = ev[i];
    if (id === E_CH_NEW) {
      cur = {
        index: ival(d) ?? 0, type: null, typeName: "", insert: null, enabled: true, name: null, display: null,
        plugin: null, vst: null, vstVendor: null, sample: null, children: [], levels: null, color: null, label: "",
      };
      chans.push(cur);
      continue;
    }
    if (!cur) continue;
    if (id === E_CH_TYPE) cur.type = d[0];
    else if (id === E_CH_INSERT) cur.insert = (d[0] << 24) >> 24;
    else if (id === E_CH_INSERT_W) cur.insert = (u16(d, 0) << 16) >> 16;
    else if (id === E_CH_ENABLED) cur.enabled = d[0] !== 0;
    else if (id === E_SAMPLE_PATH) cur.sample = txt(d);
    else if (id === E_CH_NAME) cur.name = txt(d);
    else if (id === E_PLUG_INTERNAL) cur.plugin = txt(d);
    else if (id === E_PLUG_NAME) {
      if (cur.display === null) cur.display = txt(d);
    } else if (id === E_CH_COLOR) cur.color = rgb(d);
    if (id === E_PLUG_DATA && cur.plugin === "Fruity Wrapper") {
      const w = parseWrapper(d);
      cur.vst = w.name ?? null;
      cur.vstVendor = w.vendor ?? null;
    } else if (id === E_LAYER_CHILD) cur.children.push(ival(d) ?? 0);
    else if (id === E_CH_LEVELS && d.length >= 8) cur.levels = { pan: i32(d, 0), vol: u32(d, 4) };
    else if (id === E_AUTO_POINTS) cur.points = autoPoints(d);
  }
  for (const c of chans) {
    c.typeName = c.type === null ? "None" : (CHANNEL_TYPES[c.type] ?? String(c.type));
    c.label = c.display || c.name || (c.sample ? stem(c.sample) : null) || c.vst || c.plugin || `channel ${c.index}`;
  }
  return chans;
}

/** A file's name without its folder or extension, as Python's os.path on Windows has it (either slash). */
export function stem(path: string): string {
  const base = path.replace(/^[A-Za-z]:/, "").split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || /^\.+$/.test(base.slice(0, dot))) return base; // a leading dot isn't an extension
  return base.slice(0, dot);
}

// ---------------------------------------------------------------- VST records

/** A VST's "Fruity Wrapper" record (event 213): its chunks in order. Ids (from PyFLP): 31 and 32 the input and output
 *  pins, 53 the plugin's saved state, 54 its name, 55 its file path, 56 its vendor. null if it isn't such a record. */
export function vstChunks(d: Uint8Array): [number, Uint8Array][] | null {
  if (d.length < 4 || ![8, 10, 12].includes(u32(d, 0))) return null;
  const out: [number, Uint8Array][] = [];
  let pos = 4;
  while (pos + 12 <= d.length) {
    const i = u32(d, pos);
    const n = u32(d, pos + 4) + u32(d, pos + 8) * 2 ** 32;
    pos += 12;
    out.push([i, d.subarray(pos, Math.min(d.length, pos + n))]);
    pos += n;
  }
  return out;
}

const utf8 = new TextDecoder("utf-8");

export function parseWrapper(d: Uint8Array): { name?: string; path?: string; vendor?: string } {
  const out: { name?: string; path?: string; vendor?: string } = {};
  for (const [i, chunk] of vstChunks(d) ?? []) {
    if (i === 54) out.name = utf8.decode(chunk);
    else if (i === 55) out.path = utf8.decode(chunk);
    else if (i === 56) out.vendor = utf8.decode(chunk);
  }
  return out;
}

/** True when a plugin's input and output pin records are there and every one is empty (FL 20 saved Polyverse Wider's
 *  so; FL 24 then passes no sound through it). */
export function pinsUnconnected(d: Uint8Array): boolean {
  const pins = (vstChunks(d) ?? []).filter(([i]) => i === 31 || i === 32).map(([, b]) => b);
  return pins.length === 2 && pins.every((b) => b.length > 0 && b.length % 12 === 0 && b.every((x) => x === 0));
}

// ---------------------------------------------------------------- patterns

export function decodeNotes(d: Uint8Array): Note[] {
  const out: Note[] = [];
  for (let k = 0; k + NOTE_SIZE <= d.length; k += NOTE_SIZE) {
    out.push({
      pos: u32(d, k), flags: u16(d, k + 4), channel: u16(d, k + 6), length: u32(d, k + 8), key: u16(d, k + 12),
      group: u16(d, k + 14), fine: d[k + 16], release: d[k + 18], midiCh: d[k + 19], pan: d[k + 20], vel: d[k + 21],
      modX: d[k + 22], modY: d[k + 23], muted: (d[k + 19] & NOTE_MUTED) !== 0,
    });
  }
  return out;
}

function readPatterns(ev: FlpEvent[]): Map<number, Pattern> {
  const pats = new Map<number, Pattern>();
  let cur: Pattern | null = null;
  for (const { id, data: d } of ev) {
    if (id === E_PAT_NEW) {
      const k = ival(d) ?? 0;
      cur = pats.get(k) ?? { id: k, name: null, color: null, notes: [] };
      pats.set(k, cur);
    } else if (!cur) continue;
    else if (id === E_PAT_NOTES) cur.notes.push(...decodeNotes(d));
    else if (id === E_PAT_NAME) cur.name = txt(d);
    else if (id === E_PAT_COLOR) cur.color = rgb(d);
  }
  return pats;
}

// ---------------------------------------------------------------- the playlist

/** Whether d reads as whole items of this size: every item carries the same pattern base and a track 0-499 (read at the
 *  wrong size, the fields drift into each other's bytes within an item or two). */
function itemsFit(d: Uint8Array, size: number): boolean {
  if (!d.length || d.length % size) return false;
  const base = u16(d, 4);
  for (let k = 0; k < d.length; k += size) if (u16(d, k + 4) !== base || u16(d, k + 12) > 499) return false;
  return true;
}

/** Bytes per playlist item: 32 up to FL 20, 60 from FL 21, 88 in FL 2026, checked against the items themselves. null
 *  when no size reads them (an FL newer than this reader): better no clips than clips read across each other's bytes. */
export function itemSize(version: string, d: Uint8Array): number | null {
  const head = version.split(".")[0];
  const major = /^\d+$/.test(head) ? Number(head) : 0;
  const first = major && major <= 20 ? 32 : major >= 26 ? 88 : 60;
  if (!d.length) return first;
  return [first, ...ITEM_SIZES].find((s) => itemsFit(d, s)) ?? null;
}

export function playlistItems(d: Uint8Array, size: number | null): Item[] {
  if (size === null) return [];
  const out: Item[] = [];
  for (let k = 0; k + size <= d.length; k += size) {
    const pos = u32(d, k), base = u16(d, k + 4), idx = u16(d, k + 6), length = u32(d, k + 8);
    const it: Item = { pos, length, track: 499 - u16(d, k + 12), clipMuted: (u16(d, k + 18) & ITEM_MUTED) !== 0 };
    if (idx > base) {
      const so = i32(d, k + 24), eo = i32(d, k + 28); // -1.0 (stored as a float) means the default
      it.pattern = idx - base;
      it.start = so >= 0 && so < 2 ** 28 ? so : 0;
      it.end = eo >= 0 && eo < 2 ** 28 ? eo : it.start + length;
    } else {
      it.channel = idx;
      // trimmed on the left: an automation clip starts this many beats into its points (a float; -1: from the start)
      const so = f32(d, k + 24);
      if (so > 0 && so < 2 ** 20) it.offset = so;
    }
    out.push(it);
  }
  return out;
}

const ARR_EVENTS = new Set([E_ARR_NEW, E_ARR_NAME, E_PLAYLIST, E_TRACK_DATA]);

function readArrangements(ev: FlpEvent[], version: string): Arrangement[] {
  const arrs: Arrangement[] = [];
  let cur: Arrangement | null = null;
  for (const { id, data: d } of ev) {
    if (id === E_TRACK_NAME) {
      const t = cur?.tracks[cur.tracks.length - 1];
      if (t) t.name = txt(d);
      continue;
    }
    if (!ARR_EVENTS.has(id)) continue;
    if (id === E_ARR_NEW || cur === null) {
      // projects from before arrangements have one, unnamed
      cur = { id: id === E_ARR_NEW ? (ival(d) ?? 0) : 0, name: null, items: [], muted: new Set(), tracks: [], unreadable: false };
      arrs.push(cur);
    }
    if (id === E_ARR_NAME) cur.name = txt(d);
    else if (id === E_PLAYLIST) {
      const size = itemSize(version, d);
      cur.items = playlistItems(d, size);
      cur.unreadable = size === null;
    } else if (id === E_TRACK_DATA) {
      const on = !(d.length > 12 && d[12] === 0); // the track's on/off switch
      if (!on) cur.muted.add(cur.tracks.length);
      cur.tracks.push({ index: cur.tracks.length, on, name: null, color: d.length >= 8 ? rgb(d, 4) : null });
    }
  }
  return arrs;
}

/** A clip is silent when its track is switched off or it's muted itself. */
export const itemMuted = (a: Arrangement, it: Item) => it.clipMuted || a.muted.has(it.track);

/** [pattern, note, song tick]: a channel's notes as heard in the song, from every placement of every pattern on an
 *  unmuted track, cut to the part of the pattern the placement shows. Muted notes play nothing and are left out. */
export function songNotes(pr: Project, channel: number): [number, Note, number][] {
  const out: [number, Note, number][] = [];
  const a = pr.song;
  if (!a) return out;
  for (const it of a.items) {
    if (it.pattern === undefined || itemMuted(a, it)) continue;
    const p = pr.patterns.get(it.pattern);
    if (!p) continue;
    for (const n of p.notes)
      if (n.channel === channel && it.start! <= n.pos && n.pos < it.end! && !n.muted) out.push([it.pattern, n, it.pos + n.pos - it.start!]);
  }
  return out;
}

/** A channel's audio clips in the song, on unmuted tracks and not muted themselves. */
export function songClips(pr: Project, channel: number): Item[] {
  const a = pr.song;
  return a ? a.items.filter((it) => it.channel === channel && !itemMuted(a, it)) : [];
}

// ---------------------------------------------------------------- the mixer

export interface MixerRecord {
  offset: number;
  pid: number;
  insert: number | null;
  slot: number;
  value: number;
}

/** Event 225's 12-byte records. A record names its track and slot as (track << 6) | slot, and FL 26.1.6 moved where the
 *  mixer's tracks start: 128 in every FL 20 and 24 project, 448 in FL 2026's. So the insert is the track less the
 *  lowest track a mixer-track record (type byte MP_TRACK) names, which is the Master's. FL 2026 keeps a send's level in
 *  a record of its own (type MP_SEND: param byte = destination, track = source), read here as MP_ROUTE + destination on
 *  the source insert, as FL 20 and 24 save it. Other records get insert null; records with no type byte at all (the
 *  tests' own) read the low 7 bits. */
export function mixerRecords(d: Uint8Array): MixerRecord[] {
  const n = d.length - 11;
  const base = mixerBase(d);
  const out: MixerRecord[] = [];
  for (let k = 0; k < n; k += 12) {
    let pid = d[k + 4];
    const cd = u16(d, k + 6);
    let insert: number | null;
    if (base === null) insert = (cd >> 6) & 0x7f;
    else if (d[k + 5] === MP_TRACK) insert = (cd >> 6) - base;
    else if (d[k + 5] === MP_SEND) {
      insert = (cd >> 6) - base;
      pid = MP_ROUTE + pid;
    } else insert = null;
    out.push({ offset: k, pid, insert, slot: cd & 0x3f, value: i32(d, k + 8) });
  }
  return out;
}

/** Where the mixer's tracks start in event 225's records and 227's links (128 up to FL 24, 448 in FL 2026): the lowest
 *  track a mixer-track record names, the Master's. null when no record says. */
export function mixerBase(d: Uint8Array): number | null {
  let base: number | null = null;
  for (let k = 0; k + 12 <= d.length; k += 12) if (d[k + 5] === MP_TRACK) base = Math.min(base ?? Infinity, u16(d, k + 6) >> 6);
  return base;
}

/** An automation channel's points (event 234): each stores how far it is from the one before, in beats. */
export function autoPoints(d: Uint8Array): AutoPoint[] {
  if (d.length < AUTO_HEAD) return [];
  const n = u32(d, AUTO_HEAD - 4), out: AutoPoint[] = [];
  let beat = 0;
  for (let k = 0; k < n && AUTO_HEAD + (k + 1) * AUTO_POINT <= d.length; k++) {
    const o = AUTO_HEAD + k * AUTO_POINT;
    beat += f64(d, o);
    const value = f64(d, o + 8), tension = f32(d, o + 16);
    if (!Number.isFinite(beat) || !Number.isFinite(value)) break;
    out.push({ beat, value: Math.max(0, Math.min(1, value)), tension: Number.isFinite(tension) ? Math.max(-1, Math.min(1, tension)) : 0 });
  }
  return out;
}

/** Every automation link (event 227, 20 bytes): bytes 2-3 the automation channel (a controller that isn't a channel
 *  sets the top bit: left out), 8-11 a mixer-param record's id bytes (pid, type, (track << 6) | slot). */
function readLinks(ev: FlpEvent[], inserts: number): AutoLink[] {
  const pe = ev.find((e) => e.id === E_MIXER_PARAMS);
  const base = pe ? mixerBase(pe.data) : null;
  const out: AutoLink[] = [];
  for (const { id, data: d } of ev) {
    if (id !== E_AUTO_LINK || d.length < 12) continue;
    const channel = u16(d, 2);
    if (channel & 0x8000) continue;
    const cd = u16(d, 10), track = cd >> 6;
    const k = base === null ? track & 0x7f : track - base;
    out.push({ channel, pid: d[8], type: d[9], insert: k >= 0 && k < inserts ? k : null, slot: cd & 0x3f });
  }
  return out;
}

interface PendingSlot {
  internal?: string;
  display?: string;
  name?: string;
  vendor?: string;
  path?: string;
  pinsUnconnected?: boolean;
}

function readMixer(ev: FlpEvent[], firstInsert: number): Insert[] {
  let start = firstInsert;
  while (start > 0 && [E_INS_COLOR, 42, 95, E_INS_NAME].includes(ev[start - 1].id)) start--;
  const blank = (index: number): Insert => ({
    index, name: null, color: null, flags: null, slots: [], routes: [], routeLevels: new Map(), volume: UNITY, pan: 0,
    fxOn: false, enabled: false, label: "",
  });
  const inserts: Insert[] = [];
  const slotsOf = new Map<Insert, (PendingSlot & { slot: number })[]>();
  let cur = blank(0);
  let pend: PendingSlot | null = null;
  for (let i = start; i < ev.length; i++) {
    const { id, data: d } = ev[i];
    if (id === E_INS_FLAGS) cur.flags = d.length >= 8 ? u32(d, 4) : null;
    else if (id === E_PLUG_INTERNAL) pend = { internal: txt(d) };
    else if (id === E_PLUG_NAME) (pend ??= {}).display = txt(d);
    else if (id === E_PLUG_DATA && pend?.internal === "Fruity Wrapper") {
      Object.assign(pend, parseWrapper(d));
      pend.pinsUnconnected = pinsUnconnected(d);
    } else if (id === E_SLOT_INDEX) {
      if (pend && Object.keys(pend).length) {
        const list = slotsOf.get(cur) ?? [];
        list.push({ ...pend, slot: ival(d) ?? 0 });
        slotsOf.set(cur, list);
      }
      pend = null;
    } else if (id === E_INS_ROUTING) cur.routes = [...d.keys()].filter((j) => d[j]);
    else if (id === E_INS_NAME) cur.name = txt(d);
    else if (id === E_INS_COLOR) cur.color = rgb(d);
    else if (id === E_INS_OUTPUT) {
      inserts.push(cur);
      if (inserts.length >= 127) break;
      cur = blank(inserts.length);
    }
  }
  const pe = ev.find((e) => e.id === E_MIXER_PARAMS);
  const by = new Map<number, MixerRecord[]>();
  for (const r of pe ? mixerRecords(pe.data) : []) {
    if (r.insert === null) continue;
    const list = by.get(r.insert) ?? [];
    list.push(r);
    by.set(r.insert, list);
  }
  for (const ins of inserts) {
    const pr = by.get(ins.index) ?? [];
    const on = new Map<number, number>(), mix = new Map<number, number>();
    for (const r of pr) {
      if (r.pid === MP_SLOT_ON) on.set(r.slot, r.value);
      else if (r.pid === MP_SLOT_MIX) mix.set(r.slot, r.value);
      else if (r.pid >= MP_ROUTE && r.pid < MP_VOL) ins.routeLevels.set(r.pid - MP_ROUTE, r.value);
    }
    ins.slots = (slotsOf.get(ins) ?? []).map((s) => ({
      slot: s.slot, internal: s.internal ?? null, display: s.display ?? null, name: s.name ?? null,
      vendor: s.vendor ?? null, path: s.path ?? null, pinsUnconnected: s.pinsUnconnected ?? false,
      enabled: (on.get(s.slot) ?? 1) !== 0, mix: mix.get(s.slot) ?? UNITY, label: s.name || s.display || s.internal || "?",
    }));
    ins.volume = pr.find((r) => r.pid === MP_VOL)?.value ?? UNITY;
    ins.pan = pr.find((r) => r.pid === MP_PAN)?.value ?? 0;
    const fl = ins.flags ?? 0;
    ins.fxOn = (fl & INS_FX_ON) !== 0;
    ins.enabled = (fl & INS_ENABLED) !== 0;
    ins.label = ins.name || (ins.index === 0 ? "Master" : `Insert ${ins.index}`);
  }
  return inserts;
}

/** The effects that are heard: none when the insert's effects switch is off, else the slots switched on. */
export function activeSlots(pr: Project, k: number): Slot[] {
  const ins = pr.ins.get(k);
  return ins && ins.fxOn ? ins.slots.filter((s) => s.enabled) : [];
}

/** Where an insert sends audio (a route at level 0 is a sidechain-only send). */
export function audibleRoutes(pr: Project, k: number): number[] {
  const ins = pr.ins.get(k)!;
  return ins.routes.filter((dst) => (ins.routeLevels.get(dst) ?? UNITY) !== 0 && pr.ins.has(dst));
}

/** Every audible path from insert k to the Master (0), as lists of insert indices. A muted insert passes nothing. */
export function paths(pr: Project, k: number): number[][] {
  const out: number[][] = [];
  const walk = (node: number, path: number[]) => {
    if (node === 0) {
      out.push([...path, 0]);
      return;
    }
    if (path.includes(node) || !pr.ins.has(node)) return;
    if (!pr.ins.get(node)!.enabled) return;
    for (const dst of audibleRoutes(pr, node)) walk(dst, [...path, node]);
  };
  walk(k, []);
  return out;
}

export function barTicks(pr: Project): number {
  const [num, beat] = pr.timesig;
  return Math.round((pr.ppq * 4 * num) / (beat || 4));
}

export const seconds = (pr: Project, ticks: number) => ((ticks / pr.ppq) * 60) / pr.tempo;

export { view };
