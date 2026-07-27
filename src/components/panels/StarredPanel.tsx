import Icon from "../shell/Icon";

interface Props {
  starred: string[];
  activePath: string | null;
  onOpen: (path: string) => void;
  onRemove: (path: string) => void;
}

/** Bookmarked notes, split out of the file tree into a panel of its own. */
export default function StarredPanel({ starred, activePath, onOpen, onRemove }: Props) {
  if (starred.length === 0) {
    return (
      <div className="tree-empty">
        Nessun preferito.
        <br />
        Tasto destro su una nota → «Aggiungi preferito».
      </div>
    );
  }
  return (
    <>
      {starred.map((p) => (
        <div
          key={p}
          className={"tree-row starred-row" + (activePath === p ? " active" : "")}
          onClick={() => onOpen(p)}
        >
          <span className="icon">
            <Icon name="file" size={14} />
          </span>
          <span className="starred-name">{p.split("/").pop()!.replace(/\.md$/, "")}</span>
          <button
            className="starred-remove"
            title="Rimuovi dai preferiti"
            onClick={(e) => {
              e.stopPropagation();
              onRemove(p);
            }}
          >
            <Icon name="x" size={12} />
          </button>
        </div>
      ))}
    </>
  );
}
