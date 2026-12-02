import { defineConfig } from "vite";
import { cpSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

function copyTesseractAssets() {
  return {
    name: "copy-tesseract-assets",
    writeBundle(options) {
      const outDir = options.dir || "dist";
      const target = resolve(outDir, "tesseract");
      mkdirSync(target, { recursive: true });
      cpSync(resolve(process.cwd(), "node_modules/tesseract.js/dist/worker.min.js"), resolve(target, "worker.min.js"));
      cpSync(resolve(process.cwd(), "node_modules/tesseract.js-core"), resolve(target, "core"), { recursive: true });
    }
  };
}

export default defineConfig({
  plugins: [copyTesseractAssets()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
    target: "es2022"
  },
  server: {
    host: "0.0.0.0"
  }
});
