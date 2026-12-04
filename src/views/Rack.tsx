import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Timeline } from "@jhmcubed/timeline/store";
import { notesOf, rgb, type Clock, type PlacedNote } from "../transmission/model";
import type { Song, SongChannel } from "../transmission/types";

const ROW = 18; // px: a channel's row
const FOLDED = "open-transmission.rack-folded"; // the rack collapsed to its title bar, kept between visits

function keptFolded(): boolean {
  try {
    return localStorage.getItem(FOLDED) === "1";
  } catch {
    return false;
  }
}
const LIME: [number, number, number] = [185, 255, 0];

/** A channel in the rack: what it plays, and whether FL would show it as steps or as a little piano roll. */
interface RackRow {
  ch: SongChannel;
  notes: PlacedNote[]; // in the order they play
  steps: boolean; // one key, every note a step long or shorter: FL's step buttons; otherwise its piano-roll preview
  lo: number; // its lowest and highest key, for the preview
  hi: number;
}

/** The channels that play notes, in FL's order, each with its notes over the whole stretch. */
export function rackRows(song: Song, stepTicks: number): RackRow[] {
  const all = notesOf(song, new Set(song.channels.map((c) => c.index)));
  const by = new Map<number, PlacedNote[]>();
  for (const n of all) {
    const l = by.get(n.channel);
    if (l) l.push(n);
    else by.set(n.channel, [n]);
  }
  return song.channels
    .filter((c) => by.has(c.index))
    .sort((a, b) => a.index - b.index)
    .map((ch) => {
      const notes = by.get(ch.index)!;
      const keys = notes.map((n) => n.key);
      const lo = Math.min(...keys), hi = Math.max(...keys);
      return { ch, notes, steps: lo === hi && notes.every((n) => n.length <= stepTicks), lo, hi };
    });
}

interface Props {
  song: Song;
  tl: Timeline;
  clock: Clock;
  open: number | null;
  onOpen(i: number | null): void;
}

/**
 * FL's channel rack (F6), following the song: every channel that plays notes, in FL's order, with its light (on or
 * off as saved), the insert it plays into and its name, and what it plays in the bar under the playhead: as FL's step
 * buttons (a step lit where a note starts) or, for a channel with a melody or notes longer than a step, as FL's little
 * piano roll. The step playing is outlined as the song moves. Click a channel: its insert opens (again: it closes).
 * Its title collapses it to the title bar (the bar playing still counted there) and opens it again. The steps are
 * drawn from the store, never by React.
 */
