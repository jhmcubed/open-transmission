import { act, fireEvent, render, screen, within } from "@testing-library/react";
import App from "../src/App";
import { MEDIA } from "../src/transmission/load";
import { madeUpFetch, ROUTE } from "./fixture";

/** The made-up transmission, served as every route the front page knows. */
function asEvery(): typeof fetch {
  const made = madeUpFetch(MEDIA);
  return ((input: RequestInfo | URL) => made(String(input).replace(/^(https?:\/\/[^/]+)\/(deja-vu|mud)\//, `$1/${ROUTE}/`))) as typeof fetch;
}

describe("the front page", () => {
  it("plays a transmission's own arrangement and mixer, and opens it at the bar on screen", async () => {
    history.replaceState(null, "", "/");
    render(<App get={asEvery()} />);
    const monitor = screen.getByRole("region", { name: "a transmission, playing" });
    expect(within(monitor).getByRole("status")).toHaveTextContent("receiving deja-vu");

    expect(await within(monitor).findByRole("group", { name: /arrangement, playing$/ })).toBeInTheDocument();
    expect(within(monitor).getByRole("img", { name: /^the mixer: \d+ stems/ })).toBeInTheDocument();
    expect(within(monitor).getByText(/\d+ tracks ✼ \d+ clips ✼ \d+ stems ✼ \d+ inserts ✼ FL /)).toBeInTheDocument();
    expect(within(monitor).getByRole("link", { name: /^▶ hear .+ from bar \d+$/ }).getAttribute("href")).toMatch(/^\/deja-vu\?t=\d+\.1$/);

    // a tab chosen: that one comes in and stays
    await act(async () => void fireEvent.click(within(monitor).getByRole("tab", { name: "mud" })));
    expect(within(monitor).getByRole("tab", { name: "mud" })).toHaveAttribute("aria-selected", "true");
    expect((await within(monitor).findByRole("link", { name: /^▶ hear/ })).getAttribute("href")).toMatch(/^\/mud\?t=/);
  });

  it("still lists the transmissions when one doesn't come through", async () => {
    history.replaceState(null, "", "/");
    render(<App get={(async () => new Response("no", { status: 500 })) as typeof fetch} />);
    expect(await screen.findByText("deja-vu didn't come through. open it below.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "déjà vu" })).toHaveAttribute("href", "/deja-vu");
  });
});
