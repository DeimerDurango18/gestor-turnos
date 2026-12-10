require("reflect-metadata");

const test = require("node:test");
const assert = require("node:assert/strict");
const { Module } = require("@nestjs/common");
const { NestFactory } = require("@nestjs/core");
const { ControladorEstado } = require("../src/modulos/estado/estado.controlador");
const {
  crearMiddlewareCompatibilidad,
} = require("../src/modulos/compatibilidad/adaptadorCompatibilidad");

class ModuloPruebaCompatibilidad {}

Module({
  controllers: [ControladorEstado],
})(ModuloPruebaCompatibilidad);

test("deja que NestJS responda la comprobación de salud", () => {
  let solicitudLegadaRecibida = false;
  let continuaHaciaNest = false;
  const middleware = crearMiddlewareCompatibilidad(() => {
    solicitudLegadaRecibida = true;
  });

  middleware(
    { method: "GET", path: "/api/health" },
    {},
    () => {
      continuaHaciaNest = true;
    },
  );

  assert.equal(continuaHaciaNest, true);
  assert.equal(solicitudLegadaRecibida, false);
});

test("envía rutas existentes al adaptador y conserva su respuesta", async () => {
  const respuesta = {};
  let solicitudRecibida;
  const middleware = crearMiddlewareCompatibilidad(async (solicitud, salida) => {
    solicitudRecibida = solicitud;
    assert.equal(salida, respuesta);
  });
  const solicitud = { method: "GET", path: "/api/employees" };

  await middleware(solicitud, respuesta, assert.fail);

  assert.equal(solicitudRecibida, solicitud);
});

test("propaga al manejador de errores los fallos de la aplicación anterior", async () => {
  const errorEsperado = new Error("Fallo de prueba");
  let errorPropagado;
  const middleware = crearMiddlewareCompatibilidad(() => {
    throw errorEsperado;
  });

  await middleware(
    { method: "POST", path: "/api/employees" },
    {},
    (error) => {
      errorPropagado = error;
    },
  );

  assert.equal(errorPropagado, errorEsperado);
});

test("NestJS conserva la ruta de salud y delega las demás rutas antiguas", async () => {
  const aplicacion = await NestFactory.create(ModuloPruebaCompatibilidad, {
    bodyParser: false,
    logger: false,
  });
  const rutasLegadas = [];
  aplicacion.setGlobalPrefix("api");
  aplicacion.use(
    crearMiddlewareCompatibilidad(async (solicitud, respuesta) => {
      rutasLegadas.push(solicitud.url);
      respuesta.writeHead(200, { "Content-Type": "application/json" });
      respuesta.end(JSON.stringify({ ruta: solicitud.url }));
    }),
  );
  await aplicacion.listen(0, "127.0.0.1");

  try {
    const direccion = aplicacion.getHttpServer().address();
    const baseUrl = `http://127.0.0.1:${direccion.port}`;
    const respuestaSalud = await fetch(`${baseUrl}/api/health`);
    const respuestaEmpleados = await fetch(`${baseUrl}/api/employees`);

    assert.equal(respuestaSalud.status, 200);
    assert.equal((await respuestaSalud.json()).servicio, "api-nest");
    assert.equal(respuestaEmpleados.status, 200);
    assert.deepEqual(await respuestaEmpleados.json(), {
      ruta: "/api/employees",
    });
    assert.deepEqual(rutasLegadas, ["/api/employees"]);
  } finally {
    await aplicacion.close();
  }
});
