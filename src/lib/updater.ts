// Minimal startup update-check using tauri-plugin-updater.
// Kept deliberately UI-free (no App.tsx state) — dispatches a DOM CustomEvent
// so a future UI layer can subscribe without this module depending on React.
// Update: `window.addEventListener("foxnote:update-available", (e) => ...)`.

export interface UpdateAvailableDetail {
  version: string;
  currentVersion: string;
  body?: string;
}

export async function checkForUpdates(): Promise<void> {
  // Only meaningful inside the Tauri runtime; no-op in a plain browser/dev preview.
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;

  try {
    const { check } = await import("@tauri-apps/plugin-updater");
    const update = await check();
    if (update) {
      console.log(
        `[updater] Aggiornamento disponibile: ${update.version} (corrente: ${update.currentVersion})`,
      );
      window.dispatchEvent(
        new CustomEvent<UpdateAvailableDetail>("foxnote:update-available", {
          detail: {
            version: update.version,
            currentVersion: update.currentVersion,
            body: update.body,
          },
        }),
      );
    } else {
      console.log("[updater] Nessun aggiornamento disponibile.");
    }
  } catch (err) {
    // Non-fatal: e.g. no network, no pubkey configured yet, or dev environment.
    console.log("[updater] Controllo aggiornamenti non riuscito:", err);
  }
}
