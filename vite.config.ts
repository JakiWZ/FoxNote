import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import pkg from "./package.json";

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(async () => ({
  plugins: [react()],

  // Mermaid only pulls in elkjs (~1.5 MB) for diagrams that ask for the ELK
  // layout. FoxNote always renders with dagre, so ELK is replaced by a stub.
  resolve: {
    alias: { "elkjs/lib/elk.bundled.js": fileURLToPath(new URL("./src/lib/elkStub.ts", import.meta.url)) },
  },

  // Inject the package version as a build-time constant so the UI can show it
  // synchronously, with no IPC round-trip. In the Tauri runtime we still call
  // getVersion() to pick up the version recorded in tauri.conf.json (the two
  // are kept in sync), but this gives an instant fallback for dev/preview/tests.
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
