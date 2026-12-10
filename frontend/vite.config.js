import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

const directorioRaiz = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

export default defineConfig(({ mode: modo }) => {
  const entorno = loadEnv(modo, directorioRaiz, "PORT");
  const puertoApi = entorno.PORT || "3000";

  return {
    base: "/interfaz/",
    plugins: [react()],
    server: {
      port: 5173,
      proxy: {
        "/api": `http://127.0.0.1:${puertoApi}`,
      },
    },
  };
});
