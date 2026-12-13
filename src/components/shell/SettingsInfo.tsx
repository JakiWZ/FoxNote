import { useEffect, useState } from "react";
import Icon from "./Icon";
import appIcon from "../../../assets/logo/foxnote-icon.svg";
import { Row } from "./settingDefs";
import { APP_VERSION, fetchAppVersion } from "../../lib/version";

const REPO_URL = "https://github.com/JakiWZ/FoxNote";

/** The "Info" category: app identity, version, repo link, update check. */
export default function SettingsInfo() {
  const [version, setVersion] = useState(APP_VERSION);
  const [checkState, setCheckState] = useState<
    | { kind: "idle" }
    | { kind: "checking" }
    | { kind: "up-to-date" }
    | { kind: "available"; version: string }
    | { kind: "error"; msg: string }
  >({ kind: "idle" });

  useEffect(() => {
    let cancelled = false;
    fetchAppVersion().then((v) => {
      if (!cancelled && v) setVersion(v);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const doCheck = async () => {
    setCheckState({ kind: "checking" });
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
      setCheckState({
        kind: "error",
        msg: "Disponibile solo nell'app installata (non in anteprima browser).",
      });
      return;
    }
    try {
      const { check } = await import("@tauri-apps/plugin-updater");
      const update = await check();
      if (update) {
        setCheckState({ kind: "available", version: update.version });
        window.dispatchEvent(
          new CustomEvent("foxnote:update-available", {
            detail: {
              version: update.version,
              currentVersion: update.currentVersion,
              body: update.body,
            },
          })
        );
      } else {
        setCheckState({ kind: "up-to-date" });
      }
    } catch (e) {
      setCheckState({ kind: "error", msg: String(e) });
    }
  };

  const [notices, setNotices] = useState<string | null>(null);
  const toggleNotices = async () => {
    if (notices !== null) return setNotices(null);
    const text = await fetch("/THIRD-PARTY-NOTICES.txt").then((r) => r.text()).catch(() => "");
    // Without the file the app's own page comes back: `npm run build` writes it, `npm run dev` does not.
    setNotices(text.startsWith("FoxNote includes") ? text : "Disponibile solo nell'app compilata.");
  };

  const openRepo = async () => {
    try {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl(REPO_URL);
    } catch {
      window.open(REPO_URL, "_blank");
    }
  };

  return (
    <div className="settings-info">
      <div className="settings-info-brand">
        <img src={appIcon} width={64} height={64} alt="" />
        <div>
          <div className="settings-info-name">FoxNote</div>
          <div className="settings-info-version">v{version}</div>
        </div>
      </div>

      <section className="settings-card">
        <Row title="Versione" hint="Numero di release dell'app installata.">
          <code className="settings-info-code">v{version}</code>
        </Row>
        <Row
          title="Codice sorgente"
          hint="Il progetto è open source. Segnala bug o proponi funzionalità su GitHub."
        >
          <button className="btn-secondary" onClick={openRepo}>
            <Icon name="branch" size={13} /> Apri repo
          </button>
        </Row>
        <Row
          title="Licenze di terze parti"
          hint="I programmi e le librerie inclusi in FoxNote, con le loro licenze."
        >
          <button className="btn-secondary" aria-expanded={notices !== null} onClick={toggleNotices}>
            {notices === null ? "Mostra" : "Nascondi"}
          </button>
        </Row>
        {notices !== null && <pre className="settings-info-notices" tabIndex={0}>{notices}</pre>}
        <Row
          title="Aggiornamenti"
          hint="Verifica se è disponibile una versione più recente."
        >
          <button
            className="btn-secondary"
            onClick={doCheck}
            disabled={checkState.kind === "checking"}
          >
            {checkState.kind === "checking" ? "Controllo…" : "Controlla ora"}
          </button>
        </Row>
      </section>

      {checkState.kind === "available" && (
        <p className="hint" style={{ color: "var(--accent)" }}>
          Aggiornamento disponibile: v{checkState.version}. Riavvia l'app per
          applicarlo.
        </p>
      )}
      {checkState.kind === "up-to-date" && (
        <p className="hint">FoxNote è aggiornato.</p>
      )}
      {checkState.kind === "error" && (
        <p className="hint" style={{ color: "var(--danger)" }}>
          Controllo non riuscito: {checkState.msg}
        </p>
      )}

      <section className="settings-card">
        <Row title="Licenza" hint="Rilasciato sotto licenza MIT.">
          <span className="settings-info-code">MIT © 2026 FoxNote</span>
        </Row>
      </section>
    </div>
  );
}
