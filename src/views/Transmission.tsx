import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { createTimeline } from "@jhmcubed/timeline/store";
import { Timeline } from "@jhmcubed/timeline/Timeline";
import { useTimelineKeys, type KeyMap } from "@jhmcubed/timeline/keys";
import type { Lane } from "@jhmcubed/timeline/lanes";
import { barsBeats, clockOf, counter, grid, mixerParents, notesOf, readout, rgb } from "../transmission/model";
import { readPeaks, type Peaks, type Transmission as Tx } from "../transmission/load";
import { Engine, type EngineState, type Heard, type Player } from "../audio/engine";
import { FADER_TOP, isRelease, NO_MIX, PAN_FULL, setDesk as deskWith, sounding, toggle as toggleMix, trims, withStems, type Desk, type Mix } from "../audio/mix";
import { drive, type Driver } from "../audio/drive";
import { fallen, loadMeters, type Meters } from "../audio/meters";
import type { Place } from "../url";
import { clipAt, NAMED, pianoRollLane, placedClips, trackLanes, type PeaksSource } from "./lanes";
import { Mixer } from "./Mixer";
import { Insert } from "./Insert";
import { Overview } from "./Overview";
import { Scopes } from "./Scopes";
import { Rack } from "./Rack";
import { useFlMouse, useTipInside } from "./playlist";
import { RowHeight, ROW_DEFAULT, ROW_MAX, ROW_MIN } from "./RowHeight";
import { asTarget, autoLanes, laneValue, targetText, valueText } from "./automation";

const VOLUME = "open-transmission.volume"; // the listener's volume, kept between visits (dB against the release)
const DESK = "open-transmission.mixer"; // the mixer's height, as dragged, kept between visits (px)
const DESK_MIN = 150;
const PANES = "open-transmission.panes"; // the windows hidden (F5, F6, F7, F9), kept between visits
const ROWS = "open-transmission.rows"; // the playlist's track height (FL's handle), kept between visits (px)
type Pane = "playlist" | "rack" | "roll" | "mixer" | "scopes";
const CLIP_HEAD = 14; // px: a clip's name strip, where a click opens its insert (lanes.ts draws it 12 px under a 1 px edge)
const STEMS_ARE = "each insert as it leaves its own fader, without the buses, the pre-master and the master chain; a limiter here keeps their sum from clipping";

/** The mixer's height kept from the last visit (px), or null: the stylesheet's, by the window's height. */
function keptDesk(): number | null {
  try {
    const v = Number(localStorage.getItem(DESK));
    return v >= DESK_MIN && v <= 4000 ? v : null;
  } catch {
    return null;
  }
}

/** The playlist's track height kept from the last visit (px), or the default. */
function keptRows(): number {
  try {
    const v = Number(localStorage.getItem(ROWS));
    return v >= ROW_MIN && v <= ROW_MAX ? Math.round(v) : ROW_DEFAULT;
  } catch {
    return ROW_DEFAULT;
  }
}

/** The windows hidden at the last visit (a first visit on a phone: the scopes, to spare its battery, and the channel
 *  rack, to keep the page short). */
function keptPanes(): Set<Pane> {
  try {
    const kept = localStorage.getItem(PANES);
    if (kept == null) return new Set(typeof matchMedia === "function" && matchMedia("(max-width: 760px)").matches ? ["scopes", "rack"] : []);
    const v = JSON.parse(kept);
    return new Set((Array.isArray(v) ? v : []).filter((p): p is Pane => ["playlist", "rack", "roll", "mixer", "scopes"].includes(p)));
  } catch {
    return new Set();
  }
}

/** The volume kept from the last visit, in dB against the release as released (0, the top, unless one was kept). */
function keptVolume(): number {
  try {
    const v = localStorage.getItem(VOLUME);
    const db = v == null ? NaN : Number(v);
    return db >= -40 && db <= 0 ? db : 0;
  } catch {
    return 0; // (storage refused)
  }
}

const volumeText = (db: number) => (db === 0 ? "as released" : `${db.toFixed(1).replace("-", "−")} dB`);

