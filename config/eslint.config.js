import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";

export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "node_modules/**",
      ".pi/**",
      ".playwright-data/**",
      "playwright-report/**",
      "test-results/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["src/client/**/*.{ts,tsx}", "demo/**/*.{js,ts,tsx}"],
    languageOptions: { globals: globals.browser },
    plugins: { "react-hooks": reactHooks, "react-refresh": reactRefresh },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-hooks/set-state-in-effect": "off",
      "react-refresh/only-export-components": [
        "warn",
        { allowConstantExport: true },
      ],
    },
  },
  {
    files: ["src/client/public/sw.js"],
    languageOptions: { globals: globals.serviceworker },
  },
  {
    files: ["src/server/**/*.ts", "config/*.ts"],
    languageOptions: { globals: globals.node },
  },
  {
    files: ["tests/**/*.ts", "scripts/*.mjs"],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
);
