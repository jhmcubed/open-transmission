// An encoder for FL Studio projects, so the tests build their projects in code and CI never touches Jace's music: just
// the events the reader reads, laid out the way FL 20, 24 and 2026 save them (a port of ghillie's tests/fake.py, plus
// names and colours). Nothing here makes a project FL itself would open.
import {
  E_ARR_CURRENT, E_ARR_NAME, E_ARR_NEW, E_CH_COLOR, E_CH_ENABLED, E_CH_INSERT, E_CH_INSERT_W, E_CH_NEW, E_CH_TYPE,
  E_INS_COLOR, E_INS_FLAGS, E_INS_NAME, E_INS_OUTPUT, E_INS_ROUTING, E_LAYER_CHILD, E_LOOP_ACTIVE, E_LOOP_RANGE,
  E_MIXER_PARAMS, E_PAT_COLOR, E_PAT_NAME, E_PAT_NEW, E_PAT_NOTES, E_PLAYLIST, E_PLUG_DATA, E_PLUG_INTERNAL,
  E_PLUG_NAME, E_SAMPLE_PATH, E_SLOT_INDEX, E_TEMPO, E_THREE_BYTES, E_TIMESIG_BEAT, E_TIMESIG_NUM, E_TRACK_DATA,
  E_TRACK_NAME, E_VERSION, type FlpEvent, build, utxt,
} from "./events.ts";
import { ITEM_MUTED, MP_TRACK, NOTE_MUTED, type Rgb } from "./project.ts";

export const BASE = 20480; // a pattern clip's index is BASE + the pattern's number

class Bytes {
  private b: number[] = [];
  u8(v: number) { this.b.push(v & 0xff); return this; }
  u16(v: number) { return this.u8(v).u8(v >> 8); }
  u32(v: number) { return this.u16(v & 0xffff).u16((v >>> 16) & 0xffff); }
  i32(v: number) { return this.u32(v >>> 0); }
  u64(v: number) { return this.u32(v % 2 ** 32).u32(Math.floor(v / 2 ** 32)); }
  raw(d: ArrayLike<number>) { for (let i = 0; i < d.length; i++) this.b.push(d[i]); return this; }
  zeros(n: number) { for (let i = 0; i < n; i++) this.b.push(0); return this; }
  done() { return Uint8Array.from(this.b); }
}

const ev = (id: number, data: Uint8Array): FlpEvent => ({ id, data });
const enc = new TextEncoder();

export interface NoteSpec {
  pos: number;
  channel: number;
  key?: number;
  vel?: number;
  length?: number;
  muted?: boolean;
}

/** A note's 24 bytes, as FL saves one. */
export function note({ pos, channel, key = 60, vel = 100, length = 48, muted = false }: NoteSpec): Uint8Array {
  return new Bytes().u32(pos).u16(16384).u16(channel).u32(length).u16(key).u16(0).u8(120).u8(0).u8(64)
    .u8(muted ? NOTE_MUTED : 0).u8(64).u8(vel).u8(128).u8(128).done();
}

export interface ItemSpec {
  pos: number;
  length: number;
  track?: number;
  pattern?: number; // a pattern clip, or
  channel?: number; // an audio or automation clip
  start?: number;
  end?: number;
  size?: 32 | 60 | 88 | number; // 32 up to FL 20, 60 from FL 21, 88 in FL 2026
  uid?: number;
  muted?: boolean;
}

/** A playlist item. */
export function item({ pos, length, track = 0, pattern, channel, start, end, size = 60, uid = 0, muted = false }: ItemSpec): Uint8Array {
  const idx = pattern !== undefined ? BASE + pattern : (channel ?? 0);
  const b = new Bytes().u32(pos).u16(BASE).u16(idx).u32(length).u16(499 - track)
    .raw([0x00, 0x00, 0x78, 0x00]).u16(0x40 | (muted ? ITEM_MUTED : 0)).raw([0x40, 0x64, 0x80, 0x80]);
  if (start !== undefined) b.i32(start).i32(end ?? start + length);
  else b.i32(-1082130432).i32(-1082130432); // -1.0 as a float: the default
  if (size > 32) b.u32(uid).zeros(size - 36);
  return b.done();
}

/** A playlist track: its number, colour, icon, on/off switch and more. */
export function track(on = true, color: Rgb | null = null): Uint8Array {
  const b = new Bytes().u32(0);
  if (color) b.raw(color).u8(0);
  else b.u32(0);
  return b.u32(0).u8(on ? 1 : 0).zeros(3).done();
}

