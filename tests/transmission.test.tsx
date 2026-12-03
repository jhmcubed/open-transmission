// The page with the made-up song: the mixer's tree, an insert opened (its panel and its piano roll), the address read
// when it opens and kept as it moves, and no React render while the playhead and the pointer move.
import { Profiler } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "../src/App";
import { loadTransmission, MEDIA } from "../src/transmission/load";
import { clockOf } from "../src/transmission/model";
import { readPlace, type Place } from "../src/url";
import { TransmissionView } from "../src/views/Transmission";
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
