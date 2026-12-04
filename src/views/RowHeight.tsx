import { memo, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";

export const ROW_MIN = 18; // px: a row too short for its clips' names (they're left out under 22)
export const ROW_MAX = 96;
export const ROW_DEFAULT = 30;
const DRAG_PX = 120; // a drag this far goes from the shortest rows to the tallest

/**
 * FL's track height handle, at the top right of its playlist: a small box with a bar as tall as the rows are, dragged
 * up to make every row taller and down to make them shorter (ctrl or shift: finer). Double-click, or Home: back to
 * the default. The arrow keys step it.
 */
export const RowHeight = memo(function RowHeight({ value, onChange }: { value: number; onChange(px: number): void }) {
  const clamp = (v: number) => Math.round(Math.max(ROW_MIN, Math.min(ROW_MAX, v)));
  const down = (e: ReactPointerEvent<HTMLSpanElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    let v = value, y = e.clientY;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // (a pointer the browser no longer has)
    }
    el.classList.add("held");
    const move = (m: PointerEvent) => {
      const fine = m.ctrlKey || m.metaKey || m.shiftKey ? 0.1 : 1;
      v = Math.max(ROW_MIN, Math.min(ROW_MAX, v - ((m.clientY - y) / DRAG_PX) * (ROW_MAX - ROW_MIN) * fine));
      y = m.clientY;
      onChange(clamp(v));
    };
    const up = () => {
      el.classList.remove("held");
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };
  const key = (e: ReactKeyboardEvent) => {
    const by = { ArrowUp: 2, ArrowRight: 2, ArrowDown: -2, ArrowLeft: -2, PageUp: 12, PageDown: -12 }[e.key];
    if (by == null && e.key !== "Home") return;
    e.preventDefault();
    e.stopPropagation(); // (not the page's keys)
    onChange(e.key === "Home" ? ROW_DEFAULT : clamp(value + by!));
  };
  const share = (value - ROW_MIN) / (ROW_MAX - ROW_MIN);
  return (
    <span
      className="rows"
      role="slider"
      tabIndex={0}
      aria-label="the playlist's track height"
      aria-valuemin={ROW_MIN}
      aria-valuemax={ROW_MAX}
      aria-valuenow={value}
      aria-valuetext={`${value} px`}
      title={`track height ${value} px: drag up and down (ctrl: fine) ✼ double-click: back to ${ROW_DEFAULT} px`}
      onPointerDown={down}
      onKeyDown={key}
      onDoubleClick={() => onChange(ROW_DEFAULT)}
    >
      <i style={{ height: `${Math.max(1, Math.round(1 + share * 11))}px` }} />
    </span>
  );
});
