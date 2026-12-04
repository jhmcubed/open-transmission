// The framing of an FL Studio project (.flp): a header ("FLhd": format, channel count, PPQ) and a flat list of events
// ("FLdt"). Each event is an id byte and a value: ids 0-63 carry 1 byte, 64-127 two, 128-191 four, and 192-255 a blob
// whose length comes first as a varint. Ported from ghillie's tools/drum-kit/flp.py, which reads all of Jace's projects
// (FL 20, 24 and 2026). The event numbers come from PyFLP's reverse-engineering (github.com/demberto/PyFLP, GPL-3.0):
// facts about the format, no code. No React, no DOM: this runs in Node and in a worker.

// project
export const E_VERSION = 199; // ASCII "24.2.1.4526"
export const E_TEMPO = 156; // BPM * 1000 (FL 20+)
export const E_TEMPO_COARSE = 66;
export const E_TEMPO_FINE = 93;
export const E_LOOP_ACTIVE = 9; // 1 = song mode, 0 = pattern mode (when saved)
export const E_LOOP_RANGE = 217; // the playlist's time selection: start and end ticks
export const E_TIMESIG_NUM = 17;
export const E_TIMESIG_BEAT = 18;
// channels
export const E_CH_NEW = 64;
export const E_CH_ENABLED = 0;
export const E_CH_TYPE = 21;
export const E_CH_INSERT = 22; // int8: the mixer insert the channel plays into
export const E_CH_INSERT_W = 104; // int16: the same, as FL 26.1.6 saves it (with no event 22)
export const E_CH_COLOR = 128; // a channel's colour: R, G, B, 0
export const E_CH_NAME = 192; // a channel's name (older)
export const E_PLUG_INTERNAL = 201; // "Fruity Wrapper", "Fruit Kick", ...
export const E_PLUG_NAME = 203; // the name shown
export const E_PLUG_DATA = 213;
export const E_SAMPLE_PATH = 196;
export const E_CH_LEVELS = 219; // pan, volume, pitch, ...
export const E_LAYER_CHILD = 30; // a layer channel's child (one event per child)
// patterns
export const E_PAT_NEW = 65;
export const E_PAT_COLOR = 150;
export const E_PAT_NOTES = 224;
export const E_PAT_NAME = 193;
// arrangements and the playlist
export const E_ARR_NEW = 99;
export const E_ARR_CURRENT = 100; // the arrangement FL opens on (and renders in song mode)
export const E_ARR_NAME = 241;
export const E_PLAYLIST = 233;
export const E_TRACK_DATA = 238; // a playlist track: number, colour, icon, on/off, ...
export const E_TRACK_NAME = 239;
// the mixer
export const E_INS_COLOR = 149; // before its insert's flags, as are 42, 95 and the name
export const E_INS_FLAGS = 236;
export const E_INS_NAME = 204;
export const E_INS_ROUTING = 235;
export const E_INS_OUTPUT = 147; // the last event of each insert
export const E_SLOT_INDEX = 98; // the last event of each effect slot
export const E_MIXER_PARAMS = 225; // 12-byte records: (id, insert, slot, value)
// automation
export const E_AUTO_POINTS = 234; // an automation channel's points: 21 bytes, then 24 a point (offset, value, tension)
export const E_AUTO_LINK = 227; // what an automation clip moves: its channel, then a mixer-param record's id bytes

// FL 25.2.3 and later write an event 172 near the top of every project with three bytes of data ("01 01 00"), not the
// four its number says: read as four, it takes the first byte of the next event and the rest is misread until it
// happens to fall back into step. No project older than 25.2.3 has one (flp.py, 11/01/2026).
export const E_THREE_BYTES = 172;

export interface FlpEvent {
  id: number;
  data: Uint8Array; // a view into the file's bytes, never a copy
}

export interface Framed {
  header: Uint8Array; // everything before "FLdt"
  format: number;
  channels: number;
  ppq: number;
  events: FlpEvent[];
}

/** How many bytes of data an event has, or null for a length-prefixed one (192-255). */
export function size(id: number): number | null {
  if (id === E_THREE_BYTES) return 3;
  return id < 64 ? 1 : id < 128 ? 2 : id < 192 ? 4 : null;
}

const ascii = (b: Uint8Array, at: number) => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);

