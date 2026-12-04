import { memo, useEffect, useRef } from "react";
import type { Timeline } from "@jhmcubed/timeline/store";

const EDGE = 6; // px: a press this near the thumb's end drags that end (a zoom), as FL's scroll bar's handles do

/**
 * FL's scroll bar over the playlist: the whole song end to end, the stretch in view as a thumb. Drag the thumb to move
 * along, drag either end of it to zoom, press beside it to bring that place into view, double-click to see it all. The
 * playhead's tick runs along it. Drawn from the store, never by React.
 */
export const Overview = memo(function Overview({ tl }: { tl: Timeline }) {
  const bar = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const len = tl.length;

  useEffect(() => {
    const draw = () => {
      const { from, to, t } = tl.get();
      if (thumb.current) {
        thumb.current.style.left = `${(from / len) * 100}%`;
        thumb.current.style.width = `${((to - from) / len) * 100}%`;
      }
      if (head.current) head.current.style.left = `${(t / len) * 100}%`;
    };
    draw();
    return tl.subscribe(draw);
  }, [tl, len]);

  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    let drag: null | { id: number; kind: "move"; grab: number } | { id: number; kind: "from" | "to" } = null;
    const unitAt = (clientX: number) => {
      const r = el.getBoundingClientRect();
      return ((clientX - r.left) / Math.max(1, r.width)) * len;
    };
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const { from, to } = tl.get();
      const a = r.left + (from / len) * r.width, b = r.left + (to / len) * r.width;
      const u = unitAt(e.clientX);
      if (Math.abs(e.clientX - a) <= EDGE && e.clientX < (a + b) / 2) drag = { id: e.pointerId, kind: "from" };
      else if (Math.abs(e.clientX - b) <= EDGE) drag = { id: e.pointerId, kind: "to" };
      else if (e.clientX > a && e.clientX < b) drag = { id: e.pointerId, kind: "move", grab: u - from };
      else {
        // beside the thumb: that place to the middle of the view, then held as a drag
        const span = to - from;
        tl.set({ from: u - span / 2, to: u + span / 2 });
        drag = { id: e.pointerId, kind: "move", grab: u - tl.get().from };
      }
      el.setPointerCapture?.(e.pointerId);
      el.classList.add("held");
    };
    const move = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const u = Math.max(0, Math.min(len, unitAt(e.clientX)));
      const { from, to } = tl.get();
      if (drag.kind === "move") {
        const span = to - from;
        tl.set({ from: u - drag.grab, to: u - drag.grab + span });
      } else if (drag.kind === "from") tl.set({ from: Math.min(u, to - 1) });
      else tl.set({ to: Math.max(u, from + 1) });
    };
    const up = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      drag = null;
      if (el.hasPointerCapture?.(e.pointerId)) el.releasePointerCapture(e.pointerId);
      el.classList.remove("held");
    };
    const all = () => tl.set({ from: 0, to: len });
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("dblclick", all);
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      el.removeEventListener("dblclick", all);
    };
  }, [tl, len]);

  return (
    <div className="overview" ref={bar} title="the whole song: drag the bar to move along, its ends to zoom; double-click: all of it">
      <div className="thumb" ref={thumb}>
        <i />
        <i />
      </div>
      <div className="head" ref={head} />
    </div>
  );
});
