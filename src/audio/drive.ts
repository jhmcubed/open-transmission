// The audio clock driving the timeline's store: while it plays, every frame sets the playhead to the song time being
// heard (and keeps it in view). The store's own clock isn't used. A seek in the store (an arrow, Home) moves the sound.
// A press on the timeline pauses the store (the package's way): the sound stops while the playhead is held, and plays
// on from wherever it's let go, as a player does.
import type { Timeline } from "@jhmcubed/timeline/store";
import type { Player } from "./engine";

export interface Driver {
  toggle(): void;
  dispose(): void;
}

/** `tick`: a timeline unit's length in seconds. */
export function drive(tl: Timeline, player: Player, tick: number): Driver {
  let raf = 0;
  let written = tl.get().t;
  const frame = () => {
    raf = requestAnimationFrame(frame);
    if (player.state === "idle") return;
    const sec = player.position();
    if (sec == null) return;
    const t = Math.min(tl.length, sec / tick);
    written = t;
    const s = tl.get();
    const span = s.to - s.from;
    // (the view follows a playing playhead, as the store's own clock does)
    if (player.state === "playing" && (t > s.to - span * 0.05 || t < s.from)) tl.set({ t, from: t - span * 0.1, to: t - span * 0.1 + span });
    else if (t !== s.t) tl.set({ t });
  };
  const offPlayer = player.on(() => {
    const s = tl.get();
    if (player.state === "idle" && s.playing) {
      written = player.ended ? tl.length : Math.round(s.t);
      tl.set({ playing: false, t: written });
    } else if (player.state !== "idle" && !s.playing) tl.set({ playing: true });
  });
  let pressed = false, resume = false;
  const press = () => void (pressed = true);
  const release = () => {
    pressed = false;
    if (!resume) return;
    resume = false;
    if (player.state !== "idle") return;
    written = tl.get().t;
    player.play(written * tick);
  };
  window.addEventListener("pointerdown", press, true);
  window.addEventListener("pointerup", release, true);
  window.addEventListener("pointercancel", release, true);
  const offStore = tl.subscribe(() => {
    if (player.state === "idle") return;
    const s = tl.get();
    if (!s.playing) {
      resume = pressed;
      return player.pause();
    }
    if (Math.abs(s.t - written) > 0.5) {
      written = s.t;
      player.seek(s.t * tick);
    }
  });
  raf = requestAnimationFrame(frame);
  return {
    toggle() {
      resume = false;
      if (player.state !== "idle") return player.pause();
      const s = tl.get();
      written = s.t >= tl.length - 1 ? 0 : s.t;
      if (written !== s.t) tl.set({ t: written });
      player.play(written * tick);
    },
    dispose() {
      cancelAnimationFrame(raf);
      offPlayer();
      offStore();
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", release, true);
    },
  };
}
