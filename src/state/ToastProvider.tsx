// Toast / notification context. App.tsx used to hold the timer and the box
// markup; lifting it here lets any hook show a transient message without
// being wired through props.
import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react";

interface ToastCtx {
  toast: string | null;
  notify: (msg: string) => void;
  dismiss: () => void;
}

const Ctx = createContext<ToastCtx | null>(null);

export function useToast() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useToast must be used inside <ToastProvider>");
  return v;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(null), 4500);
  }, []);

  const dismiss = useCallback(() => setToast(null), []);

  return (
    <Ctx.Provider value={{ toast, notify, dismiss }}>{children}</Ctx.Provider>
  );
}
