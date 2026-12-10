require("reflect-metadata");

const test = require("node:test");
const assert = require("node:assert/strict");
const { Module } = require("@nestjs/common");
const { NestFactory } = require("@nestjs/core");
const { ControladorEstado } = require("../src/modulos/estado/estado.controlador");

class ModuloPruebaEstado {}

Module({
  controllers: [ControladorEstado],
})(ModuloPruebaEstado);

test("expone el estado de NestJS mediante la ruta de salud", async () => {
  const aplicacion = await NestFactory.create(ModuloPruebaEstado, {
    logger: false,
  });
  aplicacion.setGlobalPrefix("api");
  await aplicacion.listen(0, "127.0.0.1");

  try {
    const direccion = aplicacion.getHttpServer().address();
    const respuesta = await fetch(
      `http://127.0.0.1:${direccion.port}/api/health`,
    );

    assert.equal(respuesta.status, 200);
    assert.deepEqual(await respuesta.json(), {
      status: "ok",
      servicio: "api-nest",
      ok: true,
      app: "Gestor de Turnos",
      version: "0.1.0",
    });
  } finally {
    await aplicacion.close();
  }
});
