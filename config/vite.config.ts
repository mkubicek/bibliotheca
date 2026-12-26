import { build } from "esbuild";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

const client = path.resolve(import.meta.dirname, "../src/client");

export default defineConfig({
  root: client,
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "document-readers",
      apply: "build",
      async generateBundle(options) {
        if (options.dir?.endsWith("demo")) return;
        const result = await build({
          entryPoints: [path.join(client, "pdf-reader.ts")],
          write: false,
          bundle: true,
          minify: true,
          format: "esm",
          target: "es2022",
        });
        this.emitFile({
          type: "asset",
          fileName: "pdf-reader.js",
          source: result.outputFiles[0].contents,
        });
      },
    },
  ],
  resolve: {
    alias: {
      "@": client,
    },
  },
  build: {
    outDir: "../../dist/client",
    emptyOutDir: true,
  },
});