/** A VST's "Fruity Wrapper" record (event 213), its pins connected (or empty, as FL 20 saved Polyverse Wider's). */
export function vst(name: string, path?: string, pins = true, vendor = "vendor"): Uint8Array {
  const pin = pins ? new Bytes().i32(0).u32(1).u32(0).done() : new Uint8Array(12);
  const chunks: [number, Uint8Array][] = [
    [31, pin], [32, pin], [53, Uint8Array.of(1, 0, 0, 0)], [54, enc.encode(name)],
    [55, enc.encode(path ?? `C:\\VST\\${name}.vst3`)], [56, enc.encode(vendor)],
  ];
  const b = new Bytes().u32(8);
  for (const [i, d] of chunks) b.u32(i).u64(d.length).raw(d);
  return b.done();
}

/** A mixer-param record (event 225's 12 bytes). typ: MP_TRACK and base as FL saves them (the track numbered from base:
 *  128 in FL 20 and 24, 448 in FL 2026), or 0 with no base for the low-7-bit form. */
export function param(pid: number, insert: number, slot: number, value: number, base = 128, typ = MP_TRACK): Uint8Array {
  return new Bytes().u32(0).u8(pid).u8(typ).u16(((base + insert) << 6) | slot).i32(value).done();
}

export interface ChannelSpec {
  name: string;
  type?: number; // 0 sampler, 2 plugin, 3 layer, 4 audio clip, 5 automation
  insert?: number;
  sample?: string;
  plugin?: string;
  vst?: string;
  vendor?: string;
  enabled?: boolean; // the channel's on/off event (FL saves one for every channel; none when left out)
  color?: Rgb;
  children?: number[]; // a layer's channels
}

export interface SlotSpec {
  name: string;
  slot?: number;
  pins?: boolean;
  vendor?: string;
  path?: string;
}

export interface InsertSpec {
  name?: string;
  routes?: number[];
  flags?: number; // 76 = on, effects on; 68 = muted
  slots?: SlotSpec[];
  color?: Rgb;
}

export interface TrackSpec {
  name?: string;
  color?: Rgb;
  on?: boolean;
}

export interface ArrangementSpec {
  id: number;
  name?: string;
  items: Uint8Array[];
  muted?: number[]; // tracks switched off
  tracks?: TrackSpec[]; // names and colours (8 tracks in all, the rest plain)
}

export interface PatternSpec {
  notes: Uint8Array[];
  name?: string;
  color?: Rgb;
}

export interface ProjectSpec {
  channels: ChannelSpec[];
  patterns: Record<number, PatternSpec | Uint8Array[]>;
  arrangements: ArrangementSpec[];
  inserts?: InsertSpec[];
  current?: number;
  version?: string;
  tempo?: number;
  ppq?: number;
  timesig?: [number, number];
  selection?: [number, number] | null;
  params?: Uint8Array[];
  three?: boolean; // FL 25.2.3+'s three-byte event 172 near the top (default: when the version is 25.2.3 or later)
}

/** A channel's insert: event 22 (int8), or event 104 (int16) as FL 26.1.6 saves it. */
function channelInsert(version: string, k: number): FlpEvent {
  if (Number(version.split(".")[0]) >= 26) return ev(E_CH_INSERT_W, new Bytes().u16(k & 0xffff).done());
  return ev(E_CH_INSERT, Uint8Array.of(k & 0xff));
}

const newer = (v: string, than: number[]) => {
  const a = v.split(".").map(Number);
  for (let i = 0; i < than.length; i++) if ((a[i] ?? 0) !== than[i]) return (a[i] ?? 0) > than[i];
  return true;
};

