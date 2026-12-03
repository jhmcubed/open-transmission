import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createTimeline } from "@jhmcubed/timeline/store";
import { Timeline } from "@jhmcubed/timeline/Timeline";
import { useTimelineKeys, type KeyMap } from "@jhmcubed/timeline/keys";
import type { Lane } from "@jhmcubed/timeline/lanes";
import { barsBeats, clockOf, grid, notesOf, readout, rgb } from "../transmission/model";
import { readPeaks, type Peaks, type Transmission as Tx } from "../transmission/load";
import type { Place } from "../url";
import { pianoRollLane, trackLanes, type PeaksSource } from "./lanes";
import { Mixer } from "./Mixer";
import { Insert } from "./Insert";

const KEYS: [string, string][] = [
  ["space", "play (silent for now: the sound comes next)"],
  ["← →", "a beat (shift: a bar)"],
  ["+ −", "zoom; 0 shows it all"],
  ["Home End", "the start, the end"],
  ["wheel", "zoom (shift: move along)"],
  ["click, drag", "move the playhead; shift-drag selects"],
  ["Esc", "close the insert"],
  ["?", "these keys"],
];

/** A transmission, silent: the arrangement across the page, the mixer and the insert opened under it. The playhead and
 *  the pointer draw on canvas from the timeline's store; nothing here re-renders while they move. */
export function TransmissionView({ tx, initial, onPlace }: { tx: Tx; initial: Place; onPlace?(p: Place): void }) {
  const { song, manifest } = tx;
  const clock = useMemo(() => clockOf(song), [song]);
  const tl = useMemo(
    () => createTimeline(clock.length, { unitMs: clock.unitMs, t: initial.t, from: initial.view?.[0], to: initial.view?.[1] }),
    // (made once for the song: the address is read when it opens)
    [clock],
  );
  useEffect(() => () => tl.dispose(), [tl]);
  const [open, setOpen] = useState<number | null>(song.inserts.some((i) => i.index === initial.insert) ? initial.insert : null);
  const [help, setHelp] = useState(false);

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

  const format = useCallback((t: number) => barsBeats(clock, t), [clock]);
  const title = useCallback((t: number) => readout(clock, t), [clock]);
  const gridOf = useCallback((raw: number) => grid(clock, raw), [clock]);

  const keys = useMemo<KeyMap>(() => {
    const step = (dir: number) => (e: KeyboardEvent) => {
      if (tl.get().playing) tl.pause();
      const by = e.shiftKey ? clock.barTicks : clock.beatTicks;
      const t = tl.get().t;
      const next = dir > 0 ? (Math.floor(t / by) + 1) * by : (Math.ceil(t / by) - 1) * by;
      tl.seek(next);
      tl.reveal(tl.get().t);
    };
    return {
      ArrowRight: step(1),
      ArrowLeft: step(-1),
      "[": () => {}, // one speed: a faster one would raise the pitch
      "]": () => {},
      Escape: () => (help ? setHelp(false) : setOpen(null)),
      "?": () => setHelp((h) => !h),
    };
  }, [tl, clock, help]);
  useTimelineKeys(tl, keys);

  // the playhead's place, written into its box (no render), and the address kept with it
  const where = useRef<HTMLSpanElement>(null);
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => {
    let last = "";
    const write = () => {
      const s = tl.get();
      if (where.current) where.current.textContent = readout(clock, s.t);
      const key = `${Math.round(s.t)}|${s.from}|${s.to}|${openRef.current}`;
      if (key === last || s.playing) return;
      last = key;
      const whole = s.from <= 0 && s.to >= clock.length;
      onPlace?.({ route: tx.route, t: Math.round(s.t), view: whole ? null : [s.from, s.to], insert: openRef.current });
    };
    write();
    return tl.subscribe(write);
  }, [tl, clock, tx.route, onPlace]);
  useEffect(() => {
    const s = tl.get();
    const whole = s.from <= 0 && s.to >= clock.length;
    onPlace?.({ route: tx.route, t: Math.round(s.t), view: whole ? null : [s.from, s.to], insert: open });
  }, [open, tl, clock, tx.route, onPlace]);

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
          <span ref={where} /> <span className="dim">✼ silent for now: the sound comes next ✼ press ? for the keys</span>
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
        <Mixer song={song} open={open} onOpen={setOpen} />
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
