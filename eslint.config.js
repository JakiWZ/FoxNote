// Configurazione ESLint piatta (flat config), focused su TypeScript e React.
// Partiamo permissivi: regole che non cambiano il comportamento, solo stile
// evidente (no var, no console in produzione, no tipi any inferiti).
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";

export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "node_modules/**",
      "src-tauri/**",
      "e2e/**",
      "demo-vault/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    plugins: {
      "react-hooks": reactHooks,
    },
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: "module",
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    rules: {
      // Queste sono regole che il progetto già rispetta: attivarle rende
      // visibile una regressione in CI senza rompere il flusso esistente.
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/no-explicit-any": "off",
      "no-console": ["warn", { allow: ["warn", "error"] }],
      "prefer-const": "error",
      eqeqeq: ["error", "smart"],
      // exhaustive-deps resta "warn" (non "error"): i casi in cui si
      // disattiva di proposito sono molti, e averlo come hard error li
      // trasformerebbe tutti in eslint-disable commenti.
      "react-hooks/exhaustive-deps": "warn",
      "react-hooks/rules-of-hooks": "error",
    },
  },
);

