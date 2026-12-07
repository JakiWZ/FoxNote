import type { ChatMessage } from "./api";

export type AiAction = "summarize" | "fix" | "translate" | "continue";

export const ACTION_LABELS: Record<AiAction, string> = {
  summarize: "Riassumi",
  fix: "Correggi",
  translate: "Traduci",
  continue: "Continua",
};

export const NOTE_CHAR_LIMIT = 20000;
export const HISTORY_LIMIT = 12;

const CUT = "[…]";
const ONLY_RESULT = "Rispondi solo con il testo risultante, senza introduzioni.";

const INSTRUCTIONS: Record<AiAction, string> = {
  summarize: "Riassumi il testo che segue nella sua stessa lingua, in modo breve e fedele.",
  fix: "Correggi ortografia, grammatica e punteggiatura del testo che segue, senza cambiarne il significato né lo stile. Mantieni la formattazione Markdown.",
  translate: "Se il testo è in italiano traducilo in inglese, altrimenti traducilo in italiano. Mantieni la formattazione Markdown.",
  continue: "Continua il testo che segue nella stessa lingua e nello stesso stile; restituisci solo la continuazione, senza ripetere il testo dato.",
};

const clip = (text: string) =>
  text.length > NOTE_CHAR_LIMIT ? text.slice(0, NOTE_CHAR_LIMIT) + CUT : text;

export function selectionMessages(action: AiAction, text: string): ChatMessage[] {
  return [
    { role: "system", content: `${INSTRUCTIONS[action]} ${ONLY_RESULT}` },
    { role: "user", content: clip(text) },
  ];
}

export function noteMessages(
  note: { name: string; text: string } | null,
  history: ChatMessage[],
  question: string,
): ChatMessage[] {
  const who =
    "Sei la volpe di FoxNote, un'assistente per le note dell'utente. Rispondi nella lingua dell'utente, in modo conciso, usando il Markdown.";
  const context = note
    ? `Nota aperta: «${note.name}»\n\n${clip(note.text)}`
    : "Nessuna nota è aperta: rispondi alle domande in generale.";
  return [
    { role: "system", content: `${who}\n\n${context}` },
    ...history.slice(-HISTORY_LIMIT),
    { role: "user", content: question },
  ];
}
