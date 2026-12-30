import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "YOGAOS_");
  const apiTarget = env.YOGAOS_API_TARGET || "http://127.0.0.1:8000";
  return {
    plugins: [react(), tailwindcss()],
    server: {
      port: 3000,
      strictPort: true,
      proxy: {
        "/api/v1": apiTarget,
        "/docs": apiTarget,
        "/redoc": apiTarget,
        "/openapi.json": apiTarget,
        "/health": apiTarget,
        "/ui": apiTarget,
      },
    },
  };
});
