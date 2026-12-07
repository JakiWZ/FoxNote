import { useRef } from "react";
import Icon from "../shell/Icon";
import { hasLocalAi } from "../../lib/platform";
import FoxChat, { type FoxChatState } from "./FoxChat";

interface Props {
  chat: FoxChatState;
  open: boolean;
  setOpen: (open: boolean) => void;
  openSettings: () => void;
  showFox: boolean;
  // Where focus goes on close when there is no circle to return to.
  focusFallback: () => void;
  askConfirm: (title: string, message?: string) => Promise<boolean>;
}

/** The fox circle in the right bar and the chat anchored above it. */
export default function FoxButton({ chat, open, setOpen, openSettings, showFox, focusFallback, askConfirm }: Props) {
  const circleRef = useRef<HTMLButtonElement>(null);
  const showCircle = showFox && hasLocalAi();
  return (
    <div className="fox-anchor">
      {showCircle && (
        <button
          ref={circleRef}
          className={`fox-ai${chat.busy ? " busy" : ""}`}
          aria-label="Apri la volpe IA"
          aria-expanded={open}
          title="Volpe IA"
          onClick={() => setOpen(!open)}
        >
          <Icon name="foxFace" size={16} />
        </button>
      )}
      {/* Rendered even with the circle hidden, so the palette can still open it. */}
      {open && (
        <FoxChat
          chat={chat}
          openSettings={openSettings}
          askConfirm={askConfirm}
          onClose={() => {
            setOpen(false);
            if (circleRef.current) circleRef.current.focus();
            else focusFallback();
          }}
        />
      )}
    </div>
  );
}