export const Rack = memo(function Rack({ song, tl, clock, open, onOpen }: Props) {
  const stepTicks = clock.ppq / 4; // FL's step: a sixteenth
  const perBar = Math.max(1, Math.round(clock.barTicks / stepTicks));
  const rows = useMemo(() => rackRows(song, stepTicks), [song, stepTicks]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const barShown = useRef<HTMLSpanElement>(null);
  const [folded, setFolded] = useState(keptFolded);
  const fold = useCallback(() => {
    setFolded((f) => {
      try {
        localStorage.setItem(FOLDED, f ? "0" : "1");
      } catch {
        // (storage refused: it lasts this visit)
      }
      return !f;
    });
  }, []);

  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    const g = cv.getContext("2d");
    if (!g) return;
    let w = 0, drawn = "";
    const draw = (force = false) => {
      const t = Math.max(0, tl.get().t);
      const bar = Math.floor(t / clock.barTicks);
      const step = Math.floor((t - bar * clock.barTicks) / stepTicks);
      const id = `${bar}:${step}:${w}:${open}`;
      if (!force && id === drawn) return;
      drawn = id;
      if (barShown.current) barShown.current.textContent = `bar ${bar + 1}`;
      const dpr = window.devicePixelRatio || 1;
      const H = rows.length * ROW;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(H * dpr)) {
        cv.width = Math.round(w * dpr);
        cv.height = Math.round(H * dpr);
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, H);
      if (w < 20) return;
      const a = bar * clock.barTicks, b = a + clock.barTicks;
      const cell = w / perBar;
      const xOf = (tick: number) => ((tick - a) / clock.barTicks) * w;
      rows.forEach((r, k) => {
        const y = k * ROW;
        const faint = open != null && r.ch.insert !== open;
        // (lightened, as the playlist's curves are: FL's lit steps are bright whatever the channel's colour)
        const c = (r.ch.color ?? LIME).map((v) => Math.round((v + 2 * 255) / 3)) as [number, number, number];
        const lit = rgb(c, faint ? 0.3 : 0.95)!;
        // the step buttons: FL's alternate by the beat
        for (let s = 0; s < perBar; s++) {
          const beat = Math.floor((s * stepTicks) / clock.beatTicks);
          g.fillStyle = beat % 2 ? "rgba(255,105,180,0.10)" : "rgba(255,255,255,0.07)";
          if (!r.steps) g.fillStyle = beat % 2 ? "rgba(255,105,180,0.05)" : "rgba(255,255,255,0.035)";
          g.fillRect(s * cell + 1, y + 2, cell - 2, ROW - 4);
        }
        const inBar = r.notes.filter((n) => n.t < b && n.t + Math.max(n.length, 1) > a);
        if (r.steps) {
          for (const n of inBar) {
            if (n.t < a) continue;
            const s = Math.floor((n.t - a) / stepTicks);
            g.fillStyle = n.muted ? rgb(c, 0.25)! : lit;
            g.fillRect(s * cell + 1, y + 2, cell - 2, ROW - 4);
          }
        } else {
          const span = Math.max(1, r.hi - r.lo);
          for (const n of inBar) {
            const x0 = Math.max(0, xOf(n.t)), x1 = Math.min(w, xOf(n.t + Math.max(n.length, 1)));
            const ny = r.hi === r.lo ? y + ROW / 2 - 1 : y + 3 + ((r.hi - n.key) / span) * (ROW - 8);
            g.fillStyle = n.muted ? rgb(c, 0.25)! : lit;
            g.fillRect(x0, ny, Math.max(1.5, x1 - x0 - 0.5), 2);
          }
        }
        // the step playing
        g.strokeStyle = "rgba(185,255,0,0.75)";
        g.lineWidth = 1;
        g.strokeRect(step * cell + 1.5, y + 2.5, cell - 3, ROW - 5);
      });
    };
    const ro = new ResizeObserver(() => {
      w = cv.clientWidth;
      draw(true);
    });
    ro.observe(cv);
    w = cv.clientWidth;
    draw(true);
    const off = tl.subscribe(() => draw());
    return () => {
      ro.disconnect();
      off();
    };
  }, [tl, clock, rows, open, stepTicks, perBar]);

  return (
    <>
      <div className="pane-bar">
        <button type="button" className="fold" aria-expanded={!folded} aria-controls="rack" title={folded ? "open the channel rack" : "collapse the channel rack to its title"} onClick={fold}>
          <i aria-hidden="true">{folded ? "▸" : "▾"}</i> the channel rack
        </button>
        <span className="dim">
          ✼ <span ref={barShown}>bar 1</span> ✼ {rows.length} channels{!folded && <span className="hint"> ✼ click a channel: its insert</span>}
        </span>
      </div>
      <section className="rack" id="rack" aria-label="the channel rack" hidden={folded}>
        <ol>
          {rows.map(({ ch, steps }) => (
            <li
              key={ch.index}
              className={[open === ch.insert && "open", open != null && open !== ch.insert && "faint", !ch.on && "off"].filter(Boolean).join(" ")}
              style={ch.color ? ({ "--c": rgb(ch.color) } as CSSProperties) : undefined}
            >
              <i className={`light${ch.on ? " on" : ""}`} title={ch.on ? "on, as saved" : "off, as saved"} />
              <span className="ins" title={ch.insert ? `plays into insert ${ch.insert}` : "plays straight into the Master"}>
                {ch.insert || "M"}
              </span>
              <button
                type="button"
                title={`${ch.name}: ${ch.generator ?? ch.kind}${steps ? "" : " (its notes: a piano roll)"} ✼ click: its insert`}
                aria-pressed={open === ch.insert}
                onClick={() => onOpen(open === ch.insert ? null : ch.insert)}
              >
                {ch.name}
              </button>
            </li>
          ))}
        </ol>
        <canvas ref={canvas} style={{ height: rows.length * ROW }} aria-hidden="true" />
      </section>
    </>
  );
});
