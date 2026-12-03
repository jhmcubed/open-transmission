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
