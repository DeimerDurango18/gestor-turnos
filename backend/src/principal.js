require("dotenv/config");
require("reflect-metadata");

const fs = require("node:fs");
const path = require("node:path");
const { NestFactory } = require("@nestjs/core");
const express = require("express");
const { ModuloAplicacion } = require("./aplicacion.modulo");
const {
  crearMiddlewareCompatibilidad,
} = require("./modulos/compatibilidad/adaptadorCompatibilidad");

let servidorLegado;
let aplicacion;
async function iniciarServidorApi() {
  servidorLegado = await import("./legacy/servidor.js");
  aplicacion = await NestFactory.create(ModuloAplicacion, {
    bodyParser: false,
  });
  const puerto = Number(process.env.PORT || 3000);
  const directorioInterfaz = path.resolve(
    __dirname,
    "../../frontend/dist",
  );
  const archivoEntradaInterfaz = path.join(
    directorioInterfaz,
    "index.html",
  );

  aplicacion.setGlobalPrefix("api");
  aplicacion.use((solicitud, respuesta, siguiente) => {
    respuesta.setHeader("X-Content-Type-Options", "nosniff");
    respuesta.setHeader("Referrer-Policy", "same-origin");
    respuesta.setHeader("X-Frame-Options", "DENY");
    respuesta.setHeader(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=()",
    );
    if (solicitud.headers["x-forwarded-proto"] === "https") {
      respuesta.setHeader("Strict-Transport-Security", "max-age=31536000");
    }
    siguiente();
  });

  if (fs.existsSync(archivoEntradaInterfaz)) {
    aplicacion.use(
      "/interfaz",
      express.static(directorioInterfaz, { index: false }),
    );
    aplicacion.use("/interfaz", (solicitud, respuesta, siguiente) => {
      if (
        solicitud.method !== "GET" ||
        path.extname(solicitud.path)
      ) {
        return siguiente();
      }
      respuesta.sendFile(archivoEntradaInterfaz, (errorEnvioArchivo) => {
        if (errorEnvioArchivo) siguiente(errorEnvioArchivo);
      });
    });
  }

  aplicacion.use(
    crearMiddlewareCompatibilidad(
      servidorLegado.manejarSolicitudLegada,
    ),
  );
  aplicacion.enableShutdownHooks();
  await aplicacion.listen(puerto, "0.0.0.0");
  servidorLegado.iniciarServiciosDeAplicacion(puerto);
  console.log(`Interfaz React disponible en http://localhost:${puerto}/interfaz/`);
}

iniciarServidorApi().catch(async (errorInicio) => {
  console.error("[API NestJS] No se pudo iniciar el servidor:", errorInicio);
  try {
    if (aplicacion) {
      await aplicacion.close();
    } else if (servidorLegado) {
      await servidorLegado.cerrarPersistencia();
    }
  } catch (errorCierre) {
    console.error("[API NestJS] No se pudo cerrar la persistencia:", errorCierre);
  }
  process.exitCode = 1;
});
