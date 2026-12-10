export async function solicitarApi(ruta, opciones = {}) {
  const respuesta = await fetch(ruta, {
    ...opciones,
    headers: {
      "Content-Type": "application/json",
      ...opciones.headers,
    },
  });
  let datos;

  try {
    datos = await respuesta.json();
  } catch {
    throw new Error("El servidor devolvió una respuesta inválida.");
  }

  if (!respuesta.ok) {
    const errorSolicitud = new Error(
      datos.error || `La solicitud falló (${respuesta.status}).`,
    );
    errorSolicitud.status = respuesta.status;
    throw errorSolicitud;
  }
  return datos;
}
