import { render, screen } from "@testing-library/react";
import App from "../src/App";

describe("the page", () => {
  it("says what it is and links to its source", () => {
    render(<App />);
    expect(screen.getByRole("heading", { name: /open transmission/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "source" })).toHaveAttribute("href", "https://github.com/jhmcubed/open-transmission");
  });
});
