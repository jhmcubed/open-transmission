import { useEffect, useMemo, useRef, useState } from "react";
import { createTimeline, useTimeline, type Timeline as TL } from "@jhmcubed/timeline/store";
import { Timeline } from "@jhmcubed/timeline/Timeline";
import { fallen, loadMeters, type Meters } from "../audio/meters";
import { loadTransmission, readPeaks, TRANSMISSIONS, type Peaks, type Transmission } from "../transmission/load";
import { barsBeats, clockOf, clockTime, grid, rgb, seconds, type Clock } from "../transmission/model";
import { trackLanes, type PeaksSource } from "./lanes";
import { useFlMouse, useTipInside } from "./playlist";

/**
 * The front page: what a transmission is, and one playing. The transmission's own project, drawn as the page draws it
 * (every playlist track the song uses, its clips' notes and curves), the playhead crossing it in time, and the mixer's
 * stems under it, their meters moving as transmit measured them: silent, since a browser won't sound before a press,
 * so the way in opens the song at the bar on screen, to hear it there. It goes from one transmission to the next
 * every few bars, and it stays still for anyone who's asked for less motion.
 */

const ARRANGEMENT_PX = 340; // the playlist's height on the front page (its first tracks, as FL's window shows them)
const BARS_SHOWN = 16; // bars each transmission plays before the next comes in

const still = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

interface Received {
  tx: Transmission;
  clock: Clock;
  meters: Meters | null;
  /** where it starts: two bars before its loudest stretch, as transmit measured it */
  from: number;
}

/** The bar its loudest four begin at (the stems' levels summed), less two, in ticks; or its first bar. */
function loudest(tx: Transmission, clock: Clock, m: Meters | null): number {
  if (!m) return 0;
  const bars = Math.floor(clock.length / clock.barTicks);
  const ins = tx.manifest.env.inserts.filter((i) => i !== 0);
  const energy = Array.from({ length: bars }, (_, b) => {
    let sum = 0;
    for (let k = 0; k < 4; k++) {
      const sec = seconds(clock, (b + k / 4) * clock.barTicks);
      for (const i of ins) sum += m.level(i, sec) ?? 0;
    }
    return sum;
  });
  let best = 0, at = 0;
  for (let b = 0; b + 4 <= bars; b++) {
    const s = energy[b] + energy[b + 1] + energy[b + 2] + energy[b + 3];
    if (s > best) (best = s), (at = b);
  }
  return Math.max(0, at - 2) * clock.barTicks;
}

function useReceived(route: string, get: typeof fetch, media: string) {
  const [had, setHad] = useState<Map<string, Received | "failed">>(new Map());
  useEffect(() => {
    if (had.has(route)) return;
    let live = true;
    loadTransmission(route, media, get)
      .then(async (tx) => {
        const clock = clockOf(tx.song);
        const meters = await loadMeters(tx, get).catch(() => null);
        return { tx, clock, meters, from: loudest(tx, clock, meters) } satisfies Received;
      })
      .then(
        (r) => live && setHad((m) => new Map(m).set(route, r)),
        () => live && setHad((m) => new Map(m).set(route, "failed")),
      );
    return () => {
      live = false;
    };
  }, [route, get, media, had]);
  return had.get(route) ?? null;
}

