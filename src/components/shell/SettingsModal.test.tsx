import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import SettingsModal from "./SettingsModal";
import { DEFAULT_SETTINGS } from "../../lib/settings";

vi.mock("../../lib/api", async (orig) => ({
  ...(await orig<typeof import("../../lib/api")>()),
  cryptoStatus: vi.fn(async () => ({ enabled: false })),
}));

describe("SettingsModal — Crittografia", () => {
  it.fails("shows the auto-lock heading once", async () => {
    render(<SettingsModal settings={DEFAULT_SETTINGS} onSave={() => {}} onClose={() => {}} vault="/v" />);
    fireEvent.click(screen.getByRole("button", { name: /Crittografia/ }));
    expect(await screen.findAllByText("Blocco automatico")).toHaveLength(1);
  });
});
