// In-app dialog context. Native window.prompt / window.confirm are disabled
// inside the packaged WKWebView, so we ship our own. Any hook can ask for
// a string or a yes/no; the provider owns the modal and the promise.
import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from "react";

type Resolver = (v: string | null) => void;

interface DialogState {
  kind: "input" | "confirm";
  title: string;
  message?: string;
  initial: string;
  /** Confirming loses data: Return must not do it. */
  destructive?: boolean;
  /** Escape and a click outside do nothing. */
  mustAnswer?: boolean;
  resolve: Resolver;
}

interface DialogCtx {
  askInput: (title: string, initial?: string) => Promise<string | null>;
  askConfirm: (title: string, message?: string, options?: { destructive?: boolean; mustAnswer?: boolean }) => Promise<boolean>;
  /** The current dialog, if any. The provider renders the box. */
  state: DialogState | null;
  close: (v: string | null) => void;
}

const Ctx = createContext<DialogCtx | null>(null);

export function useDialog() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useDialog must be used inside <DialogProvider>");
  return v;
}

export function DialogProvider({ children }: { children: ReactNode }) {
  // A stack: a new question covers the open one, which comes back afterwards.
  // Answering it for the user would, for instance, throw away a draft.
  const [stack, setStack] = useState<DialogState[]>([]);
  const state = stack[stack.length - 1] ?? null;

  const askInput = useCallback(
    (title: string, initial = "") =>
      new Promise<string | null>((resolve) =>
        setStack((s) => [...s, { kind: "input", title, initial, resolve }])
      ),
    []
  );

  const askConfirm = useCallback(
    (title: string, message?: string, options?: { destructive?: boolean; mustAnswer?: boolean }) =>
      new Promise<boolean>((resolve) =>
        setStack((s) => [
          ...s,
          { ...options, kind: "confirm", title, message, initial: "", resolve: (v) => resolve(v !== null) },
        ])
      ),
    []
  );

  const close = useCallback((v: string | null) => {
    setStack((s) => {
      s[s.length - 1]?.resolve(v);
      return s.slice(0, -1);
    });
  }, []);

  return (
    <Ctx.Provider value={{ askInput, askConfirm, state, close }}>
      {children}
    </Ctx.Provider>
  );
}
