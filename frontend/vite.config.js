import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// Requests to /api are forwarded to the Python backend
export default defineConfig({
  plugins: [react()],
  server: { proxy: { "/api": { target: "http://127.0.0.1:8000", rewrite: p => p.replace(/^\/api/, "") } } }
});
