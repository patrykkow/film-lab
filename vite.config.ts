import { defineConfig } from "vite";

// Relative base so the build works on GitHub Pages under /<repo>/ without hard-coding the name.
export default defineConfig({
  base: "./",
  build: { target: "es2022" },
});
