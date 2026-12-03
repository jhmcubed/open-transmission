import { memo, useMemo } from "react";
import { mixerTree, rgb, treeRows } from "../transmission/model";
import type { Song } from "../transmission/types";

/** The mixer as a tree, Master first, each insert under the one it sends its sound to. A row opens its insert. The
 *  meters (`data-meter`) are drawn by the page from the store, not by React. */
export const Mixer = memo(function Mixer({ song, open, onOpen, metered }: { song: Song; open: number | null; onOpen(i: number | null): void; metered?: Set<number> }) {
  const rows = useMemo(() => treeRows(mixerTree(song)), [song]);
  const names = useMemo(() => new Map(song.inserts.map((i) => [i.index, i.name])), [song]);
  return (
    <nav className="mixer" aria-label="the mixer">
      <h2>
        the mixer <span className="dim">✼ {song.inserts.length} inserts, {song.inserts.filter((i) => i.stem).length} with a stem</span>
      </h2>
      <ul role="tree" aria-label="inserts, as the sound runs">
        {rows.map(({ insert: i, depth, also }) => (
          <li key={i.index} role="treeitem" aria-level={depth + 1} aria-selected={open === i.index}>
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
          </li>
        ))}
      </ul>
    </nav>
  );
});
