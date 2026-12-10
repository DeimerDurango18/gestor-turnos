class ProveedorCierrePersistencia {
  async onApplicationShutdown() {
    const servidorLegado = await import("../../legacy/servidor.js");
    await servidorLegado.cerrarPersistencia();
  }
}

module.exports = { ProveedorCierrePersistencia };