const KEYS: [string, string][] = [
  ["space", "play, pause"],
  ["← →", "a beat (shift: a bar)"],
  ["+ − PgUp PgDn", "zoom; 0 shows it all"],
  ["Home End", "the start, the end"],
  ["wheel", "scroll the tracks (ctrl: zoom; shift: move along)"],
  ["middle-drag", "move the playlist both ways"],
  ["the bar on top", "drag it to move along, its ends to zoom"],
  ["click, drag", "move the playhead; shift-drag selects"],
  ["a clip's name", "click: open the insert it plays through (its clips stay lit, the rest go faint); again: close it"],
  ["double-click a clip", "loop its bars (again: stop looping)"],
  ["the mixer", "click a strip to open it (again, or ×: close it); the round switch mutes (ctrl- or right-click: solo); drag its title to resize"],
  ["a fader, a knob", "drag up and down (ctrl: fine); double-click: back where it was saved"],
  ["F5 F6 F7 F9", "show or hide the playlist, the channel rack, the piano roll, the mixer"],
  ["the track height", "the handle at the playlist's top right: drag it up and down (double-click: back to the default)"],
  ["the channel rack", "the bar playing, channel by channel; click a channel: its insert"],
  ["l", "loop the selection, in whole bars (again: stop looping)"],
  ["s m", "solo, mute the insert opened (the stems play while anything is)"],
  ["Esc", "back to the release (faders too); again: close the insert"],
  ["?", "these keys"],
];

/** What's soloed, muted and moved, said plainly: "soloed kick, snare; muted vox; moved bass". */
function mixText(m: Mix, desk: Desk, names: Map<number, string>): string {
  const list = (l: number[]) => {
    const n = l.map((i) => names.get(i) ?? `insert ${i}`);
    return n.length > 4 ? `${n.slice(0, 4).join(", ")} and ${n.length - 4} more` : n.join(", ");
  };
  const moved = [...desk.keys()].sort((a, b) => a - b);
  return [m.solo.length ? `soloed ${list(m.solo)}` : "", m.mute.length ? `muted ${list(m.mute)}` : "", moved.length ? `moved ${list(moved)}` : ""].filter(Boolean).join("; ");
}

/** A transmission: the arrangement across the page, the mixer and the insert opened under it, and the release (or the
 *  stems, once anything's soloed or muted) playing on one audio clock. The playhead, the pointer, the meters and the
 *  stems arriving draw from the stores; nothing here re-renders while they move. `player` is for the tests: the page
 *  makes its own engine. */
