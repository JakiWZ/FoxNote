// Sezione «Crittografia» delle Impostazioni.
//
// Deliberatamente **non** un interruttore secco: la cifratura è un compromesso
// reale, e chi la attiva deve vedere pregi e difetti di entrambe le scelte
// *prima*, non scoprirli dopo. Il difetto grosso — password persa, note perse
// per sempre — è scritto senza attenuazioni, perché è vero: una porta di
// servizio renderebbe inutile la cifratura.
import { useCallback, useEffect, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import type { CryptoStatus } from "../../lib/api";
import {
  cryptoChangePassword,
  cryptoExportKeyfile,
  cryptoInit,
  cryptoLock,
  cryptoRotateKey,
  cryptoStatus,
  cryptoUnlock,
} from "../../lib/api";

interface Props {
  vault: string | null;
  /** Notifica al resto dell'app che lo stato di sblocco è cambiato. */
  onChanged?: () => void;
  /** Before «Blocca» drops the key: save and close the decrypted notes. */
  onBeforeLock?: () => Promise<void>;
}

const PRO_CHIARO = [
  "Apribile con qualsiasi editor",
  "Diff git leggibili",
  "Recuperabile senza FoxNote",
  "Ricerca sempre attiva",
];
const CONTRO_CHIARO = [
  "Chi legge il disco legge tutto",
  "Backup e sync vedono il testo",
];
const PRO_CIFRATA = [
  "Illeggibile a chi accede al disco",
  "Argon2id + XChaCha20-Poly1305",
  "Protetta su disco condiviso o backup",
];
const CONTRO_CIFRATA = [
  "Password persa = note perse per sempre",
  "Illeggibile fuori da FoxNote",
  "Git non mostra più differenze utili",
  "Ricerca solo a vault sbloccato",
];

function Confronto() {
  return (
    <div className="crypto-compare">
      <section className="settings-card crypto-choice">
        <h4>
          In chiaro <span className="crypto-tag">predefinito</span>
        </h4>
        <ul>
          {PRO_CHIARO.map((t) => (
            <li key={t} className="pro">
              <span aria-hidden="true">+</span> {t}
            </li>
          ))}
          {CONTRO_CHIARO.map((t) => (
            <li key={t} className="contro">
              <span aria-hidden="true">−</span> {t}
            </li>
          ))}
        </ul>
      </section>

      <section className="settings-card crypto-choice">
        <h4>Cifrata</h4>
        <ul>
          {PRO_CIFRATA.map((t) => (
            <li key={t} className="pro">
              <span aria-hidden="true">+</span> {t}
            </li>
          ))}
          {CONTRO_CIFRATA.map((t) => (
            <li key={t} className="contro">
              <span aria-hidden="true">−</span> {t}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export default function CryptoSettings({ vault, onChanged, onBeforeLock }: Props) {
  const [status, setStatus] = useState<CryptoStatus | null>(null);
  const [pw1, setPw1] = useState("");
  const [pw2, setPw2] = useState("");
  const [oldPw, setOldPw] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /**
   * Timestamp dell'ultimo backup del keyfile per questo vault, o null se non
   * è mai stato esportato. Il keyfile è un punto singolo di rottura: se si
   * corrompe, le note cifrate sono perse anche con la password giusta.
   * Tenere traccia serve a ricordare all'utente di farlo, non a obbligarlo.
   */
  const [backupAt, setBackupAt] = useState<number | null>(null);

  const refresh = useCallback(async () => {
    if (!vault) return;
    try {
      setStatus(await cryptoStatus(vault));
    } catch {
      setStatus(null);
    }
    try {
      const raw = localStorage.getItem(`foxnote.keyfile.backup.${vault}`);
      setBackupAt(raw ? Number(raw) : null);
    } catch {
      setBackupAt(null);
    }
  }, [vault]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /** true se il backup è assente o risale a più di 30 giorni fa. */
  const backupStale = (() => {
    if (!backupAt) return true;
    return Date.now() - backupAt > 30 * 24 * 3600_000;
  })();

  const clearFields = () => {
    setPw1("");
    setPw2("");
    setOldPw("");
  };

  const run = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await fn();
      setMsg(ok);
      clearFields();
      await refresh();
      onChanged?.();
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  if (!vault) {
    return (
      <section className="settings-card">
        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-title">Nessun vault aperto</div>
            <div className="setting-hint">
              Apri un vault per configurare la cifratura delle note.
            </div>
          </div>
        </div>
      </section>
    );
  }

  const attiva = status?.has_keyfile ?? false;

  return (
    <>
      <Confronto />

      <p className="crypto-why">
        La cifratura protegge dal <strong>disco letto da altri</strong> — un backup, una
        cartella condivisa, un portatile rubato. Non protegge da un computer già
        compromesso mentre ci lavori: lì le note sono aperte comunque.
      </p>

      {!attiva && (
        <section className="settings-card">
          <div className="setting-row">
            <div className="setting-info">
              <div className="setting-title">Attiva la cifratura su questo vault</div>
              <div className="setting-hint">
                Crea solo la chiave del vault. <strong>Nessuna nota esistente viene
                cifrata</strong>: sceglierai tu quali, una per una.
              </div>
            </div>
          </div>
          <div className="setting-row">
            <div className="setting-info">
              <div className="setting-title crypto-warning">
                Se perdi la password, le note cifrate sono perse per sempre.
              </div>
              <div className="setting-hint">
                Non esiste alcun recupero, ed è una scelta di progetto: una porta di
                servizio renderebbe inutile la cifratura.
              </div>
            </div>
          </div>
          <div className="setting-row">
            <div className="setting-info">
              <div className="setting-title">Password</div>
            </div>
            <div className="setting-control">
              <input
                type="password"
                aria-label="Password"
                value={pw1}
                onChange={(e) => setPw1(e.target.value)}
              />
            </div>
          </div>
          <div className="setting-row">
            <div className="setting-info">
              <div className="setting-title">Ripeti la password</div>
              <div className="setting-hint">Va digitata due volte, di proposito.</div>
            </div>
            <div className="setting-control">
              <input
                type="password"
                aria-label="Ripeti la password"
                value={pw2}
                onChange={(e) => setPw2(e.target.value)}
              />
            </div>
          </div>
          <div className="setting-row">
            <div className="setting-info" />
            <div className="setting-control">
              <button
                className="btn-primary"
                disabled={busy || pw1.length === 0 || pw1 !== pw2}
                onClick={() =>
                  run(() => cryptoInit(vault, pw1), "Cifratura attivata su questo vault.")
                }
              >
                Attiva la cifratura
              </button>
            </div>
          </div>
          {pw2.length > 0 && pw1 !== pw2 && (
            <div className="setting-row">
              <div className="crypto-error">Le due password non coincidono.</div>
            </div>
          )}
        </section>
      )}

      {attiva && (
        <section className="settings-card">
          <div className="setting-row">
            <div className="setting-info">
              <div className="setting-title">
                Cifratura attiva — vault {status?.unlocked ? "sbloccato" : "bloccato"}
              </div>
              <div className="setting-hint">
                {status?.unlocked
                  ? "Le note cifrate si aprono e rientrano in ricerca e tag."
                  : "Le note cifrate non si aprono e restano fuori da ricerca e tag."}
              </div>
            </div>
            <div className="setting-control">
              {status?.unlocked && (
                <button
                  className="btn-secondary"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await onBeforeLock?.();
                      await cryptoLock();
                    }, "Vault bloccato.")
                  }
                >
                  Blocca
                </button>
              )}
            </div>
          </div>

          <div className="setting-row">
            <div className="setting-info">
              <div className="setting-title">
                {status?.unlocked ? "Cambia password" : "Sblocca il vault"}
              </div>
              <div className="setting-hint">
                {status?.unlocked
                  ? "Riavvolge solo la chiave del vault: le note non vengono ricifrate e restano leggibili."
                  : "Serve la password scelta all'attivazione."}
              </div>
            </div>
            <div className="setting-control">
              <input
                type="password"
                aria-label={status?.unlocked ? "Password attuale" : "Password"}
                value={oldPw}
                onChange={(e) => setOldPw(e.target.value)}
              />
            </div>
          </div>

          {status?.unlocked && (
            <>
              <div className="setting-row">
                <div className="setting-info">
                  <div className="setting-title">Nuova password</div>
                </div>
                <div className="setting-control">
                  <input
                    type="password"
                    aria-label="Nuova password"
                    value={pw1}
                    onChange={(e) => setPw1(e.target.value)}
                  />
                </div>
              </div>
              <div className="setting-row">
                <div className="setting-info">
                  <div className="setting-title">Ripeti la nuova password</div>
                </div>
                <div className="setting-control">
                  <input
                    type="password"
                    aria-label="Ripeti la nuova password"
                    value={pw2}
                    onChange={(e) => setPw2(e.target.value)}
                  />
                </div>
              </div>
            </>
          )}

          <div className="setting-row">
            <div className="setting-info" />
            <div className="setting-control">
              {status?.unlocked ? (
                <button
                  className="btn-primary"
                  disabled={busy || pw1.length === 0 || pw1 !== pw2 || oldPw.length === 0}
                  onClick={() =>
                    run(
                      () => cryptoChangePassword(vault, oldPw, pw1),
                      "Password cambiata. Le note cifrate restano leggibili."
                    )
                  }
                >
                  Cambia password
                </button>
              ) : (
                <button
                  className="btn-primary"
                  disabled={busy || oldPw.length === 0}
                  onClick={() =>
                    run(async () => {
                      const ok = await cryptoUnlock(vault, oldPw);
                      if (!ok) throw new Error("Password errata.");
                    }, "Vault sbloccato.")
                  }
                >
                  Sblocca
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {attiva && (
        <>
          <div className="settings-group-label">Chiave del vault</div>
          <section className="settings-card">
            <div className="setting-row">
              <div className="setting-info">
                <div className="setting-title">Salva una copia della chiave</div>
                <div className="setting-hint">
                  Il file <code>.foxnote-key</code> è un punto singolo di rottura: se
                  si corrompe, le note cifrate sono perse <strong>anche sapendo la
                  password</strong>. La copia va protetta quanto il vault.
                </div>
              </div>
              <div className="setting-control">
                <button
                  className="btn-secondary"
                  disabled={busy}
                  onClick={async () => {
                    const dest = await save({
                      title: "Dove salvare la copia della chiave",
                      defaultPath: "foxnote-key-backup.json",
                    });
                    if (typeof dest === "string") {
                      await run(async () => {
                        await cryptoExportKeyfile(vault, dest);
                        // Registra la data del backup per il promemoria:
                        // ci serves a non rompere le scatole a chi l'ha appena
                        // fatto, e a richiamare chi se n'è dimenticato.
                        try {
                          localStorage.setItem(
                            `foxnote.keyfile.backup.${vault}`,
                            String(Date.now())
                          );
                        } catch {
                          /* localStorage non disponibile: best-effort */
                        }
                        setBackupAt(Date.now());
                      }, "Copia della chiave salvata.");
                    }
                  }}
                >
                  Esporta
                </button>
              </div>
            </div>

            {backupStale && (
              <div className="setting-row">
                <div className="setting-info">
                  <div className="setting-title crypto-warning">
                    {backupAt
                      ? "L'ultimo backup della chiave è vecchio."
                      : "Non hai ancora una copia della chiave."}
                  </div>
                  <div className="setting-hint">
                    Senza un backup sicuro, un keyfile corrotto rende le note
                    cifrate <strong>irrecuperabili anche con la password</strong>.
                    Esporta una copia in un posto protetto.
                  </div>
                </div>
              </div>
            )}

            {status?.unlocked && (
              <div className="setting-row">
                <div className="setting-info">
                  <div className="setting-title">
                    Ruota la chiave
                    {status.key_count > 1 && ` (${status.key_count} chiavi nel vault)`}
                  </div>
                  <div className="setting-hint">
                    Aggiunge una chiave nuova e ci cifra le note da adesso in poi.{" "}
                    <strong>Le note esistenti non vengono toccate</strong>: restano
                    leggibili con la chiave precedente, che resta nel keyfile. Serve se
                    sospetti che la chiave sia stata esposta.
                  </div>
                </div>
                <div className="setting-control">
                  <input
                    type="password"
                    aria-label="Password per ruotare la chiave"
                    value={oldPw}
                    onChange={(e) => setOldPw(e.target.value)}
                  />
                  <button
                    className="btn-secondary"
                    disabled={busy || oldPw.length === 0}
                    onClick={() =>
                      run(
                        () => cryptoRotateKey(vault, oldPw),
                        "Chiave ruotata. Le note esistenti restano leggibili."
                      )
                    }
                  >
                    Ruota
                  </button>
                </div>
              </div>
            )}
          </section>
        </>
      )}

      {err && <p className="crypto-error">{err}</p>}
      {msg && <p className="crypto-ok">{msg}</p>}
    </>
  );
}