export function project(spec: ProjectSpec): Uint8Array {
  const version = spec.version ?? "24.2.1.4526";
  const out: FlpEvent[] = [ev(E_VERSION, enc.encode(version + "\0"))];
  if (spec.three ?? newer(version, [25, 2, 3])) out.push(ev(E_THREE_BYTES, Uint8Array.of(1, 1, 0)));
  out.push(
    ev(E_TEMPO, new Bytes().u32(Math.round((spec.tempo ?? 140) * 1000)).done()),
    ev(E_LOOP_ACTIVE, Uint8Array.of(1)),
    ev(E_TIMESIG_NUM, Uint8Array.of(spec.timesig?.[0] ?? 4)),
    ev(E_TIMESIG_BEAT, Uint8Array.of(spec.timesig?.[1] ?? 4)),
  );
  if (spec.selection !== null) {
    const [a, b] = spec.selection ?? [384, 768];
    out.push(ev(E_LOOP_RANGE, new Bytes().i32(a).i32(b).done()));
  }
  for (const [id, p] of Object.entries(spec.patterns)) {
    const ps = p instanceof Array ? { notes: p } : p;
    const notes = new Bytes();
    ps.notes.forEach((n) => notes.raw(n));
    out.push(ev(E_PAT_NEW, new Bytes().u16(Number(id)).done()), ev(E_PAT_NOTES, notes.done()));
  }
  for (const [id, p] of Object.entries(spec.patterns)) {
    const ps = p instanceof Array ? { notes: p } : p;
    out.push(ev(E_PAT_NEW, new Bytes().u16(Number(id)).done()), ev(E_PAT_NAME, utxt(ps.name ?? `pattern ${id}`)));
    if (ps.color) out.push(ev(E_PAT_COLOR, new Bytes().raw(ps.color).u8(0).done()));
  }
  spec.channels.forEach((c, i) => {
    out.push(
      ev(E_CH_NEW, new Bytes().u16(i).done()), ev(E_CH_TYPE, Uint8Array.of(c.type ?? 0)),
      ev(E_PLUG_INTERNAL, utxt(c.vst ? "Fruity Wrapper" : (c.plugin ?? ""))), ev(E_PLUG_NAME, utxt(c.name)),
      channelInsert(version, c.insert ?? 0),
    );
    if (c.enabled !== undefined) out.push(ev(E_CH_ENABLED, Uint8Array.of(c.enabled ? 1 : 0)));
    if (c.color) out.push(ev(E_CH_COLOR, new Bytes().raw(c.color).u8(0).done()));
    if (c.sample) out.push(ev(E_SAMPLE_PATH, utxt(c.sample)));
    if (c.vst) out.push(ev(E_PLUG_DATA, vst(c.vst, undefined, true, c.vendor)));
    for (const k of c.children ?? []) out.push(ev(E_LAYER_CHILD, Uint8Array.of(k))); // a byte event (0-63)
  });
  for (const a of spec.arrangements) {
    out.push(ev(E_ARR_NEW, new Bytes().u16(a.id).done()), ev(E_ARR_NAME, utxt(a.name ?? "")));
    const items = new Bytes();
    a.items.forEach((x) => items.raw(x));
    out.push(ev(E_PLAYLIST, items.done()));
    for (let t = 0; t < 8; t++) {
      const ts = a.tracks?.[t];
      out.push(ev(E_TRACK_DATA, track(!(a.muted ?? []).includes(t) && ts?.on !== false, ts?.color ?? null)));
      if (ts?.name) out.push(ev(E_TRACK_NAME, utxt(ts.name)));
    }
  }
  out.push(ev(E_ARR_CURRENT, new Bytes().u16(spec.current ?? 0).done()));
  const inserts = spec.inserts ?? [{ name: "master" }, { name: "pre-master", routes: [0] }, { name: "kick", routes: [1] }];
  inserts.forEach((ins) => {
    const routing = new Uint8Array(127);
    for (const d of ins.routes ?? []) routing[d] = 1;
    if (ins.color) out.push(ev(E_INS_COLOR, new Bytes().raw(ins.color).u8(0).done()));
    if (ins.name) out.push(ev(E_INS_NAME, utxt(ins.name)));
    out.push(ev(E_INS_FLAGS, new Bytes().u32(0).u32(ins.flags ?? 76).done()));
    (ins.slots ?? []).forEach((sl, n) => {
      out.push(
        ev(E_PLUG_INTERNAL, utxt("Fruity Wrapper")), ev(E_PLUG_NAME, utxt(sl.name)),
        ev(E_PLUG_DATA, vst(sl.name, sl.path, sl.pins ?? true, sl.vendor)), ev(E_SLOT_INDEX, new Bytes().u16(sl.slot ?? n).done()),
      );
    });
    out.push(ev(E_INS_ROUTING, routing), ev(E_INS_OUTPUT, new Bytes().i32(-1).done()));
  });
  const params = new Bytes();
  (spec.params ?? []).forEach((p) => params.raw(p));
  out.push(ev(E_MIXER_PARAMS, params.done()));
  const header = new Bytes().raw(enc.encode("FLhd")).u32(6).u16(0).u16(spec.channels.length).u16(spec.ppq ?? 96).done();
  return build(header, out);
}
