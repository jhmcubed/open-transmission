import { memo } from "react";
import { faderPct, panText, rgb } from "../transmission/model";
import type { Song } from "../transmission/types";
import { faderDb } from "../audio/mix";

const SLOTS = 10; // an FL insert's effect slots

interface Props {
  song: Song;
  index: number;
  notes: number;
  onClose(): void;
  /** the channels with a drum hit, and what plays one */
  hits?: Set<number>;
  onHit?(channel: number): void;
  /** its fader and knob, if the listener has moved them */
  moved?: { volume: number; pan: number };
  /** what automation clips move on it: what (said), the clips, and `key`, where the page writes its value as it plays */
  autos?: { key: string; what: string; slot?: number; text: string; names: string[] }[];
  /** a send bus (a reverb's): its sound isn't in the stems (MixerGraph) */
  send?: boolean;
}

/** An insert opened: what it is, where it sends, its chain in slot order, what's automated on it (each value written by
 *  the page as the song plays, `data-auto`) and the channels that play into it (a drum channel's hit with them, from
 *  ghillie's drum kit). */
export const Insert = memo(function Insert({ song, index, notes, onClose, hits, onHit, moved, autos = [], send = false }: Props) {
  const ins = song.inserts.find((i) => i.index === index);
  if (!ins) return null;
  const names = new Map(song.inserts.map((i) => [i.index, i.name]));
  const chans = song.channels.filter((c) => ins.channels.includes(c.index));
  const mixAuto = new Map(autos.filter((a) => a.what === "mix" && a.slot !== undefined).map((a) => [a.slot!, a.key]));
  return (
    <section className="insert" aria-label={`insert ${ins.index}: ${ins.name}`}>
      <header style={{ borderColor: rgb(ins.color) ?? undefined }}>
        <h2>
          <span className="dim">insert {ins.index} ✼</span> {ins.name}
        </h2>
        <button type="button" className="close" onClick={onClose} aria-label="close the insert">
          ×
        </button>
      </header>
      <p className="facts">
        {ins.on ? "on" : "off (muted)"} ✼ effects {ins.fx ? "on" : "off"} ✼ fader {faderPct(moved?.volume ?? ins.volume)} ({faderDb(moved?.volume ?? ins.volume)}
        {moved && moved.volume !== ins.volume ? `, saved at ${faderPct(ins.volume)}` : ""}) ✼ pan {panText(moved?.pan ?? ins.pan)}
        {moved && moved.pan !== ins.pan ? ` (saved: ${panText(ins.pan)})` : ""}
        {ins.stem ? " ✼ a stem of its own" : " ✼ no stem of its own"}
      </p>
      {send && (
        <p className="facts send-note">
          a send: what it adds (a reverb, say) isn't in the stems, which play without the buses. so S plays what's sent to it, as it
          is, and its M and fader change nothing here.
        </p>
      )}
      {ins.routes.length > 0 && (
        <p className="facts">
          sends to{" "}
          {ins.routes.map((r, k) => (
            <span key={r.to}>
              {k ? ", " : ""}
              {names.get(r.to) ?? `insert ${r.to}`} {r.level === 0 ? "(sidechain only)" : r.level === 1 ? "" : `(${Math.round(r.level * 100)}%)`}
            </span>
          ))}
        </p>
      )}
      <h3>the chain</h3>
      {/* FL's ten slots, in order, the empty ones faint */}
      <ol className="chain">
        {Array.from({ length: Math.max(SLOTS, ...ins.slots.map((s) => s.slot + 1)) }, (_, k) => {
          const s = ins.slots.find((x) => x.slot === k);
          return s ? (
            <li key={k} className={s.on ? "" : "off"}>
              <span className="n">{k + 1}</span> {s.plugin}
              {s.vendor && <span className="dim"> ✼ {s.vendor}</span>}
              {!s.on && <span className="dim"> ✼ off</span>}
              {mixAuto.get(k) ? (
                <span className="dim">
                  {" "}
                  ✼ mix <span className="auto-v" data-auto={mixAuto.get(k)} />
                </span>
              ) : (
                s.mix < 1 && <span className="dim"> ✼ mix {Math.round(s.mix * 100)}%</span>
              )}
            </li>
          ) : (
            <li key={k} className="empty" aria-hidden="true">
              <span className="n">{k + 1}</span>
            </li>
          );
        })}
      </ol>
      {!ins.slots.length && <p className="dim">no effects</p>}
      {autos.length > 0 && (
        <>
          <h3>automated</h3>
          <ul className="autos" aria-label="what the automation clips move">
            {autos.map((a) => (
              <li key={a.key}>
                {a.text} <span className="auto-v" data-auto={a.key} /> <span className="dim">✼ {a.names.join(", ")}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <h3>what plays into it</h3>
      {chans.length ? (
        <ul className="chans">
          {chans.map((c) => (
            <li key={c.index} className={c.on ? "" : "off"}>
              <span className="sw" style={{ background: rgb(c.color) ?? undefined }} /> {c.name}{" "}
              {onHit && hits?.has(c.index) && (
                <button type="button" className="hit" aria-label={`play ${c.name}'s hit`} title="one hit of it, alone, as it leaves this insert (from ghillie's drum kit)" onClick={() => onHit(c.index)}>
                  ▶ hit
                </button>
              )}{" "}
              <span className="dim">
                ✼ {c.kind}
                {c.generator && c.generator !== c.name ? ` ✼ ${c.generator}` : ""}
                {c.vendor ? ` (${c.vendor})` : ""}
                {c.on ? "" : " ✼ off"}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="dim">no channel of its own: only other inserts</p>
      )}
      <p className="dim">{notes ? `${notes} notes in the piano roll, under the arrangement` : "no notes: what plays into it is audio, or other inserts"}</p>
    </section>
  );
});
