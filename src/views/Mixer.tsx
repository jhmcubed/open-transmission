import { memo, useEffect, useMemo, useRef, type CSSProperties, type MouseEvent as ReactMouseEvent } from "react";
import { faderPct, panText, rgb } from "../transmission/model";
import type { Song } from "../transmission/types";
import type { Mix } from "../audio/mix";

interface Props {
  song: Song;
  open: number | null;
  onOpen(i: number | null): void;
  metered?: Set<number>;
  /** what's soloed and muted, the inserts S and M are for (a stem at or under them), and those silent under it */
  mix?: Mix;
  mixable?: Set<number>;
  quiet?: Set<number> | null;
  onMix?(kind: "solo" | "mute", insert: number): void;
  /** the pointer's come to the mixer, or the keys have: S and M may be next */
  onTouch?(): void;
}

const FADER_TOP = 1.25; // FL's fader runs to 16,000 over 12,800: 125%
const PAN_FULL = 6400; // FL's pan as saved, at full left or right

/** How the insert opened routes to and from a strip: FL's arrows under the strips. */
type Link = { kind: "to" | "from"; level: number } | null;

/**
 * The mixer as FL draws it: a strip for every insert, side by side in FL's own order, the Master first. A strip shows
 * its name, its meter beside the fader where it was saved, its pan, and the switches: the round one mutes what plays
 * through it (ctrl-click or right-click: solo, as in FL), S solos it. Click a strip to open it. With one open, the
 * strips it sends to carry a lime arrow at the foot (its level), and those that send into it a pink one. The meters
 * (`data-meter`) and a stem still arriving (`data-stem`) are drawn by the page, not by React.
 */
export const Mixer = memo(function Mixer({ song, open, onOpen, metered, mix, mixable, quiet, onMix, onTouch }: Props) {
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
    <nav className="mixer" aria-label="the mixer" onPointerEnter={onTouch} onFocus={onTouch}>
      <ol ref={row} aria-label="inserts, in FL's order">
        {strips.map((i) => {
          const solo = !!mix?.solo.includes(i.index), mute = !!mix?.mute.includes(i.index);
          const link = links.get(i.index);
          const color = rgb(i.color);
          const can = !!onMix && !!mixable?.has(i.index);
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
              className={[open === i.index && "open", quiet?.has(i.index) && "quiet", !i.on && "off", i.index === 0 && "master", link && `link-${link.kind}`].filter(Boolean).join(" ") || undefined}
              style={color ? ({ "--c": color } as CSSProperties) : undefined}
            >
              <button
                type="button"
                className="ins"
                onClick={() => onOpen(i.index)}
                title={`${i.index} ${i.name}${i.on ? "" : " (off)"} ✼ fader ${faderPct(i.volume)} ✼ pan ${panText(i.pan)}${i.stem ? " ✼ a stem of its own" : ""}`}
              >
                <span className="n">{i.index === 0 ? "M" : i.index}</span> <span className="name">{i.name}</span>
                {i.stem && <span className="stem" title="has a stem of its own">✼</span>}
              </button>
              <span className="sm">
                {can && (
                  <>
                    <button
                      type="button"
                      className={`m${mute ? " on" : ""}`}
                      aria-pressed={mute}
                      aria-label={`mute ${i.name}`}
                      title={`mute ${i.name} (ctrl-click or right-click: solo)`}
                      onClick={muteClick}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        onMix?.("solo", i.index);
                      }}
                    />
                    <button type="button" className={`s${solo ? " on" : ""}`} aria-pressed={solo} aria-label={`solo ${i.name}`} title={`solo ${i.name}`} onClick={() => onMix?.("solo", i.index)}>
                      S
                    </button>
                  </>
                )}
              </span>
              <span className="pan" aria-hidden="true" onClick={() => onOpen(i.index)}>
                <i style={{ transform: `rotate(${Math.max(-1, Math.min(1, i.pan / PAN_FULL)) * 135}deg)` }} />
              </span>
              <span className="body" aria-hidden="true" onClick={() => onOpen(i.index)}>
                <span className="meter">{metered?.has(i.index) && <i data-meter={i.index} />}</span>
                <span className="fader">
                  <i style={{ bottom: `${Math.max(0, Math.min(1, i.volume / FADER_TOP)) * 100}%` }} />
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
