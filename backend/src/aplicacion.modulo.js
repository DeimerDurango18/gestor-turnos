const { Module } = require("@nestjs/common");
const { ModuloEstado } = require("./modulos/estado/estado.modulo");
const { ProveedorCierrePersistencia } = require("./modulos/cicloVida/proveedorCicloVida");

class ModuloAplicacion {}

Module({
  imports: [ModuloEstado],
  providers: [ProveedorCierrePersistencia],
})(ModuloAplicacion);

module.exports = { ModuloAplicacion };
