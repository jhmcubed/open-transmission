import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { createTimeline } from "@jhmcubed/timeline/store";
import { Timeline } from "@jhmcubed/timeline/Timeline";
import { useTimelineKeys, type KeyMap } from "@jhmcubed/timeline/keys";
import type { Lane } from "@jhmcubed/timeline/lanes";
import { barsBeats, clockOf, counter, grid, mixerParents, notesOf, readout, rgb } from "../transmission/model";
import { readPeaks, type Peaks, type Transmission as Tx } from "../transmission/load";
import { Engine, type EngineState, type Heard, type Player } from "../audio/engine";
import { isRelease, NO_MIX, sounding, toggle as toggleMix, withStems, type Mix } from "../audio/mix";
import { drive, type Driver } from "../audio/drive";
import { loadMeters, type Meters } from "../audio/meters";
import type { Place } from "../url";
import { pianoRollLane, trackLanes, type PeaksSource } from "./lanes";
import { Mixer } from "./Mixer";
import { Insert } from "./Insert";
import { Overview } from "./Overview";
import { useFlMouse } from "./playlist";

const VOLUME = "open-transmission.volume"; // the listener's volume, kept between visits (dB against the release)
const DESK = "open-transmission.mixer"; // the mixer's height, as dragged, kept between visits (px)
const DESK_MIN = 150;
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
  ["the mixer", "click a strip to open it; the round switch mutes (ctrl- or right-click: solo); drag its title to resize"],
  ["l", "loop the selection, in whole bars (again: stop looping)"],
  ["s m", "solo, mute the insert opened (the stems play while anything is)"],
  ["Esc", "back to the release; again: close the insert"],
  ["?", "these keys"],
];

/** What's soloed and muted, said plainly: "soloed kick, snare; muted vox". */
function mixText(m: Mix, names: Map<number, string>): string {
  const list = (l: number[]) => l.map((i) => names.get(i) ?? `insert ${i}`).join(", ");
  return [m.solo.length ? `soloed ${list(m.solo)}` : "", m.mute.length ? `muted ${list(m.mute)}` : ""].filter(Boolean).join("; ");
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
  const soundingSet = useMemo(() => sounding(stems, mix, parents), [stems, mix, parents]);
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

  // the meters: each stem's level at the time being heard, written straight into its bar (their file fetched once, on
  // the first play)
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
      const write = () => {
        const s = tl.get();
        const sec = s.t * tick;
        for (const b of bars) {
          const v = s.playing && !quietRef.current?.has(b.insert) ? Math.round((m.level(b.insert, sec) ?? 0) * 100) / 100 : 0;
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
  const lanes = useMemo(() => trackLanes(song, clock, peaks), [song, clock, peaks, peaksDrawn]);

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
      Escape: () => (help ? setHelp(false) : !isRelease(mix) ? setMix(NO_MIX) : setOpen(null)),
      "?": () => setHelp((h) => !h),
    };
  }, [tl, clock, help, toggle, toggleLoop, open, mixable, onMix, mix]);
  useTimelineKeys(tl, keys);

  // the playhead's place, written into its box (no render), and the address kept with it
  const where = useRef<HTMLSpanElement>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const loopRef = useRef(loop);
  loopRef.current = loop;
  const mixRef = useRef(mix);
  mixRef.current = mix;
  const place = useCallback((): Place => {
    const s = tl.get();
    const whole = s.from <= 0 && s.to >= clock.length;
    return { route: tx.route, t: Math.round(s.t), view: whole ? null : [s.from, s.to], insert: openRef.current, loop: loopRef.current, mix: mixRef.current };
  }, [tl, clock, tx.route]);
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
  }, [open, loop, mix, onPlace, place]);

  // FL's mouse on the playlist and the piano roll
  const arrangement = useRef<HTMLElement>(null);
  const rollBox = useRef<HTMLElement>(null);
  useFlMouse(arrangement, tl);
  useFlMouse(rollBox, tl);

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
  const stemCount = useMemo(() => song.inserts.filter((i) => i.stem).length, [song]);

  return (
    <main className="tx" ref={page} style={desk0 ? ({ "--desk": `${desk0}px` } as CSSProperties) : undefined}>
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
              <span>the stems{!isRelease(mix) && `: ${mixText(mix, names)}`}</span> <span className="dim">✼ {STEMS_ARE}</span>
              <span className="dim" ref={limitShown} /> <span className="dim">✼ Esc: the release</span>
            </>
          ) : (
            <span className="dim">the release, as released ✼ S or M in the mixer plays the stems</span>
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
      <section className="arrangement" aria-label="the arrangement" ref={arrangement}>
        <Overview tl={tl} />
        <Timeline tl={tl} lanes={lanes} format={format} title={title} grid={gridOf} label="the playlist" />
      </section>
      {roll.length > 0 && (
        <section className="roll" aria-label="the piano roll" ref={rollBox}>
          <Timeline tl={tl} lanes={roll} format={format} title={title} grid={gridOf} label="the piano roll" />
        </section>
      )}
      <div className="desk-bar" role="separator" aria-orientation="horizontal" aria-label="the mixer's edge: drag to make it taller or shorter" onPointerDown={resize}>
        <span>the mixer</span>
        <span className="dim">
          ✼ {song.inserts.length} inserts, {stemCount} with a stem<span className="hint"> ✼ click a strip to open it ✼ the round switch mutes, S solos (ctrl-click the switch: solo)</span>
        </span>
      </div>
      <div className="desk">
        <Mixer song={song} open={open} onOpen={setOpen} metered={metered} mix={mix} mixable={mixable} quiet={quiet} onMix={onMix} onTouch={onTouch} />
        {open != null ? (
          <Insert song={song} index={open} notes={noteCount} onClose={() => setOpen(null)} hits={hitChannels} onHit={onHit} />
        ) : (
          <p className="insert dim">open an insert to see its chain, what plays into it and its notes.</p>
        )}
      </div>
      <footer className="dim">
        {manifest.rights.split(".")[0]}. ✼ FL Studio is Image-Line's; this isn't affiliated with Image-Line. ✼{" "}
        <a href="https://github.com/jhmcubed/open-transmission">source</a> ✼ <a href="https://ghillie.wiki">ghillie.wiki</a>
      </footer>
    </main>
  );
}
