import type { IconName } from "../components/shell/Icon";
import { featureOn, newlyOn, type ModuleId } from "./modules";

export const BAR_VIEWS: {
  key: "graph" | "new-canvas" | "dashboard" | "repos" | "base" | "kanban";
  title: string;
  short?: string;
  icon: IconName;
}[] = [
  { key: "graph", title: "Grafo", icon: "graph" },
  { key: "new-canvas", title: "Nuova lavagna", short: "Lavagna", icon: "board" },
  { key: "dashboard", title: "Dashboard", icon: "dashboard" },
  { key: "repos", title: "Repository", icon: "code" },
  { key: "base", title: "Base", icon: "table" },
  { key: "kanban", title: "Kanban", icon: "kanban" },
];

export function barViews(
  modules: ModuleId[] | null,
  featuresOff: string[],
  hidden: string[],
) {
  return BAR_VIEWS.filter(
    (v) => featureOn(modules, v.key, featuresOff) && !hidden.includes(v.key),
  );
}

/** Only known view keys, without repeats; anything that is not a list means "none hidden". */
export function parseBarHidden(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return BAR_VIEWS.map((b) => b.key as string).filter((k) => v.includes(k));
}

/**
 * `hidden` without the bar buttons a switch-on just promised (the one it flashes
 * and every view it makes available), so the toast never points at a hidden button.
 */
export function unhideSwitchedOn(
  hidden: string[],
  prevModules: ModuleId[] | null,
  prevOff: string[],
  modules: ModuleId[] | null,
  off: string[],
): string[] {
  const promised = newlyOn(prevModules, prevOff, modules, off).map((o) => o.key as string);
  for (const v of BAR_VIEWS) {
    if (!featureOn(prevModules, v.key, prevOff) && featureOn(modules, v.key, off)) promised.push(v.key);
  }
  return hidden.filter((k) => !promised.includes(k));
}
