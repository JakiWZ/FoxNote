// The tab strip: back/forward nav buttons + one chip per open note. Double
// click pins a tab (turns its close button into a pin); pinned tabs sort to
// the left. The recovered flag gets its own badge so a partially-recovered
// note is visually distinct.
import Icon from "../shell/Icon";
import type { Tab } from "../../hooks/useTabs";

interface Props {
  tabs: Tab[];
  activePath: string | null;
  pinned: Set<string>;
  canGoBack: boolean;
  canGoForward: boolean;
  setActivePath: (p: string) => void;
  setPinned: (updater: (p: Set<string>) => Set<string>) => void;
  closeTab: (path: string) => void;
  onNavBack: () => void;
  onNavForward: () => void;
}

export default function TabBar({
  tabs, activePath, pinned, canGoBack, canGoForward,
  setActivePath, setPinned, closeTab, onNavBack, onNavForward,
}: Props) {
  const sorted = [...tabs].sort(
    (a, b) => (pinned.has(b.path) ? 1 : 0) - (pinned.has(a.path) ? 1 : 0)
  );
  return (
    <div className="tabbar">
      <button
        className="navbtn"
        disabled={!canGoBack}
        title="Indietro"
        onClick={onNavBack}
      >
        <Icon name="arrowLeft" size={15} />
      </button>
      <button
        className="navbtn"
        disabled={!canGoForward}
        title="Avanti"
        onClick={onNavForward}
      >
        <Icon name="arrowRight" size={15} />
      </button>
      {sorted.map((t) => (
        <div
          key={t.path}
          className={"tab" + (t.path === activePath ? " active" : "")}
          onClick={() => setActivePath(t.path)}
          onDoubleClick={() =>
            setPinned((p) => {
              const n = new Set(p);
              if (n.has(t.path)) n.delete(t.path);
              else n.add(t.path);
              return n;
            })
          }
          title={
            t.recovered
              ? "Testo recuperato da una nota danneggiata: ha dei vuoti e non viene salvato da solo"
              : "Doppio click per fissare/sfissare"
          }
        >
          {t.dirty && <span className="dirty">●</span>}
          <span>{t.name}</span>
          {t.recovered && <span className="tab-recovered">recuperata</span>}
          {pinned.has(t.path) ? (
            <button
              className="pin"
              onClick={(e) => {
                e.stopPropagation();
                setPinned((p) => {
                  const n = new Set(p);
                  n.delete(t.path);
                  return n;
                });
              }}
            >
              <Icon name="pin" size={12} />
            </button>
          ) : (
            <button
              className="close"
              onClick={(e) => {
                e.stopPropagation();
                closeTab(t.path);
              }}
            >
              <Icon name="x" size={13} />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
