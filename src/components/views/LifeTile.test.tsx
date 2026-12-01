import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import LifeTile from "./LifeTile";
import { lifeData } from "../../lib/api";

vi.mock("../../lib/api", () => ({ lifeData: vi.fn() }));

const today = new Date().toLocaleDateString("sv-SE");
const shift = (days: number) => {
  const d = new Date(`${today}T12:00:00`);
  d.setDate(d.getDate() + days);
  return d.toLocaleDateString("sv-SE");
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(lifeData).mockResolvedValue({ counts: {}, notes: {}, deadlines: [] });
});

describe("LifeTile", () => {
  it("draws one labelled donut per property, with counts and shares in the legend", async () => {
    vi.mocked(lifeData).mockResolvedValue({ counts: { umore: { felice: 3, "triste 😢": 1 }, abitudini: { lettura: 4, palestra: 2 } }, notes: { umore: 4, abitudini: 4 }, deadlines: [] });
    render(<LifeTile vault="/v" props={["umore", "abitudini"]} days={7} openFile={vi.fn()} />);
    const pie = await screen.findByRole("img", { name: /umore/ });
    expect(pie.querySelectorAll("circle")).toHaveLength(2);
    expect(screen.getByText("3 · 75%")).toBeTruthy();
    expect(screen.getByText("1 · 25%")).toBeTruthy();
    expect(screen.getByText("4 · 100%")).toBeTruthy();
    expect(screen.getByText("2 · 50%")).toBeTruthy();
    expect(lifeData).toHaveBeenCalledWith("/v", ["umore", "abitudini"], 7);
  });

  it("explains an empty pie", async () => {
    render(<LifeTile vault="/v" props={["umore"]} days={7} openFile={vi.fn()} />);
    expect(await screen.findByText(/negli ultimi 7 giorni/)).toBeTruthy();
  });

  it("lists overdue and upcoming deadlines, not the far ones, and opens them", async () => {
    const d = (name: string, date: string) => ({ path: `/v/${name}.md`, name, date });
    vi.mocked(lifeData).mockResolvedValue({
      counts: {},
      notes: {},
      deadlines: [d("Bolletta", shift(-2)), d("Visita", shift(3)), d("Lontana", shift(60))],
    });
    const openFile = vi.fn();
    render(<LifeTile vault="/v" props={[]} days={30} openFile={openFile} />);
    expect(await screen.findByText(`— scaduta il ${shift(-2)}`)).toBeTruthy();
    expect(screen.getByText("Visita")).toBeTruthy();
    expect(screen.queryByText("Lontana")).toBeNull();
    expect(screen.getByText(/Scegli le proprietà/)).toBeTruthy();
    fireEvent.click(screen.getByText("Visita"));
    expect(openFile).toHaveBeenCalledWith("/v/Visita.md");
  });

  it("says so when the data cannot be read", async () => {
    vi.mocked(lifeData).mockRejectedValue("Indice non disponibile");
    render(<LifeTile vault="/v" props={["umore"]} days={30} openFile={vi.fn()} />);
    expect(await screen.findByText("Dati non disponibili")).toBeTruthy();
  });
});
