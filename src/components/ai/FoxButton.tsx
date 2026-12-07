import { useRef } from "react";
import Icon from "../shell/Icon";
import FoxChat, { type FoxChatState } from "./FoxChat";

interface Props {
  chat: FoxChatState;
  open: boolean;
  setOpen: (open: boolean) => void;
  openSettings: () => void;
  showCircle: boolean;
}

/** The fox circle in the left bar and the chat anchored above it. */
export default function FoxButton({ chat, open, setOpen, openSettings, showCircle }: Props) {
  const circleRef = useRef<HTMLButtonElement>(null);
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
          onClose={() => {
            setOpen(false);
            circleRef.current?.focus();
          }}
        />
      )}
    </div>
  );
}
