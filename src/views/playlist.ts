import { useEffect, type RefObject } from "react";
import type { Timeline } from "@jhmcubed/timeline/store";

/**
 * FL's mouse on a timeline's scrolling box (the playlist, the piano roll): the wheel scrolls the tracks up and down,
 * ctrl-wheel (a trackpad's pinch too) zooms around the pointer, shift-wheel (or a sideways swipe) moves along the song,
 * and the middle button drags the view both ways at once. The timeline package's own wheel zooms, as Debrief wants:
 * it's stopped here, on the way down, before it reaches the package's canvas. `shown`: whether the box is on the page
 * (it's found again each time it comes back).
 */
export function useFlMouse(ref: RefObject<HTMLElement | null>, tl: Timeline, shown = true): void {
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    // the lanes' canvas: where a pointer's time is read, and how wide the song in view is drawn
    const lanes = () => box.querySelector<HTMLCanvasElement>(".tl-overlay")?.getBoundingClientRect() ?? null;
    const scale = (e: WheelEvent) => (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? box.clientHeight : 1);

    const wheel = (e: WheelEvent) => {
      e.stopPropagation();
      const r = lanes();
      if (!r || r.width <= 0) return;
      const { from, to } = tl.get();
      const span = to - from;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault(); // (not the browser's own zoom)
        const x = Math.max(0, Math.min(r.width, e.clientX - r.left));
        tl.zoom(Math.pow(1.0015, e.deltaY * scale(e)), from + (x / r.width) * span);
        return;
      }
      const along = e.shiftKey ? e.deltaX || e.deltaY : Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : 0;
      if (along) {
        e.preventDefault();
        tl.pan(((along * scale(e)) / r.width) * span);
      }
      // (otherwise the browser scrolls the tracks, as FL's wheel does)
    };

    let drag: { id: number; x: number; y: number } | null = null;
    const down = (e: PointerEvent) => {
      if (e.button !== 1) return;
      e.preventDefault();
      e.stopPropagation();
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      try {
        box.setPointerCapture(e.pointerId);
      } catch {
        // (a pointer the browser no longer has: the drag goes on while it's over the box)
      }
      box.classList.add("panning");
    };
    const move = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const r = lanes();
      const { from, to } = tl.get();
      if (r && r.width > 0) tl.pan((-(e.clientX - drag.x) / r.width) * (to - from));
      box.scrollTop -= e.clientY - drag.y;
      drag.x = e.clientX;
      drag.y = e.clientY;
    };
    const up = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      drag = null;
      if (box.hasPointerCapture?.(e.pointerId)) box.releasePointerCapture(e.pointerId);
      box.classList.remove("panning");
    };
    // (the middle button's own autoscroll, and its paste on Linux, kept out)
    const mouse = (e: MouseEvent) => e.button === 1 && e.preventDefault();

    box.addEventListener("wheel", wheel, { capture: true, passive: false });
    box.addEventListener("pointerdown", down, { capture: true });
    box.addEventListener("pointermove", move);
    box.addEventListener("pointerup", up);
    box.addEventListener("pointercancel", up);
    box.addEventListener("mousedown", mouse, { capture: true });
    box.addEventListener("auxclick", mouse, { capture: true });
    return () => {
      box.removeEventListener("wheel", wheel, { capture: true });
      box.removeEventListener("pointerdown", down, { capture: true });
      box.removeEventListener("pointermove", move);
      box.removeEventListener("pointerup", up);
      box.removeEventListener("pointercancel", up);
      box.removeEventListener("mousedown", mouse, { capture: true });
      box.removeEventListener("auxclick", mouse, { capture: true });
    };
  }, [ref, tl, shown]); // (shown: the box comes and goes, F5 and F7, an insert opened)
}

/**
 * The timeline package's readout under the pointer, kept inside what's shown of a scrolling box. The package puts it
 * just below and right of the pointer, inside the box's content: near the box's bottom it hung past the last track and
 * stretched what the box scrolls, and scrolling into that space moved it again, so the scrollbar jumped. Here it goes
 * above the pointer when there's no room below, and left when there's none to the right; never taller than what's shown. (The package's own move has
 * written it by now: this hears the move after it, on the way up.)
 */
export function useTipInside(ref: RefObject<HTMLElement | null>, shown = true): void {
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const move = (e: PointerEvent) => {
      const tip = box.querySelector<HTMLElement>(".tl-tip");
      const tl = tip?.offsetParent;
      if (!tip || tip.hidden || !tl) return;
      // (what's shown of the box: inside its border and scrollbars)
      const t = tl.getBoundingClientRect(), b = box.getBoundingClientRect();
      const inTop = b.top + box.clientTop, inLeft = b.left + box.clientLeft;
      const top = Math.max(inTop, t.top) - t.top, bottom = Math.min(inTop + box.clientHeight, t.bottom) - t.top;
      const right = Math.min(inLeft + box.clientWidth, t.right) - t.left;
      tip.style.maxHeight = `${Math.max(0, bottom - top)}px`; // (a tip taller than what's shown loses its last lines)
      const h = tip.offsetHeight, w = tip.offsetWidth;
      const y = e.clientY - t.top, x = parseFloat(tip.style.left) || 0;
      if (y + 14 + h > bottom) tip.style.top = `${Math.max(top, y - 14 - h)}px`;
      if (x + w > right) tip.style.left = `${Math.max(0, right - w)}px`;
    };
    box.addEventListener("pointermove", move);
    return () => box.removeEventListener("pointermove", move);
  }, [ref, shown]);
}
