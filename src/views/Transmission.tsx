import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createTimeline } from "@jhmcubed/timeline/store";
import { Timeline } from "@jhmcubed/timeline/Timeline";
import { useTimelineKeys, type KeyMap } from "@jhmcubed/timeline/keys";
import type { Lane } from "@jhmcubed/timeline/lanes";
import { barsBeats, clockOf, grid, notesOf, readout, rgb } from "../transmission/model";
import { readPeaks, type Peaks, type Transmission as Tx } from "../transmission/load";
import { Engine, type Player } from "../audio/engine";
import { drive, type Driver } from "../audio/drive";
import { loadMeters, type Meters } from "../audio/meters";
import type { Place } from "../url";
import { pianoRollLane, trackLanes, type PeaksSource } from "./lanes";
import { Mixer } from "./Mixer";
import { Insert } from "./Insert";

const VOLUME = "open-transmission.volume"; // the listener's volume, kept between visits (dB against the release)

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
  ["+ −", "zoom; 0 shows it all"],
  ["Home End", "the start, the end"],
  ["wheel", "zoom (shift: move along)"],
  ["click, drag", "move the playhead; shift-drag selects"],
  ["l", "loop the selection, in whole bars (again: stop looping)"],
  ["Esc", "close the insert"],
  ["?", "these keys"],
];

/** A transmission: the arrangement across the page, the mixer and the insert opened under it, and the release playing on
 *  one audio clock. The playhead, the pointer and the meters draw from the timeline's store; nothing here re-renders
 *  while they move. `player` is for the tests: the page makes its own engine. */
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
  const state = useSyncExternalStore(
    useCallback((fn: () => void) => engine.on(fn), [engine]),
    () => engine.state,
  );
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
  const sounding = state !== "idle";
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
          const v = s.playing ? Math.round((m.level(b.insert, sec) ?? 0) * 100) / 100 : 0;
          if (v !== b.v) b.el.style.transform = `scaleX(${(b.v = v)})`;
        }
      };
      write();
      off = tl.subscribe(write);
    });
    return () => {
      live = false;
      off();
      document.querySelectorAll<HTMLElement>(".mixer [data-meter]").forEach((el) => (el.style.transform = "scaleX(0)"));
    };
  }, [sounding, tx, tl, tick]);

  // the volume: the release at its own level at the top (it plays at its fair gain, so the output makes that up), read
  // and written without a render
  const releaseDb = 20 * Math.log10(manifest.gains.release);
  const volume0 = useMemo(keptVolume, []);
  const volumeShown = useRef<HTMLSpanElement>(null);
  const setVolume = useCallback(
    (db: number, keep: boolean) => {
      engine.setVolume(10 ** ((db - releaseDb) / 20));
      if (volumeShown.current) volumeShown.current.textContent = volumeText(db);
      if (!keep) return;
      try {
        localStorage.setItem(VOLUME, String(db));
      } catch {
        // (storage refused: it lasts this visit)
      }
    },
    [engine, releaseDb],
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
      "[": () => {}, // one speed: a faster one would raise the pitch
      "]": () => {},
      l: toggleLoop,
      Escape: () => (help ? setHelp(false) : setOpen(null)),
      "?": () => setHelp((h) => !h),
    };
  }, [tl, clock, help, toggle, toggleLoop]);
  useTimelineKeys(tl, keys);

  // the playhead's place, written into its box (no render), and the address kept with it
  const where = useRef<HTMLSpanElement>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const loopRef = useRef(loop);
  loopRef.current = loop;
  const place = useCallback((): Place => {
    const s = tl.get();
    const whole = s.from <= 0 && s.to >= clock.length;
    return { route: tx.route, t: Math.round(s.t), view: whole ? null : [s.from, s.to], insert: openRef.current, loop: loopRef.current };
  }, [tl, clock, tx.route]);
  useEffect(() => {
    let last = "";
    const write = () => {
      const s = tl.get();
      if (where.current) where.current.textContent = readout(clock, s.t);
      const key = `${Math.round(s.t)}|${s.from}|${s.to}|${openRef.current}|${loopRef.current}`;
      if (key === last || s.playing) return;
      last = key;
      onPlace?.(place());
    };
    write();
    return tl.subscribe(write);
  }, [tl, clock, onPlace, place]);
  useEffect(() => {
    onPlace?.(place());
  }, [open, loop, onPlace, place]);

  return (
    <main className="tx">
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
          <span ref={where} />
          {loop && <span className="dim"> ✼ looping bars {barsBeats(clock, loop[0])}–{Math.round(loop[1] / clock.barTicks)}</span>}{" "}
          <span className="dim">✼ {state === "starting" ? "receiving…" : "the release, as released (each insert's own sound comes next)"} ✼</span>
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
      <section className="arrangement" aria-label="the arrangement">
        <Timeline tl={tl} lanes={lanes} format={format} title={title} grid={gridOf} label="the playlist" />
      </section>
      {roll.length > 0 && (
        <section className="roll" aria-label="the piano roll">
          <Timeline tl={tl} lanes={roll} format={format} title={title} grid={gridOf} label="the piano roll" />
        </section>
      )}
      <div className="desk">
        <Mixer song={song} open={open} onOpen={setOpen} metered={metered} />
        {open != null ? (
          <Insert song={song} index={open} notes={noteCount} onClose={() => setOpen(null)} />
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
