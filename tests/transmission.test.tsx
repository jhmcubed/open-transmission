// The page with the made-up song: the mixer's tree, an insert opened (its panel and its piano roll), the address read
// when it opens and kept as it moves, and no React render while the playhead and the pointer move.
import { Profiler } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "../src/App";
import { loadTransmission, MEDIA } from "../src/transmission/load";
import { clockOf } from "../src/transmission/model";
import { readPlace, type Place } from "../src/url";
import { TransmissionView } from "../src/views/Transmission";
import type { EngineState, Player } from "../src/audio/engine";
import { BAR, madeUpFetch, ROUTE } from "./fixture";

const at = (url: string) => history.replaceState(null, "", url);
const open = async (url: string) => {
  at(url);
  render(<App get={madeUpFetch(MEDIA)} />);
  return screen.findByRole("heading", { name: /a made-up song/ });
};

describe("a transmission", () => {
  afterEach(() => at("/"));

  it("draws the mixer as a tree, Master first, each insert under the one it sends to", async () => {
    await open(`/${ROUTE}`);
    const rows = within(screen.getByRole("tree")).getAllByRole("treeitem");
    expect(rows.map((r) => [r.textContent?.replace(/\s+/g, " ").trim(), r.getAttribute("aria-level")])).toEqual([
      ["0 Master", "1"], ["1 drums", "2"], ["2 kick✼ sc", "3"], ["3 snare✼", "3"], ["4 bass✼", "2"], ["5 vox✼", "2"],
    ]);
    expect(screen.getByRole("region", { name: "the arrangement" })).toBeInTheDocument();
    expect(screen.getByText(/open an insert/)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "the piano roll" })).toBeNull();
    expect(document.title).toBe("a made-up song ✼ open transmission");
  });

  it("opens an insert: its chain, what plays into it, its notes in a piano roll; Esc closes it", async () => {
    await open(`/${ROUTE}`);
    fireEvent.click(screen.getByRole("button", { name: /^4 bass/ }));
    const ins = screen.getByRole("region", { name: "insert 4: bass" });
    expect(within(ins).getByText("Fruity Parametric EQ 2")).toBeInTheDocument();
    expect(within(ins).getByText(/^bass/, { selector: "li" })).toHaveTextContent("plugin ✼ 3x Osc");
    expect(ins).toHaveTextContent("16 notes in the piano roll");
    expect(screen.getByRole("region", { name: "the piano roll" })).toHaveTextContent("bass");
    expect(screen.getByRole("treeitem", { selected: true })).toHaveTextContent("bass");

    // the drums bus has no channel of its own and no notes
    fireEvent.click(screen.getByRole("button", { name: /^1 drums/ }));
    expect(screen.getByRole("region", { name: "insert 1: drums" })).toHaveTextContent("no channel of its own");
    expect(screen.queryByRole("region", { name: "the piano roll" })).toBeNull();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("region", { name: /^insert/ })).toBeNull();
    expect(screen.getByText(/open an insert/)).toBeInTheDocument();
  });

  it("opens at the place in its address, and keeps the address with the page", async () => {
    await open(`/${ROUTE}?t=3.2&z=2-5&i=2`);
    expect(screen.getByRole("region", { name: "insert 2: kick" })).toBeInTheDocument();
    expect(document.querySelector(".where")).toHaveTextContent("bar 3.2 ✼ 0:03.86");

    fireEvent.click(screen.getByRole("button", { name: /^4 bass/ }));
    await waitFor(() => expect(location.search).toBe("?t=3.2&z=2-5&i=4"));
    fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });
    expect(document.querySelector(".where")).toHaveTextContent("bar 4 ✼");
    await waitFor(() => expect(location.search).toBe("?t=4.1&z=2-5&i=4"));
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.keyDown(window, { key: "0" }); // the whole song
    await waitFor(() => expect(location.search).toBe("?t=4.1"));
    expect(location.pathname).toBe(`/${ROUTE}`);
  });

  it("says when there's no such transmission, and lists the ones there are", async () => {
    at("/nope");
    render(<App get={madeUpFetch(MEDIA)} />);
    expect(await screen.findByText("no transmission called nope.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "déjà vu" })).toHaveAttribute("href", "/deja-vu");
  });

  it("moves the playhead and the pointer without a React render", async () => {
    const tx = await loadTransmission(ROUTE, MEDIA, madeUpFetch(MEDIA));
    const initial = readPlace(clockOf(tx.song), `/${ROUTE}`, "?i=4");
    const places: Place[] = [];
    let commits = 0;
    render(
      <Profiler id="tx" onRender={() => commits++}>
        <TransmissionView tx={tx} initial={initial} onPlace={(p) => places.push(p)} />
      </Profiler>,
    );
    const overlays = [...document.querySelectorAll<HTMLCanvasElement>(".tl-overlay")];
    expect(overlays).toHaveLength(2); // the arrangement's and the piano roll's
    for (const o of overlays)
      o.getBoundingClientRect = () => ({ left: 0, top: 0, width: 600, height: 100, right: 600, bottom: 100, x: 0, y: 0, toJSON: () => ({}) });
    const where = document.querySelector(".where span")!;
    const mounted = commits;

    act(() => {
      for (let i = 0; i < 300; i++) {
        fireEvent.keyDown(window, { key: i % 64 < 40 ? "ArrowRight" : "ArrowLeft" });
        fireEvent.pointerMove(overlays[i % 2], { clientX: (i * 7) % 600, clientY: 10 });
      }
    });
    expect(commits).toBe(mounted);
    // rounds of 40 beats on (stopping at the song's end, beat 32) and 24 back; the last 40 on, then 4 back: beat 28
    expect(where.textContent).toMatch(/^bar 8 ✼ 0:12\.00/);
    expect(places.at(-1)).toMatchObject({ t: 7 * BAR, insert: 4 });
  });
});

