import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { HelpPanel } from "./Welcome";
import { DEFAULT_SETTINGS } from "../../lib/settings";

const help = (modules: ("dev")[]) =>
  render(<HelpPanel settings={{ ...DEFAULT_SETTINGS, modules }} onClose={() => {}} />);

describe("HelpPanel", () => {
  it("leaves out the terminal while its module is off", () => {
    help([]);
    expect(screen.queryByText("Mostra o nascondi il terminale")).toBeNull();
  });

  it("lists the terminal when its module is on", () => {
    help(["dev"]);
    expect(screen.getByText("Mostra o nascondi il terminale")).toBeTruthy();
  });
});
