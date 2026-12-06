// The page with the made-up song: the mixer's strips, an insert opened (its panel and its piano roll), the address read
// when it opens and kept as it moves, no React render while the playhead and the pointer move, and solo and mute.
import { Profiler } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "../src/App";
import { loadTransmission, MEDIA } from "../src/transmission/load";
import { clockOf } from "../src/transmission/model";
import { readPlace, type Place } from "../src/url";
import { TransmissionView } from "../src/views/Transmission";
import type { EngineState, Heard, Player, StemState } from "../src/audio/engine";
import { BAR, madeUpFetch, ROUTE } from "./fixture";

const at = (url: string) => history.replaceState(null, "", url);
const open = async (url: string) => {
  at(url);
  render(<App get={madeUpFetch(MEDIA)} />);
  return screen.findByRole("heading", { name: /a made-up song/ });
};

describe("a transmission", () => {
  afterEach(() => at("/"));

  it("draws the mixer as FL does, a strip for every insert in FL's order, the Master first", async () => {
    await open(`/${ROUTE}`);
    const strips = within(screen.getByRole("list", { name: "inserts, in FL's order" })).getAllByRole("listitem");
    expect(strips.map((r) => r.querySelector(".ins")!.textContent?.replace(/\s+/g, " ").trim())).toEqual(["M Master", "1 drums", "2 kick✼", "3 snare✼", "4 bass✼", "5 vox✼"]);
    // the switches on every strip with a stem at or under it (all of them here), and a fader and a pan
    expect(strips.map((r) => r.querySelectorAll(".sm button").length)).toEqual([2, 2, 2, 2, 2, 2]);
    expect(strips.every((r) => r.querySelector(".fader i") && r.querySelector(".pan i"))).toBe(true);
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
    expect(document.querySelector(".mixer li[aria-current]")).toHaveTextContent("bass");
    // FL's arrows under the strips: the bass sends to the Master (lime, at its foot), and the kick into it as a sidechain
    const linked = (k: string) => [...document.querySelectorAll(`.mixer li.link-${k}`)].map((l) => `${l.getAttribute("data-index")} ${l.querySelector(".foot")!.textContent}`);
    expect(linked("to")).toEqual(["0 ▲"]);
    expect(linked("from")).toEqual(["2 sc"]);

    // the drums bus has no channel of its own and no notes
    fireEvent.click(screen.getByRole("button", { name: /^1 drums/ }));
    expect(screen.getByRole("region", { name: "insert 1: drums" })).toHaveTextContent("no channel of its own");
    expect(screen.queryByRole("region", { name: "the piano roll" })).toBeNull();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("region", { name: /^insert/ })).toBeNull();
    expect(screen.getByText(/open an insert/)).toBeInTheDocument();

    // its strip clicked again closes it, and so does the playlist's "lit" button: every clip lit again
    fireEvent.click(screen.getByRole("button", { name: /^4 bass/ }));
    expect(screen.getByRole("button", { name: /lit: bass/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^4 bass/ }));
    expect(screen.queryByRole("region", { name: /^insert/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /lit:/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^2 kick/ }));
    fireEvent.click(screen.getByRole("button", { name: /lit: kick/ }));
    expect(screen.queryByRole("region", { name: /^insert/ })).toBeNull();
  });

  it("opens at the place in its address, and keeps the address with the page", async () => {
    await open(`/${ROUTE}?t=3.2&z=2-5&i=2`);
    expect(screen.getByRole("region", { name: "insert 2: kick" })).toBeInTheDocument();
    expect(document.querySelector(".where")).toHaveTextContent("bar 3.2.00 ✼ 0:03.86");

    fireEvent.click(screen.getByRole("button", { name: /^4 bass/ }));
    await waitFor(() => expect(location.search).toBe("?t=3.2&z=2-5&i=4"));
    fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });
    expect(document.querySelector(".where")).toHaveTextContent("bar 4.1.00 ✼");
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
    expect(screen.getByRole("link", { name: "mud" })).toHaveAttribute("href", "/mud");
    expect(screen.getByText(/feat\. jace masters/)).toBeInTheDocument();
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
    expect(where.textContent).toMatch(/^bar 8\.1\.00 ✼ 0:12\.00/);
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
  heard: Heard = "release";
  switching = false;
  /** every mix asked for, as sorted lists of the stems that sound (null: the release) */
  mixes: (number[] | null)[] = [];
  setMix(m: Set<number> | null) {
    this.mixes.push(m && [...m].sort((a, b) => a - b));
    this.heard = m ? "stems" : "release";
    this.subs.forEach((f) => f());
  }
  /** every trim asked for, as [insert, gain, pan] lists */
  trims: [number, number, number][][] = [];
  setTrim(t: Map<number, { gain: number; pan: number }>) {
    this.trims.push([...t].map(([i, v]) => [i, v.gain, v.pan]));
  }
  warmed = 0;
  warm() {
    this.warmed++;
  }
  arriving = new Set<number>();
  stemAt(i: number): StemState {
    return this.arriving.has(i) ? "arriving" : "ready";
  }
  /** the channels whose hit was asked for */
  hits: number[] = [];
  async hit(c: number) {
    this.hits.push(c);
    return true;
  }
  limit = 0;
  limiting() {
    return this.heard === "stems" && this.state === "playing" ? this.limit : 0;
  }
  emit() {
    this.subs.forEach((f) => f());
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
    expect(meters.every((m) => /scaleY\(0\.\d+\)/.test(m.style.transform))).toBe(true);
    expect(places.length).toBe(placed); // the address waits while it plays

    // a seek while it plays moves the sound and doesn't stop it
    fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });
    expect(player.calls.at(-1)).toBe(`seek ${(2 * BAR * clock.unitMs / 1000).toFixed(3)}`);
    expect(player.state).toBe("playing");

    fireEvent.keyDown(window, { key: " " });
    expect(player.calls.at(-1)).toBe("pause");
    expect(screen.getByRole("button", { name: "play" })).toBeInTheDocument();
    expect(meters.every((m) => m.style.transform === "scaleY(0)")).toBe(true);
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
      expect(player.volume).toBe(1);
      expect(document.querySelector(".volume")).toHaveTextContent("as released");
      const mounted = commits;
      fireEvent.change(slider, { target: { value: "-12" } });
      expect(player.volume).toBeCloseTo(10 ** (-12 / 20), 6);
      expect(document.querySelector(".volume")).toHaveTextContent("−12.0 dB");
      expect(commits).toBe(mounted);
      view.unmount();
      // the next visit
      const again = new FakePlayer();
      render(<TransmissionView tx={tx} initial={readPlace(clock, `/${ROUTE}`, "")} player={again} />);
      expect(screen.getByRole("slider", { name: /volume/ })).toHaveValue("-12");
      expect(again.volume).toBeCloseTo(10 ** (-12 / 20), 6);
    } finally {
      localStorage.clear();
    }
  });

  it("moves a fader and a knob as FL's: the stems play, trimmed against the project; double-click and Esc put them back", async () => {
    const tx = await loadTransmission(ROUTE, MEDIA, madeUpFetch(MEDIA));
    const clock = clockOf(tx.song);
    const player = new FakePlayer();
    const places: Place[] = [];
    render(<TransmissionView tx={tx} initial={readPlace(clock, `/${ROUTE}`, "")} onPlace={(p) => places.push(p)} player={player} />);
    const bass = tx.song.inserts.find((i) => i.index === 4)!;
    const fader = screen.getByRole("slider", { name: "bass's fader" });
    expect(fader).toHaveAttribute("aria-valuenow", String(Math.round(bass.volume * 100)));
    Object.assign(fader, { setPointerCapture() {} }); // (jsdom has none)
    // dragged 48 px down: 40% of the way (the whole 125% is 120 px)
    fireEvent.pointerDown(fader, { button: 0, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(fader, { clientY: 148, pointerId: 1 });
    fireEvent.pointerUp(fader, { clientY: 148, pointerId: 1 });
    const v = Math.max(0, bass.volume - 0.5);
    expect(Number(fader.getAttribute("aria-valuenow"))).toBe(Math.round(v * 100));
    expect(player.mixes.at(-1)).toEqual([2, 3, 4, 5]); // every stem, the bass's lower
    const [ins, gain, pan] = player.trims.at(-1)![0];
    expect([ins, pan]).toEqual([4, 0]);
    expect(gain).toBeCloseTo(Math.pow(Math.round(v * 1000) / 1000 / bass.volume, 2.832), 6);
    expect(document.querySelector(".heard")).toHaveTextContent("the stems: moved bass");
    expect(document.querySelector('.mixer li[data-index="4"]')).toHaveClass("moved");
    expect(screen.queryByRole("slider", { name: "drums's fader" })).toBeInTheDocument(); // a bus: its stems under it
    // the knob, from the keys; then the fader back where it was saved
    fireEvent.keyDown(screen.getByRole("slider", { name: "bass's pan" }), { key: "PageUp" });
    expect(player.trims.at(-1)![0][2]).toBeCloseTo(0.1, 6);
    await act(() => new Promise<void>((r) => setTimeout(r, 0)));
    expect(places.at(-1)!.desk?.get(4)).toEqual({ volume: Math.round(v * 1000) / 1000, pan: 640 });
    fireEvent.doubleClick(fader);
    expect(Number(fader.getAttribute("aria-valuenow"))).toBe(Math.round(bass.volume * 100));
    expect(player.trims.at(-1)!.map(([i, g]) => [i, g])).toEqual([[4, 1]]); // (the knob's still turned)
    fireEvent.keyDown(window, { key: "Escape" });
    expect(player.trims.at(-1)).toEqual([]);
    expect(player.mixes.at(-1)).toBeNull(); // the release again
  });

  it("shows and hides FL's windows with F5, F6, F7 and F9 (and the scopes), and keeps them so", async () => {
    const tx = await loadTransmission(ROUTE, MEDIA, madeUpFetch(MEDIA));
    const clock = clockOf(tx.song);
    try {
      const view = render(<TransmissionView tx={tx} initial={readPlace(clock, `/${ROUTE}`, "?i=2")} player={new FakePlayer()} />);
      expect(document.querySelector(".arrangement")).toBeInTheDocument();
      expect(document.querySelector(".roll")).toBeInTheDocument();
      fireEvent.keyDown(window, { key: "F9" });
      expect(document.querySelector(".mixer")).toBeNull();
      fireEvent.keyDown(window, { key: "F7" });
      expect(document.querySelector(".roll")).toBeNull();
      expect(screen.getByRole("region", { name: "the channel rack" })).toBeInTheDocument();
      fireEvent.keyDown(window, { key: "F6" });
      expect(screen.queryByRole("region", { name: "the channel rack" })).toBeNull();
      expect(screen.getByRole("button", { name: "channel rack" })).toHaveAttribute("aria-pressed", "false");
      fireEvent.click(screen.getByRole("button", { name: "mixer" }));
      expect(document.querySelector(".mixer")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "piano roll" })).toHaveAttribute("aria-pressed", "false");
      // the scopes, beside the playlist: a button of their own
      expect(screen.getByRole("complementary", { name: "the scopes" })).toBeInTheDocument();
      expect(screen.getAllByRole("img").map((e) => e.getAttribute("aria-label")!.split(":")[0])).toEqual(["the vectorscope", "the spectrogram", "the oscilloscope"]);
      fireEvent.click(screen.getByRole("button", { name: "scopes" }));
      expect(screen.queryByRole("complementary", { name: "the scopes" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "scopes" }));
      view.unmount();
      render(<TransmissionView tx={tx} initial={readPlace(clock, `/${ROUTE}`, "?i=2")} player={new FakePlayer()} />);
      expect(document.querySelector(".roll")).toBeNull();
      expect(document.querySelector(".rack")).toBeNull();
      expect(document.querySelector(".mixer")).toBeInTheDocument();
    } finally {
      localStorage.clear();
    }
  });

  it("lists the channels in the channel rack, a click opening the insert one plays into (again: closing it)", async () => {
    const tx = await loadTransmission(ROUTE, MEDIA, madeUpFetch(MEDIA));
    const clock = clockOf(tx.song);
    render(<TransmissionView tx={tx} initial={readPlace(clock, `/${ROUTE}`, "")} player={new FakePlayer()} />);
    const rack = screen.getByRole("region", { name: "the channel rack" });
    expect(within(rack).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["2kick", "3snare", "4bass"]);
    fireEvent.click(within(rack).getByRole("button", { name: /^bass/ }));
    expect(screen.getByRole("region", { name: "insert 4: bass" })).toBeInTheDocument();
    expect(within(rack).getByRole("button", { name: /^bass/ })).toHaveAttribute("aria-pressed", "true");
    expect(rack.querySelectorAll("li.faint")).toHaveLength(2);
    fireEvent.click(within(rack).getByRole("button", { name: /^bass/ }));
    expect(screen.queryByRole("region", { name: "insert 4: bass" })).toBeNull();
  });

  it("collapses the channel rack to its title bar from its title, and keeps it so", async () => {
    const tx = await loadTransmission(ROUTE, MEDIA, madeUpFetch(MEDIA));
    const clock = clockOf(tx.song);
    try {
      const view = render(<TransmissionView tx={tx} initial={readPlace(clock, `/${ROUTE}`, "")} player={new FakePlayer()} />);
      const title = screen.getByRole("button", { name: /the channel rack$/ });
      expect(title).toHaveAttribute("aria-expanded", "true");
      fireEvent.click(title);
      expect(title).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("region", { name: "the channel rack" })).toBeNull();
      expect(screen.getByText(/^bar \d+$/)).toBeInTheDocument(); // (the bar playing, still counted on the title)
      view.unmount();
      render(<TransmissionView tx={tx} initial={readPlace(clock, `/${ROUTE}`, "")} player={new FakePlayer()} />);
      expect(screen.queryByRole("region", { name: "the channel rack" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: /the channel rack$/ }));
      expect(screen.getByRole("region", { name: "the channel rack" })).toBeInTheDocument();
    } finally {
      localStorage.clear();
    }
  });

  it("moves what the automation clips move as the song plays: the fader, the values on the insert's panel", async () => {
    const tx = await loadTransmission(ROUTE, MEDIA, madeUpFetch(MEDIA));
    const clock = clockOf(tx.song);
    // bar 3, beat 3: the bass level clip halfway down its first bar, 0.8 to 0.4 (FL's fader: 100% to 50%)
    render(<TransmissionView tx={tx} initial={readPlace(clock, `/${ROUTE}`, "?t=3.3&i=4")} player={new FakePlayer()} />);
    const ins = screen.getByRole("region", { name: "insert 4: bass" });
    const auto = within(ins).getByRole("list", { name: "what the automation clips move" });
    expect(within(auto).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "slot 1 (Fruity Parametric EQ 2), parameter 3 21% ✼ filter", // ten beats into its bent climb from 20% to 90%
      "the fader 75% (−7.1 dB) ✼ bass level",
    ]);
    const cap = document.querySelector<HTMLElement>('.mixer li[data-index="4"] .fader > i')!;
    expect(parseFloat(cap.style.bottom)).toBeCloseTo((0.75 / 1.25) * 100, 3);
  });

  it("plays a drum channel's hit from the insert it plays into, and offers none where there isn't one", async () => {
    const tx = await loadTransmission(ROUTE, MEDIA, madeUpFetch(MEDIA));
    const clock = clockOf(tx.song);
    const player = new FakePlayer();
    render(<TransmissionView tx={tx} initial={readPlace(clock, `/${ROUTE}`, "?i=2")} player={player} />);
    const kick = screen.getByRole("region", { name: "insert 2: kick" });
    fireEvent.click(within(kick).getByRole("button", { name: "play kick's hit" }));
    expect(player.hits).toEqual([0]);
    expect(player.state).toBe("idle"); // (a hit plays over whatever plays: it starts nothing)
    fireEvent.click(screen.getByRole("button", { name: /^3 snare/ }));
    await waitFor(() => expect(screen.getByRole("region", { name: "insert 3: snare" })).toBeInTheDocument());
    expect(within(screen.getByRole("region", { name: "insert 3: snare" })).queryByRole("button", { name: /hit/ })).toBeNull();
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

  it("plays the stems once anything's soloed or muted: a bus with all it feeds, a mute inside it, the keys, Esc", async () => {
    const tx = await loadTransmission(ROUTE, MEDIA, madeUpFetch(MEDIA));
    globalThis.fetch = madeUpFetch(MEDIA);
    const clock = clockOf(tx.song);
    const player = new FakePlayer();
    const places: Place[] = [];
    render(<TransmissionView tx={tx} initial={readPlace(clock, `/${ROUTE}`, "")} onPlace={(p) => places.push(p)} player={player} />);
    const row = (i: number) => document.querySelector(`.mixer li:nth-child(${i + 1})`)!;
    const line = () => document.querySelector(".heard")!.textContent;
    expect(player.mixes).toEqual([null]);
    expect(line()).toMatch(/^the release, as released/);

    // the pointer at the mixer: the stems may be next
    fireEvent.pointerEnter(screen.getByRole("navigation", { name: "the mixer" }));
    expect(player.warmed).toBe(1);

    // the drums bus soloed: the kick and the snare; the bass and the vox go quiet
    fireEvent.click(screen.getByRole("button", { name: "solo drums" }));
    expect(player.mixes.at(-1)).toEqual([2, 3]);
    expect(screen.getByRole("button", { name: "solo drums" })).toHaveAttribute("aria-pressed", "true");
    expect(line()).toMatch(/^the stems: soloed drums ✼ each insert as it leaves its own fader.* ✼ Esc: the release$/);
    expect([0, 1, 2, 3, 4, 5].map((i) => row(i).classList.contains("quiet"))).toEqual([false, false, false, false, true, true]);
    await waitFor(() => expect(places.at(-1)!.mix).toEqual({ solo: [1], mute: [] }));

    // the snare muted inside it
    fireEvent.click(screen.getByRole("button", { name: "mute snare" }));
    expect(player.mixes.at(-1)).toEqual([2]);
    expect(line()).toMatch(/^the stems: soloed drums; muted snare/);

    // the keys: s on the insert opened
    fireEvent.click(screen.getByRole("button", { name: /^4 bass/ }));
    fireEvent.keyDown(window, { key: "s" });
    expect(player.mixes.at(-1)).toEqual([2, 4]);
    fireEvent.keyDown(window, { key: "m" });
    expect(player.mixes.at(-1)).toEqual([2, 4]); // (its own solo beats its own mute)
    await waitFor(() => expect(places.at(-1)!.mix).toEqual({ solo: [1, 4], mute: [3, 4] }));

    // playing: a stem still arriving says so, the meters of what's quiet stay down, the limiter's work is shown
    player.arriving.add(2);
    player.limit = 3.2;
    fireEvent.keyDown(window, { key: " " });
    await wait(400);
    expect(row(2).classList.contains("arriving")).toBe(true);
    expect(row(4).classList.contains("arriving")).toBe(false);
    act(() => {
      player.arriving.clear();
      player.emit();
    });
    expect(row(2).classList.contains("arriving")).toBe(false);
    const meter = (i: number) => document.querySelector<HTMLElement>(`[data-meter="${i}"]`)!.style.transform;
    expect(meter(5)).toBe("scaleY(0)");
    expect(meter(3)).toBe("scaleY(0)");
    expect(meter(2)).toMatch(/scaleY\(0\.\d+\)/);
    expect(line()).toContain("the limiter: −3.2 dB");
    fireEvent.keyDown(window, { key: " " });

    // Esc: the release (the insert stays open); again: the insert closes
    fireEvent.keyDown(window, { key: "Escape" });
    expect(player.mixes.at(-1)).toBeNull();
    expect(line()).toMatch(/^the release, as released/);
    expect(screen.getByRole("region", { name: "insert 4: bass" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("region", { name: /^insert/ })).toBeNull();
    await waitFor(() => expect(places.at(-1)!.mix).toEqual({ solo: [], mute: [] }));
  });

  it("solos on a right-click near the light, and never opens the browser's menu over the mixer", async () => {
    const tx = await loadTransmission(ROUTE, MEDIA, madeUpFetch(MEDIA));
    globalThis.fetch = madeUpFetch(MEDIA);
    const clock = clockOf(tx.song);
    render(<TransmissionView tx={tx} initial={readPlace(clock, `/${ROUTE}`, "")} onPlace={() => {}} player={new FakePlayer()} />);
    const light = screen.getByRole("button", { name: "mute snare" });
    // a near miss: the switches' row around the light, not the light itself
    const missed = fireEvent.contextMenu(light.parentElement!);
    expect(missed).toBe(false); // (the browser's menu stopped)
    expect(screen.getByRole("button", { name: "solo snare" })).toHaveAttribute("aria-pressed", "true");
    // the light itself, again: solo off, and still no menu
    expect(fireEvent.contextMenu(light)).toBe(false);
    expect(screen.getByRole("button", { name: "solo snare" })).toHaveAttribute("aria-pressed", "false");
    // anywhere else on the mixer: no menu, and nothing soloed
    expect(fireEvent.contextMenu(screen.getByRole("button", { name: /^4 bass/ }))).toBe(false);
    expect(screen.getByRole("button", { name: "solo bass" })).toHaveAttribute("aria-pressed", "false");
  });

  it("opens with the solo and the mute in its address (an insert that isn't there dropped)", async () => {
    const tx = await loadTransmission(ROUTE, MEDIA, madeUpFetch(MEDIA));
    const clock = clockOf(tx.song);
    const player = new FakePlayer();
    render(<TransmissionView tx={tx} initial={readPlace(clock, `/${ROUTE}`, "?solo=4,9&mute=5")} player={player} />);
    expect(player.mixes).toEqual([[4]]);
    expect(screen.getByRole("button", { name: "solo bass" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "mute vox" })).toHaveAttribute("aria-pressed", "true");
    expect(document.querySelector(".heard")).toHaveTextContent(/^the stems: soloed bass; muted vox/);
  });
});
