import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: resolve("src/renderer"),
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 4173,
    strictPort: true,
  },
  define: {
    "import.meta.env.VITE_CONTROL_ROOM_FIXTURE": JSON.stringify("1"),
  },
  resolve: {
    alias: {
      "@renderer": resolve("src/renderer"),
      "@shared": resolve("src/shared"),
    },
  },
});
