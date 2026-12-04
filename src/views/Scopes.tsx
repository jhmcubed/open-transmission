import { memo, useEffect, useRef } from "react";
import type { Player, Scopes as Taps } from "../audio/engine";
import { gonio, heat, hzRow, hzText, noteMarks, rowBins, trigger } from "./scope";

const LIME = "185,255,0";
const FONT = "10px ui-monospace, 'Cascadia Mono', Menlo, Consolas, monospace";
const SWEEP = 1024; // the oscilloscope's samples across (23 ms at 44.1 kHz)
const DOTS = 6; // px between the grid's dots

interface Panel {
  box: HTMLDivElement;
  grid: HTMLCanvasElement;
  trace: HTMLCanvasElement;
  w: number; // device pixels
  h: number;
  dpr: number;
}

/** A canvas sized to its box at the device's pixel ratio (its pixels cleared). */
function fit(c: HTMLCanvasElement, w: number, h: number) {
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
}

/** The dot grid every scope stands on, as Wave Candy's LED face. */
function dots(ctx: CanvasRenderingContext2D, p: Panel) {
  const step = DOTS * p.dpr, r = Math.max(1, p.dpr * 0.75);
  ctx.fillStyle = `rgba(${LIME},0.07)`;
  for (let y = step / 2; y < p.h; y += step) for (let x = step / 2; x < p.w; x += step) ctx.fillRect(x, y, r, r);
}

function label(ctx: CanvasRenderingContext2D, p: Panel, text: string, x: number, y: number, align: CanvasTextAlign, alpha = 0.45) {
  ctx.font = FONT.replace("10px", `${10 * p.dpr}px`);
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillStyle = `rgba(255,255,255,${alpha})`;
  ctx.fillText(text, x, y);
}

