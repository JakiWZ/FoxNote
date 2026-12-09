// App version helpers. The synchronous `APP_VERSION` is the build-time value
// from package.json (injected by Vite via `define`). In the Tauri runtime we
// also expose `fetchAppVersion()` which prefers getVersion() — that reads from
// tauri.conf.json, which is the authoritative number shipped to users. The two
// are kept in sync, so APP_VERSION alone is correct in dev/tests/browser.

export const APP_VERSION: string =
  typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "0.0.0";

/**
 * Resolve the version shown in the UI. Inside Tauri this reads the bundled
 * version from tauri.conf.json; everywhere else (vitest, `vite preview`,
 * plain browser) it falls back to the build-time constant.
 */
export async function fetchAppVersion(): Promise<string> {
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    try {
      const { getVersion } = await import("@tauri-apps/api/app");
      return await getVersion();
    } catch {
      /* fall through to APP_VERSION */
    }
  }
  return APP_VERSION;
}
