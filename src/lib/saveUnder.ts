/**
 * Writes what is still in memory before a file operation: the open board, then
 * the notes under `path`. A late write would recreate the old path.
 * Returns how many stay unsaved.
 */
export async function saveUnder(
  path: string,
  flushBoard: (() => unknown) | null,
  saveNotes: (under: string) => Promise<number>
): Promise<number> {
  const board = await flushBoard?.();
  return (await saveNotes(path)) + (board === false ? 1 : 0);
}