/** The vectorscope's face: its axes as dashed rays (mono straight up, each side at 45°), the corners named. */
function vectorFace(ctx: CanvasRenderingContext2D, p: Panel) {
  dots(ctx, p);
  const cx = p.w / 2, cy = p.h / 2, R = Math.min(p.w, p.h) * 0.48;
  ctx.lineWidth = p.dpr;
  ctx.setLineDash([4 * p.dpr, 5 * p.dpr]);
  for (const [deg, a] of [[0, 0.22], [45, 0.16], [-45, 0.16], [22.5, 0.08], [-22.5, 0.08], [67.5, 0.06], [-67.5, 0.06]] as const) {
    const t = (deg * Math.PI) / 180;
    ctx.strokeStyle = `rgba(255,255,255,${a})`;
    ctx.beginPath();
    ctx.moveTo(cx - Math.sin(t) * R, cy + Math.cos(t) * R);
    ctx.lineTo(cx + Math.sin(t) * R, cy - Math.cos(t) * R);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  const m = 14 * p.dpr;
  label(ctx, p, "+L", m, m, "left");
  label(ctx, p, "+R", p.w - m, m, "right");
  label(ctx, p, "−R", m, p.h - m, "left");
  label(ctx, p, "−L", p.w - m, p.h - m, "right");
}

/** The spectrogram's side: each C and its frequency, a faint line across at each. */
function spectroFace(ctx: CanvasRenderingContext2D, p: Panel) {
  dots(ctx, p);
  // (a short panel names every other octave, or fewer: labels 14 px apart at least)
  const octave = p.h / Math.log2(1000), every = Math.max(1, Math.ceil((14 * p.dpr) / octave));
  for (const [k, { note, hz }] of noteMarks().entries()) {
    const y = hzRow(hz, p.h);
    if (k % every || y < 6 * p.dpr || y > p.h - 6 * p.dpr) continue;
    ctx.fillStyle = "rgba(255,255,255,0.06)";
    ctx.fillRect(0, Math.round(y), p.w, p.dpr);
    label(ctx, p, `${note} ${hzText(hz)}`, 3 * p.dpr, y, "left", 0.38);
  }
}

function oscFace(ctx: CanvasRenderingContext2D, p: Panel) {
  dots(ctx, p);
  ctx.fillStyle = "rgba(255,255,255,0.1)";
  ctx.fillRect(0, Math.round(p.h / 2), p.w, p.dpr);
}

/**
 * The scopes, as ghillie keeps Wave Candy on his master: a vectorscope (the stereo picture), a spectrogram (the
 * frequencies over the last few seconds, on a log scale so the sub and the bass have room) and an oscilloscope (the
 * wave itself, held still on a rising zero crossing). They read what's heard, the release or the stems as soloed,
 * muted and moved, before the listener's volume. Drawn on canvas while it plays; nothing in React moves.
 */
export const Scopes = memo(function Scopes({ player }: { player: Player }) {
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const panels = [...el.querySelectorAll<HTMLDivElement>(".scope")].map((box) => {
      const [grid, trace] = box.querySelectorAll("canvas");
      return { box, grid, trace, w: 0, h: 0, dpr: 1 } as Panel;
    });
    const [vec, spec, osc] = panels;
    const faces = [vectorFace, spectroFace, oscFace];
    let bins: [number, number][] = [];
    let taps: Taps | null = null;

    const size = () => {
      const dpr = window.devicePixelRatio || 1;
      panels.forEach((p, k) => {
        const r = p.box.getBoundingClientRect();
        const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
        if (w === p.w && h === p.h && dpr === p.dpr) return;
        Object.assign(p, { w, h, dpr });
        fit(p.grid, w, h);
        fit(p.trace, w, h);
        const g = p.grid.getContext("2d");
        if (g) {
          g.clearRect(0, 0, w, h);
          faces[k](g, p);
        }
        if (k === 1 && taps) bins = rowBins(h, taps.sampleRate, taps.mono.fftSize);
      });
    };
    size();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(size) : null;
    ro?.observe(el);

    let raf = 0, L = new Float32Array(0), R = new Float32Array(0), F = new Float32Array(0);
    let column: ImageData | null = null;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      if (!taps) {
        taps = player.scopes?.() ?? null;
        if (!taps) return;
        L = new Float32Array(taps.left.fftSize);
        R = new Float32Array(taps.right.fftSize);
        F = new Float32Array(taps.mono.frequencyBinCount);
        bins = rowBins(spec.h, taps.sampleRate, taps.mono.fftSize);
      }
      taps.left.getFloatTimeDomainData(L);
      taps.right.getFloatTimeDomainData(R);

      // the vectorscope: the newest samples as points, the older ones fading (Wave Candy's persistence)
      const v = vec.trace.getContext("2d");
      if (v) {
        v.globalCompositeOperation = "destination-out";
        v.fillStyle = "rgba(0,0,0,0.28)";
        v.fillRect(0, 0, vec.w, vec.h);
        v.globalCompositeOperation = "source-over";
        v.fillStyle = `rgba(${LIME},0.5)`;
        const cx = vec.w / 2, cy = vec.h / 2, s = (Math.min(vec.w, vec.h) * 0.48) / Math.SQRT2, d = Math.max(1, vec.dpr);
        for (let i = L.length - 1024; i < L.length; i++) {
          const [x, y] = gonio(L[i], R[i]);
          v.fillRect(cx + x * s, cy - y * s, d, d);
        }
      }

      // the spectrogram: everything moves a pixel left, the newest column at the right edge
      const c = spec.trace.getContext("2d");
      if (c && spec.h > 1) {
        taps.mono.getFloatFrequencyData(F);
        const cw = Math.max(1, Math.round(spec.dpr));
        c.globalCompositeOperation = "copy";
        c.drawImage(spec.trace, -cw, 0);
        c.globalCompositeOperation = "source-over";
        if (!column || column.height !== spec.h || column.width !== cw) column = c.createImageData(cw, spec.h);
        const lo = taps.mono.minDecibels, span = taps.mono.maxDecibels - lo, px = column.data;
        for (let y = 0; y < spec.h; y++) {
          const [a, b] = bins[y] ?? [1, 1];
          let db = -Infinity;
          for (let k = a; k <= b; k++) if (F[k] > db) db = F[k];
          const [r, g, bl, al] = heat((db - lo) / span);
          for (let x = 0; x < cw; x++) {
            const o = (y * cw + x) * 4;
            px[o] = r;
            px[o + 1] = g;
            px[o + 2] = bl;
            px[o + 3] = Math.round(al * 255);
          }
        }
        c.putImageData(column, spec.w - cw, 0);
      }

      // the oscilloscope: both sides summed, swept from a rising zero crossing
      const o = osc.trace.getContext("2d");
      if (o) {
        o.clearRect(0, 0, osc.w, osc.h);
        const at = trigger(L, SWEEP), from = at < 0 ? L.length - SWEEP : at, mid = osc.h / 2, amp = osc.h * 0.45;
        o.strokeStyle = `rgba(${LIME},0.85)`;
        o.lineWidth = Math.max(1, osc.dpr);
        o.beginPath();
        for (let i = 0; i < SWEEP; i++) {
          const x = (i / (SWEEP - 1)) * osc.w, y = mid - ((L[from + i] + R[from + i]) / 2) * amp;
          if (i) o.lineTo(x, y);
          else o.moveTo(x, y);
        }
        o.stroke();
      }
    };

    // drawn only while it plays (paused, the last picture stays)
    const run = () => {
      cancelAnimationFrame(raf);
      raf = 0;
      if (player.state === "playing") raf = requestAnimationFrame(frame);
    };
    run();
    const off = player.on(run);
    return () => {
      off();
      cancelAnimationFrame(raf);
      ro?.disconnect();
    };
  }, [player]);

  return (
    <div className="scopes-body" ref={root}>
      {[
        ["vector", "the vectorscope: the stereo picture (mono straight up, the left side up to the left, the right up to the right)"],
        ["spectro", "the spectrogram: the frequencies over the last few seconds, low at the bottom (a log scale, so the bass has room)"],
        ["osc", "the oscilloscope: the wave itself"],
      ].map(([k, title]) => (
        <div key={k} className={`scope ${k}`} title={title} role="img" aria-label={title}>
          <canvas aria-hidden="true" />
          <canvas aria-hidden="true" />
        </div>
      ))}
    </div>
  );
});
