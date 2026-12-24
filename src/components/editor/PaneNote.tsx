// One split-view pane: the note's toolbar and editor (EditorArea), reading
// note text from useTabs through PaneContext. Dockview renders panes as
// portals that do not re-render with their parent, so the data comes by
// context. Only the focused pane drives App's editorRef (AI, fox, palette),
// its toolbar menu and its backlinks.
import { createContext, useContext, useRef, useState, type ComponentProps } from "react";
import EditorArea from "./EditorArea";
import type { EditorHandle } from "./Editor";
import { pathOf } from "../../lib/panes";
import type { Tab } from "../../hooks/useTabs";

export interface PaneCtx {
  tabs: Tab[];
  pinned: Set<string>;
  setPinned: (updater: (p: Set<string>) => Set<string>) => void;
  focusedId: string | null;
  activePath: string | null;
  canGoBack: boolean;
  canGoForward: boolean;
  onNavBack: () => void;
  onNavForward: () => void;
  onNew: () => void;
  area: Omit<ComponentProps<typeof EditorArea>, "activeTab">;
}

export const PaneContext = createContext<PaneCtx | null>(null);

export function usePaneContext(): PaneCtx {
  const ctx = useContext(PaneContext);
  if (!ctx) throw new Error("PaneContext missing");
  return ctx;
}

export default function PaneNote({ id }: { id: string }) {
  const { tabs, focusedId, area } = usePaneContext();
  const own = useRef<EditorHandle>(null);
  // Seeded from the shared mode once; each pane then switches on its own.
  const [mode, setMode] = useState(area.mode);
  const path = pathOf(id);
  const focused = id === focusedId;
  return (
    <div className="pane-note" data-pane-note>
      <EditorArea
        {...area}
        mode={mode}
        setMode={setMode}
        activeTab={tabs.find((t) => t.path === path) ?? null}
        editorRef={focused ? area.editorRef : own}
        toolbarMenu={focused && area.toolbarMenu}
        backlinks={focused ? area.backlinks : []}
        unlinked={focused ? area.unlinked : []}
      />
    </div>
  );
}