export function Front({ get, media, status }: { get: typeof fetch; media: string; status: React.ReactNode }) {
  const [route, setRoute] = useState(TRANSMISSIONS[0].route);
  const [held, setHeld] = useState(false); // a person chose one: it stays
  const got = useReceived(route, get, media);
  const r = got && got !== "failed" ? got : null;
  const next = () => {
    const k = TRANSMISSIONS.findIndex((t) => t.route === route);
    setRoute(TRANSMISSIONS[(k + 1) % TRANSMISSIONS.length].route);
  };

  return (
    <main className="front">
      <header className="front-head">
        <h1>open transmission ✼</h1>
        <span className="receiving" aria-hidden="true">
          receiving
        </span>
      </header>
      <p className="front-lede">the project files behind the intercepted transmissions, declassified.</p>
      <p className="front-sub">every channel, every insert and every note, as it was saved, in time with the signal.</p>

      <section className="monitor" aria-label="a transmission, playing">
        <div className="monitor-bar">
          <div className="tabs" role="tablist" aria-label="transmissions">
            {TRANSMISSIONS.map((t) => (
              <button
                key={t.route}
                role="tab"
                aria-selected={t.route === route}
                className={t.route === route ? "on" : ""}
                onClick={() => {
                  setHeld(true);
                  setRoute(t.route);
                }}
              >
                {t.title}
              </button>
            ))}
          </div>
          {r ? <Facts r={r} /> : null}
        </div>
        {r ? (
          <Playing key={route} r={r} get={get} onDone={held ? null : next} onTouch={() => setHeld(true)} />
        ) : (
          <div className="monitor-wait" role="status">
            {got === "failed" ? `${route} didn't come through. open it below.` : `receiving ${route}…`}
          </div>
        )}
      </section>

      <ul className="list songs">
        {TRANSMISSIONS.map((t) => (
          <li key={t.route}>
            <a href={`/${t.route}`}>{t.title}</a> <span className="dim">{t.feat && `✼ feat. ${t.feat} `}✼ released {t.released}</span>
          </li>
        ))}
      </ul>
      {status}

      <ul className="declassified" aria-label="what's in one">
        <li>
          <b>the arrangement</b> the playlist as saved, drawn from the .flp in time with the release: notes, waveforms and automation in the clips.
        </li>
        <li>
          <b>the mixer</b> every insert soloed, muted, faded or panned from the stem FL rendered for it, routed as FL routes it.
        </li>
        <li>
          <b>an insert, opened</b> its plugin chain, its notes in a piano roll, and one hit of a drum alone.
        </li>
        <li>
          <b>the automation</b> faders, knobs and plugin parameters moving as the song plays.
        </li>
        <li>
          <b>three wave candys</b> a vectorscope, a spectrogram and an oscilloscope on what's heard.
        </li>
        <li>
          <b>any moment, a link</b> the bar, the zoom, the insert open and the mix, all in the address.
        </li>
      </ul>

      <p className="dim plain">
        plain language: a ghillie song's FL Studio project, opened in the browser. the song plays in time with its own arrangement; solo or mute any mixer insert, and open
        one to see its plugins and its notes.
      </p>
      <p className="built dim">its own .flp reader ✼ react 19 ✼ typescript ✼ web audio and an audioworklet ✼ canvas ✼ 134 tests</p>
      <p className="dim">
        <a href="https://github.com/jhmcubed/open-transmission">source</a> ✼ <a href="https://ghillie.wiki">ghillie.wiki</a>
      </p>
      <p className="faint">FL Studio is Image-Line's. this isn't affiliated with Image-Line.</p>
    </main>
  );
}

function Facts({ r }: { r: Received }) {
  const s = r.tx.song;
  const used = new Set(s.clips.map((c) => c.track));
  return (
    <span className="facts dim">
      {used.size} tracks ✼ {s.clips.length} clips ✼ {r.tx.manifest.stems.length} stems ✼ {s.inserts.length} inserts ✼ FL {s.fl}
    </span>
  );
}

