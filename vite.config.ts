import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  root: "web",
  plugins: [react()],
  resolve: { alias: { "@shared": path.resolve(import.meta.dirname, "shared") } },
  server: { port: 5173, proxy: { "/api": "http://localhost:5000" } },
  build: { outDir: "../dist/web", emptyOutDir: true },
});
