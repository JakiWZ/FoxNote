import { afterEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import SettingsInfo from "./SettingsInfo";

afterEach(() => vi.unstubAllGlobals());
const serve = (answer: () => Promise<unknown>) => vi.stubGlobal("fetch", vi.fn(answer));
const open = () => {
  render(<SettingsInfo />);
  fireEvent.click(screen.getByRole("button", { name: "Mostra" }));
};

it("shows the third-party licences and hides them again", async () => {
  serve(async () => ({ text: async () => "FoxNote includes the software listed here.\nkatex 1 | MIT" }));
  open();
  expect(await screen.findByText(/katex 1 \| MIT/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Nascondi" }));
  expect(screen.queryByText(/katex 1/)).toBeNull();
});

it("says so when the file is missing or cannot be read", async () => {
  // A missing file answers with the app's own page.
  serve(async () => ({ text: async () => "<!doctype html><title>FoxNote</title>" }));
  open();
  expect(await screen.findByText(/solo nell'app compilata/)).toBeTruthy();
  serve(async () => {
    throw new Error("offline");
  });
  fireEvent.click(screen.getByRole("button", { name: "Nascondi" }));
  fireEvent.click(screen.getByRole("button", { name: "Mostra" }));
  expect(await screen.findByText(/solo nell'app compilata/)).toBeTruthy();
});