function Playing({ r, get, onDone, onTouch }: { r: Received; get: typeof fetch; onDone: (() => void) | null; onTouch(): void }) {
  const { tx, clock } = r;
  const tl = useMemo(() => {
    const span = Math.min(clock.length, 24 * clock.barTicks);
    const from = Math.max(0, Math.min(r.from - 2 * clock.barTicks, clock.length - span));
    return createTimeline(clock.length, { unitMs: clock.unitMs, t: r.from, from, to: from + span });
  }, [r, clock]);
  useEffect(() => () => tl.dispose(), [tl]);
  // the waveforms of the audio clips on screen, as the transmission's own page fetches them (a batch drawn at once)
  const [drawn, setDrawn] = useState(0);
  const peaks = useMemo<PeaksSource>(() => {
    const had = new Map<number, Peaks | "wanted">();
    const files = new Map(tx.manifest.stems.map((x) => [x.insert, x.peaks]));
    let batch = 0;
    return {
      sampleRate: tx.manifest.sampleRate,
      get: (i) => {
        const p = had.get(i);
        return p && p !== "wanted" ? p : null;
      },
      want: (i) => {
        const file = files.get(i);
        if (!file || had.has(i)) return;
        had.set(i, "wanted");
        get(tx.base + file)
          .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error(String(res.status)))))
          .then((b) => {
            had.set(i, readPeaks(b));
            clearTimeout(batch);
            batch = window.setTimeout(() => setDrawn((n) => n + 1), 150);
          })
          .catch(() => {}); // (a waveform that doesn't come is a clip without one)
      },
    };
  }, [tx, get]);
  const lanes = useMemo(() => {
    const used = new Set(tx.song.clips.map((c) => c.track));
    const n = tx.song.tracks.filter((t) => used.has(t.index)).length;
    const h = Math.max(17, Math.min(26, Math.floor(ARRANGEMENT_PX / Math.max(1, n))));
    return trackLanes(tx.song, clock, peaks, null, h).filter((l) => used.has(Number(l.id.slice(6))));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- (drawn: a batch of waveforms came, so the lanes draw again)
  }, [tx, clock, peaks, drawn]);
  const box = useRef<HTMLDivElement>(null);
  // the playlist's mouse, as the song's own page has it (the wheel scrolls the tracks, ctrl zooms, shift moves along,
  // the middle button drags), and its hover box kept inside; a hand on it keeps this transmission on the monitor
  const arrangement = useRef<HTMLDivElement>(null);
  useFlMouse(arrangement, tl);
  useTipInside(arrangement);
  const done = useRef(onDone);
  done.current = onDone;

  // plays while it's on screen; after a few bars the next transmission comes in (or, once one's chosen, it goes back)
  useEffect(() => {
    if (still()) return;
    let shown = true;
    const stop = r.from + BARS_SHOWN * clock.barTicks;
    tl.play();
    const off = tl.subscribe(() => {
      const s = tl.get();
      if (s.playing && (s.t >= stop || s.t >= clock.length - 1)) {
        if (done.current) done.current();
        else tl.seek(r.from);
      } else if (!s.playing && s.t >= clock.length - 1 && shown) {
        tl.seek(r.from);
        tl.play();
      }
    });
    let io: IntersectionObserver | null = null;
    if (box.current && typeof IntersectionObserver === "function") {
      io = new IntersectionObserver(([e]) => {
        shown = e.isIntersecting;
        if (shown) tl.play();
        else tl.pause();
      });
      io.observe(box.current);
    }
    return () => {
      off();
      io?.disconnect();
      // (stopped, so a remount (React's strict mode does one) starts it again)
      tl.pause();
    };
  }, [tl, r, clock]);

  return (
    <div className="monitor-live" ref={box}>
      <div className="monitor-arrangement" ref={arrangement} onWheel={onTouch} onPointerDown={onTouch}>
        <Timeline
          tl={tl}
          lanes={lanes}
          format={(t) => barsBeats(clock, t)}
          title={(t) => `bar ${barsBeats(clock, t)} ✼ ${clockTime(clock, t)}`}
          label={`${tx.manifest.title}'s arrangement, playing`}
          grid={(raw) => grid(clock, raw)}
        />
      </div>
      <Strips r={r} tl={tl} />
      <Where r={r} tl={tl} />
    </div>
  );
}