export function parse(b: Uint8Array): Framed {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 14 || ascii(b, 0) !== "FLhd") throw new Error("not an FL Studio project (no FLhd header)");
  const hlen = v.getUint32(4, true);
  const format = v.getInt16(8, true);
  const channels = v.getUint16(10, true);
  const ppq = v.getUint16(12, true);
  let pos = 8 + hlen;
  if (pos + 8 > b.length || ascii(b, pos) !== "FLdt") throw new Error("no FLdt chunk where expected");
  const dlen = v.getUint32(pos + 4, true);
  const header = b.subarray(0, pos);
  pos += 8;
  const end = pos + dlen;
  if (end !== b.length) throw new Error(`data chunk says ${dlen} bytes, file has ${b.length - pos}`);
  const events: FlpEvent[] = [];
  while (pos < end) {
    const id = b[pos++];
    let n = size(id);
    if (n === null) {
      n = 0;
      let shift = 0;
      for (;;) {
        if (pos >= end) throw new Error("events overran the data chunk");
        const c = b[pos++];
        n += (c & 0x7f) * 2 ** shift; // (not <<: a shift past 31 bits wraps)
        shift += 7;
        if (!(c & 0x80)) break;
      }
    }
    if (pos + n > end) throw new Error("events overran the data chunk");
    events.push({ id, data: b.subarray(pos, pos + n) });
    pos += n;
  }
  return { header, format, channels, ppq, events };
}

/** One event's bytes: the id, the varint length for a blob, the data. */
export function encEvent(id: number, data: Uint8Array): Uint8Array {
  const want = size(id);
  if (want !== null) {
    if (data.length !== want) throw new Error(`event ${id} needs ${want} bytes, got ${data.length}`);
    const out = new Uint8Array(1 + want);
    out[0] = id;
    out.set(data, 1);
    return out;
  }
  const len: number[] = [];
  let n = data.length;
  do {
    const c = n & 0x7f;
    n = Math.floor(n / 128);
    len.push(c | (n ? 0x80 : 0));
  } while (n);
  const out = new Uint8Array(1 + len.length + data.length);
  out[0] = id;
  out.set(len, 1);
  out.set(data, 1 + len.length);
  return out;
}

/** A project's bytes from a header (as read) and its events. */
export function build(header: Uint8Array, events: FlpEvent[]): Uint8Array {
  const parts = events.map((e) => encEvent(e.id, e.data));
  const body = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(header.length + 8 + body);
  out.set(header, 0);
  out.set([0x46, 0x4c, 0x64, 0x74], header.length); // "FLdt"
  new DataView(out.buffer).setUint32(header.length + 4, body, true);
  let at = header.length + 8;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const utf16 = new TextDecoder("utf-16le", { fatal: true });
const trimNul = (s: string) => s.replace(/\0+$/, "");

/** FL 11.5+ stores text as UTF-16-LE with a trailing NUL; older text is single bytes. */
export function txt(d: Uint8Array): string {
  if (d.length >= 2 && d.length % 2 === 0) {
    try {
      return trimNul(utf16.decode(d));
    } catch {
      // not UTF-16 after all
    }
  }
  return trimNul(latin1Text(d));
}

/** Single-byte text, each byte its own code point (Python's latin1; TextDecoder's "latin1" is windows-1252). */
export function latin1Text(d: Uint8Array): string {
  let s = "";
  for (let i = 0; i < d.length; i += 8192) s += String.fromCharCode(...d.subarray(i, i + 8192));
  return s;
}

export function utxt(s: string): Uint8Array {
  const t = s + "\0";
  const out = new Uint8Array(t.length * 2);
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    out[2 * i] = c & 0xff;
    out[2 * i + 1] = c >> 8;
  }
  return out;
}

/** A 1-, 2- or 4-byte event's value: unsigned for 1 and 2 bytes, signed for 4 (as flp.py reads them). */
export function ival(d: Uint8Array): number | null {
  if (d.length === 1) return d[0];
  if (d.length === 2) return d[0] | (d[1] << 8);
  if (d.length === 4) return d[0] | (d[1] << 8) | (d[2] << 16) | (d[3] << 24);
  return null;
}

export function view(d: Uint8Array): DataView {
  return new DataView(d.buffer, d.byteOffset, d.byteLength);
}