/** A player on the page's own clock: what the view and the driver need, without Web Audio (jsdom has none). */
class FakePlayer implements Player {
  state: EngineState = "idle";
  ended = false;
  loop: [number, number] | null = null;
  calls: string[] = [];
  private song = 0;
  private t0 = 0;
  private subs = new Set<() => void>();
  position() {
    return this.state === "idle" ? null : this.song + (performance.now() - this.t0) / 1000;
  }
  play(s: number) {
    this.calls.push(`play ${s.toFixed(3)}`);
    [this.song, this.t0, this.state] = [s, performance.now(), "playing"];
    this.subs.forEach((f) => f());
  }
  pause() {
    this.calls.push("pause");
    this.state = "idle";
    this.subs.forEach((f) => f());
  }
  seek(s: number) {
    this.calls.push(`seek ${s.toFixed(3)}`);
    [this.song, this.t0] = [s, performance.now()];
  }
  volume = 1;
  setVolume(g: number) {
    this.volume = g;
  }
  setLoop(l: [number, number] | null) {
    this.loop = l;
    this.calls.push(`loop ${l ? l.map((x) => x.toFixed(3)).join("-") : "off"}`);
  }
  on(fn: () => void) {
    this.subs.add(fn);
    return () => void this.subs.delete(fn);
  }
  dispose() {}
}