/** The mixer's stems as FL's compact mixer has them: a narrow strip each, tinted its colour, its number on top, its
 *  name written upward, its meter moving with the playhead (the levels transmit measured). Drawn on one canvas. */
function Strips({ r, tl }: { r: Received; tl: TL }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const shown = useMemo(() => {
    const has = new Set(r.tx.manifest.env.inserts);
    return r.tx.song.inserts.filter((i) => has.has(i.index));
  }, [r]);
  useEffect(() => {
    const c = canvas.current;
    const ctx = c?.getContext?.("2d");
    if (!c || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    let w = 0, h = 0;
    const size = () => {
      w = c.clientWidth;
      h = c.clientHeight;
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    };
    size();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(size) : null;
    ro?.observe(c);
    const shownLv = new Float32Array(shown.length);
    let then = performance.now();
    const draw = () => {
      const s = tl.get();
      const now = performance.now(), dt = (now - then) / 1000;
      then = now;
      const sec = seconds(r.clock, s.t);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const n = shown.length, gap = 2, sw = Math.max(6, (w - gap * (n - 1)) / n);
      ctx.font = "10px ui-monospace, 'Cascadia Mono', Menlo, Consolas, monospace";
      ctx.textBaseline = "middle";
      for (let k = 0; k < n; k++) {
        const ins = shown[k];
        const x = k * (sw + gap);
        const lv = r.meters?.level(ins.index, sec) ?? 0;
        shownLv[k] = s.playing ? fallen(shownLv[k], lv, dt) : shownLv[k];
        ctx.fillStyle = rgb(ins.color, 0.16) ?? "rgba(255,255,255,0.06)";
        ctx.fillRect(x, 0, sw, h);
        // the meter, along the strip's right edge
        const mh = (h - 14) * shownLv[k], mw = Math.max(3, Math.min(6, sw * 0.28));
        ctx.fillStyle = "#b9ff00"; // (lime, as the mixer's own meters: a full one is a loud stem at 0 dBFS, not a clip)
        ctx.fillRect(x + sw - mw - 1, h - mh, mw, mh);
        ctx.fillStyle = "rgba(255,255,255,0.45)";
        ctx.textAlign = "center";
        if (sw >= 14) ctx.fillText(ins.index ? String(ins.index) : "M", x + sw / 2, 7);
        if (sw >= 12) {
          ctx.save();
          ctx.translate(x + (sw - mw) / 2, h - 4);
          ctx.rotate(-Math.PI / 2);
          ctx.textAlign = "left";
          ctx.fillStyle = "rgba(255,255,255,0.62)";
          const most = Math.max(3, Math.floor((h - 20) / 6.1));
          const name = ins.name.length > most ? ins.name.slice(0, most - 1) + "…" : ins.name;
          ctx.fillText(name, 0, 0);
          ctx.restore();
        }
      }
    };
    draw();
    const off = tl.subscribe(draw);
    return () => {
      off();
      ro?.disconnect();
    };
  }, [r, tl, shown]);
  return <canvas ref={canvas} className="monitor-strips" role="img" aria-label={`the mixer: ${shown.length} stems, their meters moving with the song`} />;
}

function Where({ r, tl }: { r: Received; tl: TL }) {
  const t = useTimeline(tl, (s) => Math.floor(s.t / r.clock.beatTicks) * r.clock.beatTicks);
  const playing = useTimeline(tl, (s) => s.playing);
  const bar = Math.floor(t / r.clock.barTicks) + 1;
  return (
    <div className="monitor-where">
      <span className="where">
        bar {barsBeats(r.clock, t)} ✼ {clockTime(r.clock, t)}
      </span>
      <span className="dim">{playing ? "silent here: the meters are the stems', as transmit measured them" : "paused"}</span>
      <a className="listen" href={`/${r.tx.route}?t=${bar}.1`}>
        ▶ hear {r.tx.manifest.title} from bar {bar}
      </a>
    </div>
  );
}
