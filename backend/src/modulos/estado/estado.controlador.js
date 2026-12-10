const { Controller, Get } = require("@nestjs/common");

class ControladorEstado {
  consultarEstado() {
    return {
      status: "ok",
      servicio: "api-nest",
      ok: true,
      app: "Gestor de Turnos",
      version: "0.1.0",
    };
  }
}

const descriptorConsultaEstado = Object.getOwnPropertyDescriptor(
  ControladorEstado.prototype,
  "consultarEstado",
);
Get()(ControladorEstado.prototype, "consultarEstado", descriptorConsultaEstado);
Controller("health")(ControladorEstado);

module.exports = { ControladorEstado };
