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
  resolve: Resolver;
}

interface DialogCtx {
  askInput: (title: string, initial?: string) => Promise<string | null>;
  askConfirm: (title: string, message?: string) => Promise<boolean>;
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
  const [state, setState] = useState<DialogState | null>(null);

  const askInput = useCallback(
    (title: string, initial = "") =>
      new Promise<string | null>((resolve) =>
        setState({ kind: "input", title, initial, resolve })
      ),
    []
  );

  const askConfirm = useCallback(
    (title: string, message?: string) =>
      new Promise<boolean>((resolve) =>
        setState((cur) => {
          // The replaced question counts as cancelled, so its caller does not wait for ever.
          cur?.resolve(null);
          return { kind: "confirm", title, message, initial: "", resolve: (v) => resolve(v !== null) };
        })
      ),
    []
  );

  const close = useCallback((v: string | null) => {
    setState((cur) => {
      cur?.resolve(v);
      return null;
    });
  }, []);

  return (
    <Ctx.Provider value={{ askInput, askConfirm, state, close }}>
      {children}
    </Ctx.Provider>
  );
}
