import type { BaseColumn, BaseOption } from "../../lib/api";
import { optionColor } from "./optionColors";

interface Props {
  column: Pick<BaseColumn, "type" | "options">;
  name: string;
  /** Se presente, mostra una piccola × per togliere il valore. */
  onRemove?: () => void;
}

/** Il nome di un'opzione come una pillola colorata (con il puntino per lo status). */
export default function OptionPill({ column, name, onRemove }: Props) {
  const option: BaseOption | undefined = column.options.find((o) => o.name === name);
  const color = optionColor(option, name, column.type);
  return (
    <span className={`opt opt-${color}`}>
      {column.type === "status" && <span className="opt-dot" />}
      {name}
      {onRemove && (
        <button
          className="opt-x"
          title="Togli"
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
        >
          ×
        </button>
      )}
    </span>
  );
}
