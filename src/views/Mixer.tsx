import { memo, useMemo } from "react";
import { mixerTree, rgb, treeRows } from "../transmission/model";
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

/** The mixer as a tree, Master first, each insert under the one it sends its sound to. A row opens its insert; S and M
 *  solo and mute what plays through it. The meters (`data-meter`) and a stem still arriving (`data-stem`) are drawn by
 *  the page, not by React. */
export const Mixer = memo(function Mixer({ song, open, onOpen, metered, mix, mixable, quiet, onMix, onTouch }: Props) {
  const rows = useMemo(() => treeRows(mixerTree(song)), [song]);
  const names = useMemo(() => new Map(song.inserts.map((i) => [i.index, i.name])), [song]);
  return (
    <nav className="mixer" aria-label="the mixer" onPointerEnter={onTouch} onFocus={onTouch}>
      <h2>
        the mixer <span className="dim">✼ {song.inserts.length} inserts, {song.inserts.filter((i) => i.stem).length} with a stem{onMix && " ✼ S solo, M mute"}</span>
      </h2>
      <ul role="tree" aria-label="inserts, as the sound runs">
        {rows.map(({ insert: i, depth, also }) => {
          const solo = !!mix?.solo.includes(i.index), mute = !!mix?.mute.includes(i.index);
          return (
            <li key={i.index} role="treeitem" aria-level={depth + 1} aria-selected={open === i.index} className={quiet?.has(i.index) ? "quiet" : undefined} data-stem={i.stem ? i.index : undefined}>
              <button
                type="button"
                className={`ins${open === i.index ? " open" : ""}${i.on ? "" : " off"}`}
                style={{ paddingLeft: 6 + depth * 14, boxShadow: rgb(i.color) ? `inset 3px 0 0 ${rgb(i.color)}` : undefined }}
                onClick={() => onOpen(open === i.index ? null : i.index)}
                title={also.length ? `also sends to ${also.map((r) => `${names.get(r.to) ?? r.to}${r.level === 0 ? " (sidechain)" : ""}`).join(", ")}` : undefined}
              >
                <span className="n">{i.index}</span> <span className="name">{i.name}</span>
                {i.stem && <span className="stem" title="has a stem of its own">✼</span>}
                {!i.on && <span className="dim"> off</span>}
                {also.some((r) => r.level === 0) && <span className="dim"> sc</span>}
                {metered?.has(i.index) && (
                  <span className="meter" aria-hidden="true">
                    <i data-meter={i.index} />
                  </span>
                )}
              </button>
              {onMix && (
                <span className="sm">
                  {mixable?.has(i.index) && (
                    <>
                      <button type="button" className={`s${solo ? " on" : ""}`} aria-pressed={solo} aria-label={`solo ${i.name}`} title={`solo ${i.name}`} onClick={() => onMix("solo", i.index)}>
                        S
                      </button>
                      <button type="button" className={`m${mute ? " on" : ""}`} aria-pressed={mute} aria-label={`mute ${i.name}`} title={`mute ${i.name}`} onClick={() => onMix("mute", i.index)}>
                        M
                      </button>
                    </>
                  )}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
});
