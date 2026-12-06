import { memo, useEffect, useMemo, useRef, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { faderPct, panText, rgb } from "../transmission/model";
import type { Song } from "../transmission/types";
import { FADER_TOP, PAN_FULL, faderDb, type Desk, type Mix } from "../audio/mix";

interface Props {
  song: Song;
  open: number | null;
  onOpen(i: number | null): void;
  metered?: Set<number>;
  /** what's soloed and muted, the inserts S and M are for (a stem at or under them), and those silent under it */
  mix?: Mix;
  mixable?: Set<number>;
  /** the send buses (a reverb's): S plays what's sent to them; they have no M, and their faders move nothing here */
  sends?: Set<number>;
  quiet?: Set<number> | null;
  onMix?(kind: "solo" | "mute", insert: number): void;
  /** the pointer's come to the mixer, or the keys have: S and M may be next */
  onTouch?(): void;
  /** the faders and knobs the listener has moved, and moving one (null: back where it was saved) */
  desk?: Desk;
  onDesk?(insert: number, to: { volume?: number; pan?: number } | null): void;
}

const FADER_PX = 120; // a drag this far moves a fader end to end (ctrl or shift: a tenth as far, FL's fine)
const KNOB_PX = 100; // and a knob

/** A fader or a knob dragged up and down, as FL's are: by how far the pointer moves, not where it is. */
function dragValue(e: ReactPointerEvent<HTMLElement>, from: number, lo: number, hi: number, px: number, set: (v: number) => void) {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const el = e.currentTarget;
  let v = from, y = e.clientY;
  try {
    el.setPointerCapture(e.pointerId);
  } catch {
    // (a pointer the browser no longer has)
  }
  el.classList.add("held");
  const move = (m: PointerEvent) => {
    const fine = m.ctrlKey || m.metaKey || m.shiftKey ? 0.1 : 1;
    v = Math.max(lo, Math.min(hi, v - ((m.clientY - y) / px) * (hi - lo) * fine));
    y = m.clientY;
    set(v);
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
}

/** Up and down on a focused fader or knob (page keys: a bigger step); Home: where it was saved. */
function keyValue(e: ReactKeyboardEvent, v: number, lo: number, hi: number, step: number, set: (v: number) => void, reset: () => void) {
  const by = { ArrowUp: step, ArrowRight: step, ArrowDown: -step, ArrowLeft: -step, PageUp: step * 10, PageDown: -step * 10 }[e.key];
  if (by == null && e.key !== "Home") return;
  e.preventDefault();
  e.stopPropagation(); // (not the page's keys: the playhead stays where it is)
  if (e.key === "Home") reset();
  else set(Math.max(lo, Math.min(hi, v + by!)));
}

/** How the insert opened routes to and from a strip: FL's arrows under the strips. */
type Link = { kind: "to" | "from"; level: number } | null;

/**
 * The mixer as FL draws it: a strip for every insert, side by side in FL's own order, the Master first. A strip shows
 * its name, its meter beside the fader where it was saved, its pan, and the switches: the round one mutes what plays
 * through it (ctrl-click or right-click: solo, as in FL), S solos it. Click a strip to open it (again: closed). With one open, the
 * strips it sends to carry a lime arrow at the foot (its level), and those that send into it a pink one. The meters
 * (`data-meter`) and a stem still arriving (`data-stem`) are drawn by the page, not by React. The faders and the pan
 * knobs move the stems (drag up and down, as FL's; double-click: back where the project saved them): a strip's only
 * when there's a stem at or under it. A gap before a strip is a separator ghillie put there (FL's Group > Separator).
 */
export const Mixer = memo(function Mixer({ song, open, onOpen, metered, mix, mixable, sends, quiet, onMix, onTouch, desk, onDesk }: Props) {
  const strips = useMemo(() => [...song.inserts].sort((a, b) => a.index - b.index), [song]);
  const links = useMemo(() => {
    const m = new Map<number, Link>();
    const ins = song.inserts.find((i) => i.index === open);
    if (!ins) return m;
    for (const r of ins.routes) if (r.to !== ins.index) m.set(r.to, { kind: "to", level: r.level });
    for (const i of song.inserts) {
      const r = i.routes.find((x) => x.to === ins.index);
      if (r && i.index !== ins.index && !m.has(i.index)) m.set(i.index, { kind: "from", level: r.level });
    }
    return m;
  }, [song, open]);

  // the strips scroll sideways: the wheel moves along them, as FL's does (ctrl: the page's own zoom)
  const row = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      if (el.scrollWidth <= el.clientWidth) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 16 : 1);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  // the strip opened, brought into view (from the address, a key, the piano roll)
  useEffect(() => {
    if (open == null) return;
    row.current?.querySelector<HTMLElement>(`li[data-index="${open}"]`)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [open]);

  return (
    // (right-click means solo here, as in FL: the browser's own menu never opens over the mixer, so a near miss of a
    // light doesn't put it in the way)
    <nav className="mixer" aria-label="the mixer" onPointerEnter={onTouch} onFocus={onTouch} onContextMenu={(e) => e.preventDefault()}>
      <ol ref={row} aria-label="inserts, in FL's order">
        {strips.map((i) => {
          const solo = !!mix?.solo.includes(i.index), mute = !!mix?.mute.includes(i.index);
          const link = links.get(i.index);
          const color = rgb(i.color);
          const can = !!onMix && !!mixable?.has(i.index);
          const moved = desk?.get(i.index);
          const volume = moved?.volume ?? i.volume, pan = moved?.pan ?? i.pan;
          const send = !!sends?.has(i.index);
          // (a fader with no stem at or under it moves nothing, nor does a send's: its sound isn't in the stems)
          const turn = !!onDesk && !!mixable?.has(i.index) && !send;
          const setVolume = (v: number) => onDesk?.(i.index, { volume: Math.round(v * 1000) / 1000 });
          const setPan = (p: number) => onDesk?.(i.index, { pan: Math.round(p / 64) * 64 });
          const pick = () => onOpen(open === i.index ? null : i.index); // (the strip opened, clicked again: closed)
          const muteClick = (e: ReactMouseEvent) => {
            e.stopPropagation();
            if (e.ctrlKey || e.metaKey) onMix?.("solo", i.index);
            else onMix?.("mute", i.index);
          };
          return (
            <li
              key={i.index}
              data-index={i.index}
              data-stem={i.stem ? i.index : undefined}
              aria-current={open === i.index ? "true" : undefined}
              className={[open === i.index && "open", quiet?.has(i.index) && "quiet", !i.on && "off", i.index === 0 && "master", link && `link-${link.kind}`, moved && "moved", i.separator && "sep"].filter(Boolean).join(" ") || undefined}
              style={color ? ({ "--c": color } as CSSProperties) : undefined}
            >
              <button
                type="button"
                className="ins"
                onClick={pick}
                title={`${i.index} ${i.name}${i.on ? "" : " (off)"} ✼ fader ${faderPct(volume)} (${faderDb(volume)}) ✼ pan ${panText(pan)}${moved ? ` ✼ saved at ${faderPct(i.volume)}, ${panText(i.pan)}` : ""}${i.stem ? " ✼ a stem of its own" : ""}`}
              >
                <span className="n">{i.index === 0 ? "M" : i.index}</span> <span className="name">{i.name}</span>
                {i.stem && <span className="stem" title="has a stem of its own">✼</span>}
              </button>
              <span
                className="sm"
                // (a right-click anywhere on the switches' row solos, so it needn't land on the light itself)
                onContextMenu={can && !send ? () => onMix?.("solo", i.index) : undefined}
              >
                {can && (
                  <>
                    {send ? (
                      <i className="m none" title={`${i.name} is a send: what it adds isn't in the stems, so muting it changes nothing here`} />
                    ) : (
                    <button
                      type="button"
                      className={`m${mute ? " on" : ""}`}
                      aria-pressed={mute}
                      aria-label={`mute ${i.name}`}
                      title={`mute ${i.name} (ctrl-click or right-click: solo)`}
                      onClick={muteClick}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onMix?.("solo", i.index);
                      }}
                    />
                    )}
                    <button
                      type="button"
                      className={`s${solo ? " on" : ""}`}
                      aria-pressed={solo}
                      aria-label={`solo ${i.name}`}
                      title={send ? `solo what's sent to ${i.name}, as it is: what the send adds isn't in the stems` : `solo ${i.name}`} onClick={() => onMix?.("solo", i.index)}>
                      S
                    </button>
                  </>
                )}
              </span>
              <span
                className={`pan${moved && moved.pan !== i.pan ? " changed" : ""}`}
                {...(turn
                  ? {
                      role: "slider",
                      tabIndex: 0,
                      "aria-label": `${i.name}'s pan`,
                      "aria-valuemin": -100,
                      "aria-valuemax": 100,
                      "aria-valuenow": Math.round((pan / PAN_FULL) * 100),
                      "aria-valuetext": panText(pan),
                      title: `pan ${panText(pan)}: drag up and down (ctrl: fine) ✼ double-click: back to ${panText(i.pan)}`,
                      onPointerDown: (e: ReactPointerEvent<HTMLElement>) => dragValue(e, pan, -PAN_FULL, PAN_FULL, KNOB_PX, setPan),
                      onDoubleClick: (e: ReactMouseEvent) => (e.stopPropagation(), onDesk?.(i.index, { pan: i.pan })),
                      onClick: (e: ReactMouseEvent) => e.stopPropagation(),
                      onKeyDown: (e: ReactKeyboardEvent) => keyValue(e, pan, -PAN_FULL, PAN_FULL, 64, setPan, () => onDesk?.(i.index, { pan: i.pan })),
                    }
                  : { "aria-hidden": true, onClick: pick })}
              >
                <i style={{ transform: `rotate(${Math.max(-1, Math.min(1, pan / PAN_FULL)) * 135}deg)` }} />
              </span>
              <span className="body" onClick={pick}>
                <span className="meter" aria-hidden="true">{metered?.has(i.index) && <i data-meter={i.index} />}</span>
                <span
                  className={`fader${moved && moved.volume !== i.volume ? " changed" : ""}`}
                  {...(turn
                    ? {
                        role: "slider",
                        tabIndex: 0,
                        "aria-label": `${i.name}'s fader`,
                        "aria-valuemin": 0,
                        "aria-valuemax": 125,
                        "aria-valuenow": Math.round(volume * 100),
                        "aria-valuetext": `${faderPct(volume)}, ${faderDb(volume)}`,
                        title: `${faderPct(volume)} (${faderDb(volume)}): drag up and down (ctrl: fine) ✼ double-click: back to ${faderPct(i.volume)}`,
                        onPointerDown: (e: ReactPointerEvent<HTMLElement>) => dragValue(e, volume, 0, FADER_TOP, FADER_PX, setVolume),
                        onDoubleClick: (e: ReactMouseEvent) => (e.stopPropagation(), onDesk?.(i.index, { volume: i.volume })),
                        onClick: (e: ReactMouseEvent) => e.stopPropagation(),
                        onKeyDown: (e: ReactKeyboardEvent) => keyValue(e, volume, 0, FADER_TOP, 0.01, setVolume, () => onDesk?.(i.index, { volume: i.volume })),
                      }
                    : { "aria-hidden": true })}
                >
                  <i style={{ bottom: `${Math.max(0, Math.min(1, volume / FADER_TOP)) * 100}%` }} />
                </span>
              </span>
              <span className="foot" aria-hidden="true" title={link ? (link.kind === "to" ? "the insert opened sends here" : "sends into the insert opened") : undefined}>
                {link ? (link.level === 0 ? "sc" : link.kind === "to" ? "▲" : "▼") : ""}
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
});
