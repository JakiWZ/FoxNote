import Icon from "./Icon";

/** Left-bar shortcuts to the graph and a new board, otherwise palette-only. */
export default function ViewButtons({ openGraph, newBoard }: { openGraph: () => void; newBoard: () => void }) {
  return (
    <>
      <button title="Grafo" aria-label="Grafo" onClick={openGraph}>
        <Icon name="graph" />
      </button>
      <button title="Nuova lavagna" aria-label="Nuova lavagna" onClick={newBoard}>
        <Icon name="board" />
      </button>
    </>
  );
}
