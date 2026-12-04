import { render, screen } from "@testing-library/react";
import App from "../src/App";

describe("the page", () => {
  it("says what it is and links to its source", () => {
    render(<App />);
    expect(screen.getByRole("heading", { name: /open transmission/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "source" })).toHaveAttribute("href", "https://github.com/jhmcubed/open-transmission");
    expect(screen.getByText(/^plain language: a ghillie song's FL Studio project, opened in the browser\./)).toBeInTheDocument();
    expect(screen.getByText(/isn't affiliated with Image-Line/)).toBeInTheDocument();
  });
});

describe("a refresh", () => {
  const media = "http://localhost:5174";
  const open = async (how: "reload" | "navigate") => {
    const { madeUpFetch } = await import("./fixture");
    const { act } = await import("@testing-library/react");
    history.replaceState(null, "", `/made-up?media=${encodeURIComponent(media)}&t=3.1&i=4&solo=2&mute=5&fader=4:50&pan=4:-30&loop=3-4`);
    const spy = vi.spyOn(performance, "getEntriesByType").mockReturnValue([{ type: how } as unknown as PerformanceEntry]);
    try {
      render(<App get={madeUpFetch(media)} />);
      await screen.findByRole("region", { name: "the arrangement" });
      await act(() => new Promise<void>((r) => setTimeout(r, 400))); // (the address follows a moment later)
      return location.search;
    } finally {
      spy.mockRestore();
    }
  };

  it("starts the listening over: the release as released, where it was", async () => {
    const after = await open("reload");
    expect(document.querySelector(".heard")).toHaveTextContent(/^the release, as released/);
    expect(screen.getByRole("slider", { name: "bass's fader" })).not.toHaveClass("changed");
    expect(after).toContain("t=3.1");
    expect(after).toContain("i=4");
    for (const k of ["solo=", "mute=", "fader=", "pan=", "loop="]) expect(after).not.toContain(k);
  });

  it("keeps the mix in a link that's followed", async () => {
    const after = await open("navigate");
    expect(document.querySelector(".heard")).toHaveTextContent(/^the stems: soloed kick; muted vox; moved bass/);
    for (const k of ["solo=2", "mute=5", "fader=4:50", "pan=4:-30", "loop=3-4"]) expect(after).toContain(k);
  });
});
