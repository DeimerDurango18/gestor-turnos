function crearMiddlewareCompatibilidad(manejarSolicitudLegada) {
  return function delegarSolicitudLegada(solicitud, respuesta, siguiente) {
    if (
      solicitud.method === "GET" &&
      solicitud.path === "/api/health"
    ) {
      return siguiente();
    }

    return Promise.resolve()
      .then(() => manejarSolicitudLegada(solicitud, respuesta))
      .catch(siguiente);
  };
}

module.exports = { crearMiddlewareCompatibilidad };