export function TransmissionView({ tx, initial, onPlace, player }: { tx: Tx; initial: Place; onPlace?(p: Place): void; player?: Player }) {
  const { song, manifest } = tx;
  const clock = useMemo(() => clockOf(song), [song]);
  const tick = clock.unitMs / 1000;
  const tl = useMemo(
    () => createTimeline(clock.length, { unitMs: clock.unitMs, t: initial.t, from: initial.view?.[0], to: initial.view?.[1] }),
    // (made once for the song: the address is read when it opens)
    [clock],
  );
  useEffect(() => () => tl.dispose(), [tl]);
  const [open, setOpen] = useState<number | null>(song.inserts.some((i) => i.index === initial.insert) ? initial.insert : null);
  const [help, setHelp] = useState(false);

  // the sound
  const engine = useMemo<Player>(() => player ?? new Engine(tx), [player, tx]);
  useEffect(() => () => engine.dispose(), [engine]);
  const driver = useRef<Driver | null>(null);
  useEffect(() => {
    const d = drive(tl, engine, tick);
    driver.current = d;
    (window as unknown as { transmission?: unknown }).transmission = { engine, tl };
    return () => d.dispose();
  }, [tl, engine, tick]);
  const snap = useSyncExternalStore(
    useCallback((fn: () => void) => engine.on(fn), [engine]),
    () => `${engine.state} ${engine.heard} ${engine.switching ? "switching" : ""}`,
  );
  const [state, heard, switching] = snap.split(" ") as [EngineState, Heard, string];

  // solo and mute: what's asked for (and in the address), the stems that sound under it (null: the release), and the
  // inserts left silent
  const parents = useMemo(() => mixerParents(song), [song]);
  const stems = useMemo(() => manifest.stems.map((s) => s.insert), [manifest]);
  const mixable = useMemo(() => withStems(stems, parents), [stems, parents]);
  const names = useMemo(() => new Map(song.inserts.map((i) => [i.index, i.name])), [song]);
  const [mix, setMix] = useState<Mix>(() => {
    const m = initial.mix ?? NO_MIX;
    return { solo: m.solo.filter((i) => mixable.has(i)), mute: m.mute.filter((i) => mixable.has(i)) };
  });
  // the faders and knobs moved: each stem's gain and pan against how it was rendered (the stems play once one's moved)
  const saved = useMemo(() => song.inserts.map((i) => ({ index: i.index, volume: i.volume, pan: i.pan })), [song]);
  const [desk, setDesk] = useState<Desk>(() => {
    let d: Desk = new Map();
    for (const [i, v] of initial.desk ?? []) {
      const o = saved.find((s) => s.index === i);
      if (o && mixable.has(i)) d = deskWith(d, o, { volume: Number.isNaN(v.volume) ? o.volume : v.volume, pan: Number.isNaN(v.pan) ? o.pan : v.pan });
    }
    return d;
  });
  const onDesk = useCallback(
    (insert: number, to: { volume?: number; pan?: number } | null) => {
      const o = saved.find((s) => s.index === insert);
      if (o) setDesk((d) => deskWith(d, o, to));
    },
    [saved],
  );
  const trim = useMemo(() => trims(stems, desk, saved, parents), [stems, desk, saved, parents]);
  const trimRef = useRef(trim);
  trimRef.current = trim;
  useEffect(() => engine.setTrim(trim), [engine, trim]);
  const changed = !isRelease(mix) || desk.size > 0;
  const soundingSet = useMemo(() => sounding(stems, mix, parents) ?? (trim.size ? new Set(stems) : null), [stems, mix, parents, trim]);
  const quiet = useMemo(() => {
    if (!soundingSet) return null;
    const heardThrough = withStems([...soundingSet], parents);
    return new Set([...mixable].filter((i) => !heardThrough.has(i)));
  }, [soundingSet, mixable, parents]);
  const quietRef = useRef(quiet);
  quietRef.current = quiet;
  useEffect(() => engine.setMix(soundingSet), [engine, soundingSet]);
  const onMix = useCallback((kind: "solo" | "mute", insert: number) => setMix((m) => toggleMix(m, kind, insert)), []);
  const onTouch = useCallback(() => engine.warm(tl.get().t * tick), [engine, tl, tick]);
  const hitChannels = useMemo(() => new Set((tx.manifest.hits ?? []).flatMap((h) => h.channels)), [tx]);
  const onHit = useCallback((channel: number) => void engine.hit(channel), [engine]);

  // a stem that sounds but hasn't arrived where the playhead is: its row says so (written into the rows, no render)
  useEffect(() => {
    let last = NaN;
    const write = (force: boolean) => {
      const sec = tl.get().t * tick;
      const at = Math.floor(sec * 4);
      if (!force && at === last) return;
      last = at;
      const busy = engine.state !== "idle";
      document.querySelectorAll<HTMLElement>(".mixer li[data-stem]").forEach((el) => {
        const i = Number(el.dataset.stem);
        el.classList.toggle("arriving", busy && !!soundingSet?.has(i) && engine.stemAt(i, sec) === "arriving");
      });
    };
    write(true);
    const offEngine = engine.on(() => write(true));
    const offTl = tl.subscribe(() => write(false));
    return () => {
      offEngine();
      offTl();
    };
  }, [engine, tl, tick, soundingSet]);

  // how hard the limiter's working on the stems, written into its place a few times a second while they play
  const limitShown = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (heard !== "stems" || state !== "playing") return;
    const id = window.setInterval(() => {
      const db = engine.limiting();
      if (limitShown.current) limitShown.current.textContent = db >= 0.1 ? ` ✼ the limiter: −${db.toFixed(1)} dB` : "";
    }, 250);
    return () => {
      clearInterval(id);
      if (limitShown.current) limitShown.current.textContent = "";
    };
  }, [heard, state, engine]);
  const toggle = useCallback(() => driver.current?.toggle(), []);

  // the loop: whole bars, kept as the selection's band, and in the address
  const [loop, setLoop] = useState<[number, number] | null>(initial.loop);
  useEffect(() => {
    engine.setLoop(loop ? [loop[0] * tick, loop[1] * tick] : null);
    tl.set({ sel: loop }); // (no loop: no band)
    // (a click on the timeline clears the selection: the loop's band comes back)
    return tl.subscribe(() => {
      if (loop && !tl.get().sel) tl.set({ sel: loop });
    });
  }, [loop, engine, tl, tick]);
  const toggleLoop = useCallback(() => {
    if (loop) return setLoop(null);
    const sel = tl.get().sel;
    if (!sel || sel[0] === sel[1]) return;
    const bar = clock.barTicks;
    const a = Math.floor(Math.min(...sel) / bar) * bar, b = Math.min(clock.length, Math.ceil(Math.max(...sel) / bar) * bar);
    setLoop([a, Math.max(b, a + bar)]);
  }, [loop, tl, clock]);

  // the meters: each stem's level at the time being heard, written straight into its bar every frame the screen draws
  // (between the measured levels, falling steadily as FL's do; their file fetched once, on the first play)
  const audible = state !== "idle";
  const meters = useRef<{ tx: Tx; m: Promise<Meters | null> } | null>(null);
  useEffect(() => {
    if (!sounding) return;
    let off = () => {};
    let live = true;
    if (meters.current?.tx !== tx) meters.current = { tx, m: loadMeters(tx) };
    void meters.current.m.then((m) => {
      if (!m || !live) return;
      const bars = [...document.querySelectorAll<HTMLElement>(".mixer [data-meter]")].map((el) => ({ el, insert: Number(el.dataset.meter), v: -1 }));
      let then = performance.now();
      const write = () => {
        const s = tl.get();
        const sec = s.t * tick;
        const now = performance.now(), dt = (now - then) / 1000;
        then = now;
        for (const b of bars) {
          // (a fader moved moves its meter: the levels are −60 dBFS to 0 as 0 to 1)
          const lv = m.level(b.insert, sec) ?? 0, g = trimRef.current.get(b.insert)?.gain ?? 1;
          const at = lv > 0 && g !== 1 ? Math.max(0, Math.min(1, lv + (20 * Math.log10(Math.max(1e-6, g))) / 60)) : lv;
          const v = s.playing && !quietRef.current?.has(b.insert) ? Math.round(fallen(Math.max(0, b.v), at, dt) * 1000) / 1000 : 0;
          if (v !== b.v) b.el.style.transform = `scaleY(${(b.v = v)})`;
        }
      };
      write();
      off = tl.subscribe(write);
    });
    return () => {
      live = false;
      off();
      document.querySelectorAll<HTMLElement>(".mixer [data-meter]").forEach((el) => (el.style.transform = "scaleY(0)"));
    };
  }, [audible, tx, tl, tick, quiet]);

  // the volume: the release as released at the top (the stems play as loud), read and written without a render
  const volume0 = useMemo(keptVolume, []);
  const volumeShown = useRef<HTMLSpanElement>(null);
  const setVolume = useCallback(
    (db: number, keep: boolean) => {
      engine.setVolume(10 ** (db / 20));
      if (volumeShown.current) volumeShown.current.textContent = volumeText(db);
      if (!keep) return;
      try {
        localStorage.setItem(VOLUME, String(db));
      } catch {
        // (storage refused: it lasts this visit)
      }
    },
    [engine],
  );
  useEffect(() => setVolume(volume0, false), [setVolume, volume0]);

  // waveforms: fetched when a clip that needs one is drawn, then every lane in view drawn again (once a batch)
  const [peaksDrawn, setPeaksDrawn] = useState(0);
  const peaksRef = useRef(new Map<number, Peaks | "wanted">());
  const files = useMemo(() => new Map(manifest.stems.map((s) => [s.insert, s.peaks])), [manifest]);
  const peaks = useMemo<PeaksSource>(() => {
    let batch = 0;
    return {
      sampleRate: manifest.sampleRate,
      get: (i) => {
        const p = peaksRef.current.get(i);
        return p && p !== "wanted" ? p : null;
      },
      want: (i) => {
        const file = files.get(i);
        if (!file || peaksRef.current.has(i)) return;
        peaksRef.current.set(i, "wanted");
        fetch(tx.base + file)
          .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
          .then((b) => {
            peaksRef.current.set(i, readPeaks(b));
            clearTimeout(batch);
            batch = window.setTimeout(() => setPeaksDrawn((n) => n + 1), 120);
          })
          .catch(() => {}); // (a waveform that doesn't come is a clip without one)
      },
    };
  }, [files, manifest.sampleRate, tx.base]);
  // the insert opened lights the clips whose sound goes through it (or through an insert under it)
  const lit = useMemo(() => {
    if (open == null) return null;
    const out = new Set<number>();
    for (const i of song.inserts) {
      const seen = new Set<number>();
      for (let n: number | null | undefined = i.index; n != null && !seen.has(n); n = parents.get(n)) {
        seen.add(n);
        if (n === open) {
          out.add(i.index);
          break;
        }
      }
    }
    return out;
  }, [song, parents, open]);
  const [rowH, setRowH] = useState(keptRows);
  const onRows = useCallback((px: number) => {
    setRowH(px);
    try {
      localStorage.setItem(ROWS, String(px));
    } catch {
      // (storage refused: it lasts this visit)
    }
  }, []);
  const lanes = useMemo(() => trackLanes(song, clock, peaks, lit, rowH), [song, clock, peaks, peaksDrawn, lit, rowH]);
  const clipsOn = useMemo(() => placedClips(song), [song]);

  const roll = useMemo<Lane[]>(() => {
    const ins = song.inserts.find((i) => i.index === open);
    if (!ins) return [];
    const notes = notesOf(song, new Set(ins.channels));
    if (!notes.length) return [];
    const ch = song.channels.find((c) => ins.channels.includes(c.index));
    return [pianoRollLane({ id: `roll-${ins.index}`, label: ins.name, notes, color: rgb(ins.color ?? ch?.color) ?? "#b9ff00", swatch: rgb(ins.color) ?? undefined })];
  }, [song, open]);
  const noteCount = useMemo(() => {
    const ins = song.inserts.find((i) => i.index === open);
    return ins ? notesOf(song, new Set(ins.channels)).length : 0;
  }, [song, open]);
  const metered = useMemo(() => new Set(manifest.env.inserts), [manifest]);

  const format = useCallback((t: number) => barsBeats(clock, t), [clock]);
  const title = useCallback((t: number) => readout(clock, t), [clock]);
  const gridOf = useCallback((raw: number) => grid(clock, raw), [clock]);

  // FL's windows: F5 the playlist, F6 the channel rack, F7 the piano roll, F9 the mixer, each shown or hidden (and kept so)
  const [hidden, setHidden] = useState<Set<Pane>>(keptPanes);
  const togglePane = useCallback((p: Pane) => {
    setHidden((h) => {
      const next = new Set(h);
      if (!next.delete(p)) next.add(p);
      try {
        localStorage.setItem(PANES, JSON.stringify([...next]));
      } catch {
        // (storage refused: it lasts this visit)
      }
      return next;
    });
  }, []);

  const keys = useMemo<KeyMap>(() => {
    const step = (dir: number) => (e: KeyboardEvent) => {
      const by = e.shiftKey ? clock.barTicks : clock.beatTicks;
      const t = tl.get().t;
      const next = dir > 0 ? (Math.floor(t / by) + 1) * by : (Math.ceil(t / by) - 1) * by;
      tl.seek(next); // (playing, the sound follows it)
      tl.reveal(tl.get().t);
    };
    return {
      " ": toggle,
      ArrowRight: step(1),
      ArrowLeft: step(-1),
      PageUp: () => tl.zoom(0.7), // (FL's own: zoom in and out around the playhead)
      PageDown: () => tl.zoom(1 / 0.7),
      "[": () => {}, // one speed: a faster one would raise the pitch
      "]": () => {},
      l: toggleLoop,
      s: () => open != null && mixable.has(open) && onMix("solo", open),
      m: () => open != null && mixable.has(open) && onMix("mute", open),
      Escape: () => {
        if (help) return setHelp(false);
        if (!changed) return setOpen(null);
        setMix(NO_MIX);
        setDesk(new Map());
      },
      F5: () => togglePane("playlist"),
      F6: () => togglePane("rack"),
      F7: () => togglePane("roll"),
      F9: () => togglePane("mixer"),
      "?": () => setHelp((h) => !h),
    };
  }, [tl, clock, help, toggle, toggleLoop, open, mixable, onMix, changed, togglePane]);
  useTimelineKeys(tl, keys);

  // the playhead's place, written into its box (no render), and the address kept with it
  const where = useRef<HTMLSpanElement>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const loopRef = useRef(loop);
  loopRef.current = loop;
  const mixRef = useRef(mix);
  mixRef.current = mix;
  const deskRef = useRef(desk);
  deskRef.current = desk;
  // the automation: what ghillie's automation clips move (a fader, a knob, a slot's mix, a send), moved as the song
  // plays, written straight into the page as the meters are. Only to look at: the stems were rendered with it. A
  // fader or knob the listener has moved stays where they put it.
  const autos = useMemo(() => autoLanes(song), [song]);
  const openAutos = useMemo(
    () => autos.filter((l) => l.target.insert === open).map((l) => ({ key: l.key, what: l.target.what, slot: l.target.slot, text: targetText(l.target, song), names: l.names })),
    [autos, open, song],
  );
  const mixerShown = !hidden.has("mixer");
  useEffect(() => {
    if (!autos.length || !mixerShown) return;
    const byIndex = new Map(song.inserts.map((i) => [i.index, i]));
    const caps = autos.flatMap((l) => {
      const { what, insert } = l.target;
      if (what !== "volume" && what !== "pan") return [];
      const el = document.querySelector<HTMLElement>(`.mixer li[data-index="${insert}"] .${what === "volume" ? "fader" : "pan"} > i`);
      return el ? [{ l, el, what, insert, saved: what === "volume" ? byIndex.get(insert)!.volume : byIndex.get(insert)!.pan }] : [];
    });
    const texts = autos.flatMap((l) => [...document.querySelectorAll<HTMLElement>(`[data-auto="${l.key}"]`)].map((el) => ({ l, el, last: "" })));
    if (!caps.length && !texts.length) return;
    const write = () => {
      const t = tl.get().t;
      for (const c of caps) {
        const moved = deskRef.current.get(c.insert);
        if (moved && moved[c.what] !== c.saved) continue; // (the listener's)
        const v = laneValue(c.l, t, song.ppq), x = v === null ? c.saved : asTarget(c.what, v);
        if (c.what === "volume") c.el.style.bottom = `${Math.max(0, Math.min(1, x / FADER_TOP)) * 100}%`;
        else c.el.style.transform = `rotate(${Math.max(-1, Math.min(1, x / PAN_FULL)) * 135}deg)`;
      }
      for (const x of texts) {
        const v = laneValue(x.l, t, song.ppq), s = v === null ? "as saved" : valueText(x.l.target.what, v);
        if (s !== x.last) x.el.textContent = x.last = s;
      }
    };
    write();
    return tl.subscribe(write);
  }, [autos, tl, song, open, desk, mixerShown]);

  // (only what was moved goes in the address: a fader set back, with its knob still turned, is left out)
  const shareable = useCallback(
    (d: Desk): Desk =>
      new Map(
        [...d].map(([i, v]) => {
          const o = saved.find((x) => x.index === i);
          return [i, { volume: o && Math.abs(v.volume - o.volume) < 1e-4 ? NaN : v.volume, pan: o && v.pan === o.pan ? NaN : v.pan }];
        }),
      ),
    [saved],
  );
  const place = useCallback((): Place => {
    const s = tl.get();
    const whole = s.from <= 0 && s.to >= clock.length;
    return { route: tx.route, t: Math.round(s.t), view: whole ? null : [s.from, s.to], insert: openRef.current, loop: loopRef.current, mix: mixRef.current, desk: shareable(deskRef.current) };
  }, [tl, clock, tx.route, shareable]);
  useEffect(() => {
    let last = "";
    const write = () => {
      const s = tl.get();
      if (where.current) where.current.textContent = counter(clock, s.t);
      const key = `${Math.round(s.t)}|${s.from}|${s.to}|${openRef.current}|${loopRef.current}|${mixRef.current.solo}/${mixRef.current.mute}`;
      if (key === last || s.playing) return;
      last = key;
      onPlace?.(place());
    };
    write();
    return tl.subscribe(write);
  }, [tl, clock, onPlace, place]);
  useEffect(() => {
    onPlace?.(place());
  }, [open, loop, mix, desk, onPlace, place]);

  // FL's mouse on the playlist and the piano roll (and the clips: a click on one's name opens its insert, a
  // double-click loops its bars)
  const pressed = useRef<{ x: number; y: number } | null>(null);
  const clipUnder = useCallback(
    (e: { clientX: number; clientY: number }) => {
      const box = arrangement.current;
      if (!box) return null;
      for (const el of box.querySelectorAll<HTMLCanvasElement>(".tl-lane")) {
        const r = el.getBoundingClientRect();
        if (e.clientY < r.top || e.clientY >= r.bottom || e.clientX < r.left || e.clientX >= r.right) continue;
        const track = Number(/^track-(\d+)$/.exec(el.dataset.lane ?? "")?.[1] ?? NaN);
        const { from, to } = tl.get();
        const c = clipAt(clipsOn.get(track), from + ((e.clientX - r.left) / Math.max(1, r.width)) * (to - from));
        // (rows too short for names: the whole clip is its name strip)
        return c ? { clip: c, head: e.clientY - r.top <= (r.height >= NAMED ? CLIP_HEAD : r.height) } : null;
      }
      return null;
    },
    [tl, clipsOn],
  );
  const onClipDown = useCallback((e: ReactPointerEvent) => void (pressed.current = e.button === 0 ? { x: e.clientX, y: e.clientY } : null), []);
  const onClipClick = useCallback(
    (e: ReactMouseEvent) => {
      const p = pressed.current;
      if (!p || e.shiftKey || Math.hypot(e.clientX - p.x, e.clientY - p.y) > 4) return; // (a drag, a selection)
      const hit = clipUnder(e);
      const to = hit?.head ? hit.clip.inserts.find((i) => song.inserts.some((x) => x.index === i)) : undefined;
      if (to != null) setOpen((o) => (o === to ? null : to)); // (its name clicked again: closed)
    },
    [clipUnder, song],
  );
  const onClipDouble = useCallback(
    (e: ReactMouseEvent) => {
      const hit = clipUnder(e);
      if (!hit) return;
      const bar = clock.barTicks, c = hit.clip;
      const a = Math.max(0, Math.floor(c.t / bar) * bar), b = Math.min(clock.length, Math.max(a + bar, Math.ceil((c.t + c.length) / bar) * bar));
      if (loop && loop[0] === a && loop[1] === b) return setLoop(null);
      setLoop([a, b]);
      tl.seek(a);
    },
    [clipUnder, clock, loop, tl],
  );

  // FL's mouse on the playlist and the piano roll
  const arrangement = useRef<HTMLElement>(null);
  const rollBox = useRef<HTMLElement>(null);
  useFlMouse(arrangement, tl, !hidden.has("playlist"));
  useFlMouse(rollBox, tl, roll.length > 0 && !hidden.has("roll"));
  useTipInside(arrangement, !hidden.has("playlist"));
  useTipInside(rollBox, roll.length > 0 && !hidden.has("roll"));

  // the mixer's height: its title bar dragged, as an FL window's edge, written without a render and kept
  const page = useRef<HTMLElement>(null);
  const desk0 = useMemo(keptDesk, []);
  const resize = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !page.current) return;
    e.preventDefault();
    const bar = e.currentTarget, main = page.current;
    const start = e.clientY, h0 = main.querySelector<HTMLElement>(".desk")?.offsetHeight ?? desk0 ?? 300;
    const most = () => Math.max(DESK_MIN, window.innerHeight - 260);
    let h = h0;
    bar.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => {
      h = Math.round(Math.max(DESK_MIN, Math.min(most(), h0 + start - m.clientY)));
      main.style.setProperty("--desk", `${h}px`);
    };
    const up = () => {
      bar.removeEventListener("pointermove", move);
      bar.removeEventListener("pointerup", up);
      bar.removeEventListener("pointercancel", up);
      try {
        localStorage.setItem(DESK, String(h));
      } catch {
        // (storage refused: it lasts this visit)
      }
    };
    bar.addEventListener("pointermove", move);
    bar.addEventListener("pointerup", up);
    bar.addEventListener("pointercancel", up);
  }, [desk0]);
  const openName = song.inserts.find((i) => i.index === open)?.name ?? null;
  const stemCount = useMemo(() => song.inserts.filter((i) => i.stem).length, [song]);

  return (
    <main className={`tx${hidden.has("playlist") ? " no-playlist" : ""}${hidden.has("scopes") ? "" : " with-scopes"}`} ref={page} style={desk0 ? ({ "--desk": `${desk0}px` } as CSSProperties) : undefined}>
      <header className="tx-head">
        <h1>
          <a href="/">open transmission</a> ✼ {manifest.title}
        </h1>
        <p className="dim">
          an FL Studio project, opened in the browser ✼ FL {song.fl.split(".").slice(0, 3).join(".")} ✼ {song.tempo} BPM ✼{" "}
          {song.timesig.join("/")} ✼ bars {song.stretch.firstBar}–{song.stretch.lastBar} ✼ {song.channels.length} channels ✼{" "}
          {song.clips.length} clips
        </p>
        <p className="where">
          <button type="button" className={`play ${state}`} onClick={toggle} aria-label={state === "idle" ? "play" : "pause"}>
            {state === "idle" ? "▶" : "❚❚"}
          </button>{" "}
          <span ref={where} className="counter" />
          {loop && <span className="dim"> ✼ looping bars {barsBeats(clock, loop[0])}–{Math.round(loop[1] / clock.barTicks)}</span>}{" "}
          {state === "starting" && <span className="dim">✼ receiving…</span>}
          <span className="dim">✼</span>
          <label className="volume dim">
            volume{" "}
            <input
              type="range"
              min={-40}
              max={0}
              step={0.5}
              defaultValue={volume0}
              aria-label="volume, in dB against the release as released"
              onChange={(e) => setVolume(Number(e.currentTarget.value), true)}
              // (let go, the keys are the page's again: space plays)
              onPointerUp={(e) => e.currentTarget.blur()}
            />{" "}
            <span ref={volumeShown}>{volumeText(volume0)}</span>
          </label>
          <span className="dim">✼</span>
          <span className="panes" role="group" aria-label="FL's windows">
            {([["playlist", "playlist", " (F5)"], ["rack", "channel rack", " (F6)"], ["roll", "piano roll", " (F7)"], ["mixer", "mixer", " (F9)"], ["scopes", "scopes", ": the vectorscope, spectrogram and oscilloscope"]] as const).map(([p, name, more]) => (
              <button key={p} type="button" aria-pressed={!hidden.has(p)} title={`${hidden.has(p) ? "show" : "hide"} the ${name}${more}`} onClick={() => togglePane(p)}>
                {name}
              </button>
            ))}
          </span>
          <span className="dim">✼ press ? for the keys</span>
        </p>
        <p className={`heard ${heard}`} aria-live="polite">
          {switching ? (
            soundingSet ? (
              <span>receiving the stems… <span className="dim">(the release plays until they're here)</span></span>
            ) : (
              <span>back to the release…</span>
            )
          ) : heard === "stems" ? (
            <>
              <span>the stems{changed && `: ${mixText(mix, desk, names)}`}</span> <span className="dim">✼ {STEMS_ARE}</span>
              <span className="dim" ref={limitShown} /> <span className="dim">✼ Esc: the release</span>
            </>
          ) : (
            <span className="dim">the release, as released ✼ S, M, a fader or a knob in the mixer plays the stems</span>
          )}
        </p>
      </header>
      {help && (
        <dl className="keys" aria-label="keys">
          {KEYS.map(([k, d]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{d}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="upper">
      <div className="lanes">
      {!hidden.has("playlist") && (
        <>
          <div className="pane-bar">
            <span>the playlist</span>
            {openName != null && (
              <button type="button" className="unlit" onClick={() => setOpen(null)} title="close the insert: every clip lit again (Esc, or click its strip again)">
                <span>✼ lit: {openName}</span> ×
              </button>
            )}
            <span className="dim">
              ✼ {song.arrangement ?? "the arrangement"} ✼ {song.tracks.length} tracks<span className="hint"> ✼ click a clip's name: its insert ✼ double-click a clip: loop it</span>
            </span>
            <RowHeight value={rowH} onChange={onRows} />
          </div>
          <section className="arrangement" aria-label="the arrangement" ref={arrangement} onPointerDown={onClipDown} onClick={onClipClick} onDoubleClick={onClipDouble}>
            <Overview tl={tl} />
            <Timeline tl={tl} lanes={lanes} format={format} title={title} grid={gridOf} label="the playlist" />
          </section>
        </>
      )}
      {!hidden.has("rack") && <Rack song={song} tl={tl} clock={clock} open={open} onOpen={setOpen} />}
      {roll.length > 0 && !hidden.has("roll") && (
        <>
          <div className="pane-bar">
            <span>the piano roll</span>
            <span className="dim">✼ {openName}</span>
          </div>
          <section className="roll" aria-label="the piano roll" ref={rollBox}>
            <Timeline tl={tl} lanes={roll} format={format} title={title} grid={gridOf} label="the piano roll" />
          </section>
        </>
      )}
      </div>
      {!hidden.has("scopes") && (
        <aside className="scopes" aria-label="the scopes">
          <div className="pane-bar">
            <span>the scopes</span>
            <span className="dim">✼ the master, as heard</span>
          </div>
          <Scopes player={engine} />
        </aside>
      )}
      </div>
      {!hidden.has("mixer") && (
        <>
          <div className="desk-bar pane-bar" role="separator" aria-orientation="horizontal" aria-label="the mixer's edge: drag to make it taller or shorter" onPointerDown={resize}>
            <span>the mixer</span>
            <span className="dim">
              ✼ {openName ?? "nothing opened"} ✼ {song.inserts.length} inserts, {stemCount} with a stem
              <span className="hint"> ✼ the round switch mutes, S solos ✼ drag a fader or a knob; double-click it: as saved</span>
            </span>
          </div>
          <div className="desk">
            {open != null ? (
              <Insert song={song} index={open} notes={noteCount} onClose={() => setOpen(null)} hits={hitChannels} onHit={onHit} moved={desk.get(open)} autos={openAutos} />
            ) : (
              <p className="insert dim">open an insert (click its strip, or a clip's name in the playlist) to see its chain, what plays into it and its notes.</p>
            )}
            <Mixer song={song} open={open} onOpen={setOpen} metered={metered} mix={mix} mixable={mixable} quiet={quiet} onMix={onMix} onTouch={onTouch} desk={desk} onDesk={onDesk} />
          </div>
        </>
      )}
      <footer className="dim">
        {manifest.rights.split(".")[0]}. ✼ FL Studio is Image-Line's; this isn't affiliated with Image-Line. ✼{" "}
        <a href="https://github.com/jhmcubed/open-transmission">source</a> ✼ <a href="https://ghillie.wiki">ghillie.wiki</a>
      </footer>
    </main>
  );
}
