const { Module } = require("@nestjs/common");
const { ControladorEstado } = require("./estado.controlador");

class ModuloEstado {}

Module({
  controllers: [ControladorEstado],
})(ModuloEstado);

module.exports = { ModuloEstado };
