import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test-setup.ts"],
    globals: false,
    // Vitest empties CSS files by default, even `?raw`: hardening.test.ts reads this one.
    css: { include: [/src\/styles\.css/] },
    include: ["src/**/*.test.{ts,tsx}"],
    // e2e needs a real binary + tauri-driver; run it with `npm run test:e2e`.
    exclude: ["e2e/**"],
  },
});