describe("playing", () => {
  const real = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = real;
  });
  const wait = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

  it("follows the player's clock without a React render, and moves the meters", async () => {
    globalThis.fetch = madeUpFetch(MEDIA);
    const tx = await loadTransmission(ROUTE, MEDIA, madeUpFetch(MEDIA));
    const clock = clockOf(tx.song);
    const player = new FakePlayer();
    const places: Place[] = [];
    let commits = 0;
    render(
      <Profiler id="tx" onRender={() => commits++}>
        <TransmissionView tx={tx} initial={readPlace(clock, `/${ROUTE}`, "?t=2.1")} onPlace={(p) => places.push(p)} player={player} />
      </Profiler>,
    );
    const where = document.querySelector(".where span:not(.dim)")!;
    expect(screen.getByRole("button", { name: "play" })).toBeInTheDocument();

    const placed = places.length;
    fireEvent.keyDown(window, { key: " " });
    expect(player.calls.filter((c) => !c.startsWith("loop"))).toEqual([`play ${(BAR * clock.unitMs / 1000).toFixed(3)}`]);
    expect(screen.getByRole("button", { name: "pause" })).toBeInTheDocument();
    await wait(300); // (the meters' file and the waveforms arrive, and the lanes draw them once)
    const playing = commits;
    const before = where.textContent;
    await wait(400);
    expect(commits).toBe(playing); // a quarter of a second of frames, and no render
    expect(where.textContent).not.toBe(before);
    const t = (window as unknown as { transmission: { tl: { get(): { t: number; playing: boolean } } } }).transmission.tl.get();
    expect(t.playing).toBe(true);
    expect(t.t).toBeGreaterThan(BAR + 0.3 / (clock.unitMs / 1000));
    const meters = [...document.querySelectorAll<HTMLElement>(".mixer [data-meter]")];
    expect(meters).toHaveLength(4);
    expect(meters.every((m) => /scaleX\(0\.\d+\)/.test(m.style.transform))).toBe(true);
    expect(places.length).toBe(placed); // the address waits while it plays

    // a seek while it plays moves the sound and doesn't stop it
    fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });
    expect(player.calls.at(-1)).toBe(`seek ${(2 * BAR * clock.unitMs / 1000).toFixed(3)}`);
    expect(player.state).toBe("playing");

    fireEvent.keyDown(window, { key: " " });
    expect(player.calls.at(-1)).toBe("pause");
    expect(screen.getByRole("button", { name: "play" })).toBeInTheDocument();
    expect(meters.every((m) => m.style.transform === "scaleX(0)")).toBe(true);
    await wait(10);
    expect(places.at(-1)!.t).toBeGreaterThanOrEqual(2 * BAR);
  });

  it("stops the sound while a press on the playlist holds the playhead, and plays on from where it's let go", async () => {
    const tx = await loadTransmission(ROUTE, MEDIA, madeUpFetch(MEDIA));
    const clock = clockOf(tx.song);
    const player = new FakePlayer();
    render(<TransmissionView tx={tx} initial={readPlace(clock, `/${ROUTE}`, "")} player={player} />);
    const o = document.querySelector<HTMLCanvasElement>(".arrangement .tl-overlay")!;
    o.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 100, right: 800, bottom: 100, x: 0, y: 0, toJSON: () => ({}) });
    Object.assign(o, { setPointerCapture() {}, releasePointerCapture() {}, hasPointerCapture: () => true }); // (jsdom has none)
    fireEvent.keyDown(window, { key: " " });
    expect(player.state).toBe("playing");
    const tl = (window as unknown as { transmission: { tl: { get(): { t: number; playing: boolean } } } }).transmission.tl;
    fireEvent.pointerDown(o, { clientX: 400, clientY: 10, pointerId: 1 });
    expect(player.state).toBe("idle"); // held: silent
    fireEvent.pointerMove(o, { clientX: 600, clientY: 10, pointerId: 1 });
    fireEvent.pointerUp(o, { clientX: 600, clientY: 10, pointerId: 1 });
    const t = tl.get().t;
    expect(t).toBeGreaterThan(clock.length / 2);
    expect(player.calls.filter((c) => !c.startsWith("loop"))).toEqual(["play 0.000", "pause", `play ${((t * clock.unitMs) / 1000).toFixed(3)}`]);
    expect(tl.get().playing).toBe(true);
    // a pause from the keys stays a pause
    fireEvent.keyDown(window, { key: " " });
    fireEvent.pointerUp(o, { clientX: 600, clientY: 10, pointerId: 1 });
    expect(player.state).toBe("idle");
  });

  it("turns the volume up to the release as released, without a render, and keeps it for the next visit", async () => {
    const tx = await loadTransmission(ROUTE, MEDIA, madeUpFetch(MEDIA));
    tx.manifest.gains.release = 0.5; // (the release played 6 dB down: the output makes it up at the top)
    const clock = clockOf(tx.song);
    const player = new FakePlayer();
    let commits = 0;
    const view = render(
      <Profiler id="tx" onRender={() => commits++}>
        <TransmissionView tx={tx} initial={readPlace(clock, `/${ROUTE}`, "")} player={player} />
      </Profiler>,
    );
    try {
      const slider = screen.getByRole("slider", { name: /volume/ });
      expect(slider).toHaveValue("0");
      expect(player.volume).toBeCloseTo(2, 6);
      expect(document.querySelector(".volume")).toHaveTextContent("as released");
      const mounted = commits;
      fireEvent.change(slider, { target: { value: "-12" } });
      expect(player.volume).toBeCloseTo(2 * 10 ** (-12 / 20), 6);
      expect(document.querySelector(".volume")).toHaveTextContent("−12.0 dB");
      expect(commits).toBe(mounted);
      view.unmount();
      // the next visit
      const again = new FakePlayer();
      render(<TransmissionView tx={tx} initial={readPlace(clock, `/${ROUTE}`, "")} player={again} />);
      expect(screen.getByRole("slider", { name: /volume/ })).toHaveValue("-12");
      expect(again.volume).toBeCloseTo(2 * 10 ** (-12 / 20), 6);
    } finally {
      localStorage.clear();
    }
  });

  it("loops the selection in whole bars, and keeps the loop in the place", async () => {
    const tx = await loadTransmission(ROUTE, MEDIA, madeUpFetch(MEDIA));
    const clock = clockOf(tx.song);
    const player = new FakePlayer();
    const places: Place[] = [];
    render(<TransmissionView tx={tx} initial={readPlace(clock, `/${ROUTE}`, "")} onPlace={(p) => places.push(p)} player={player} />);
    const tl = (window as unknown as { transmission: { tl: { set(p: object): void; get(): { sel: [number, number] | null } } } }).transmission.tl;
    act(() => tl.set({ sel: [BAR + 10, 2 * BAR + 100] }));
    fireEvent.keyDown(window, { key: "l" });
    const sec = (x: number) => ((x * clock.unitMs) / 1000).toFixed(3);
    expect(player.calls.at(-1)).toBe(`loop ${sec(BAR)}-${sec(3 * BAR)}`);
    expect(tl.get().sel).toEqual([BAR, 3 * BAR]);
    expect(places.at(-1)!.loop).toEqual([BAR, 3 * BAR]);
    expect(document.querySelector(".where")).toHaveTextContent("looping bars 2–3");
    fireEvent.keyDown(window, { key: "l" });
    expect(player.calls.at(-1)).toBe("loop off");
    expect(places.at(-1)!.loop).toBeNull();
    expect(tl.get().sel).toBeNull(); // (and its band goes)
  });
});
