// Schermata di sblocco, mostrata all'apertura di un vault che ha la cifratura
// attiva. Si può proseguire senza sbloccare: le note in chiaro restano
// perfettamente usabili, quelle cifrate no — ed è detto qui, non scoperto dopo.
import { useState } from "react";
import { cryptoUnlock } from "../../lib/api";
import Icon from "../shell/Icon";

interface Props {
  vault: string;
  onUnlocked: () => void;
  /** «Continua bloccato»: si lavora sulle note in chiaro. */
  onSkip: () => void;
}

export default function UnlockPanel({ vault, onUnlocked, onSkip }: Props) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (await cryptoUnlock(vault, password)) {
        setPassword("");
        onUnlocked();
      } else {
        setError("Password errata.");
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-overlay">
      <div className="settings-modal unlock-panel">
        <h3>
          <Icon name="lock" size={16} /> Vault cifrato
        </h3>
        <p className="setting-hint">
          Questo vault contiene note cifrate. Inserisci la password per aprirle e per
          includerle in ricerca e tag.
        </p>
        <input
          type="password"
          aria-label="Password del vault"
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void submit();
          }}
        />
        {error && <p className="crypto-error">{error}</p>}
        <div className="settings-actions">
          <button className="btn-secondary" onClick={onSkip} disabled={busy}>
            Continua bloccato
          </button>
          <button
            className="btn-primary"
            onClick={() => void submit()}
            disabled={busy || !password}
          >
            Sblocca
          </button>
        </div>
        <p className="setting-hint">
          Senza sbloccare, le note in chiaro restano usabili; quelle cifrate no.
        </p>
      </div>
    </div>
  );
}
