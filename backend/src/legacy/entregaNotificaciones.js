import twilio from "twilio";

const escaparHtml = (valor) =>
  String(valor ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

export function crearEnviadorSms({
  env: entorno = process.env,
  fetchImpl: realizarSolicitud = fetch,
  crearClienteTwilio = twilio,
} = {}) {
  let clienteTwilio;

  return async ({ to: destino, message: mensaje }) => {
    const identificadorCuenta = entorno.TWILIO_ACCOUNT_SID;
    const tokenAutorizacion = entorno.TWILIO_AUTH_TOKEN;
    const numeroOrigen = entorno.TWILIO_FROM_NUMBER;
    if (identificadorCuenta && tokenAutorizacion && numeroOrigen) {
      clienteTwilio ||= crearClienteTwilio(
        identificadorCuenta,
        tokenAutorizacion,
      );
      await clienteTwilio.messages.create({
        to: destino,
        from: numeroOrigen,
        body: mensaje,
      });
      return "TWILIO";
    }
    const direccionWebhook = entorno.SMS_WEBHOOK_URL;
    if (direccionWebhook) {
      const respuesta = await realizarSolicitud(direccionWebhook, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(entorno.SMS_WEBHOOK_TOKEN
            ? { Authorization: `Bearer ${entorno.SMS_WEBHOOK_TOKEN}` }
            : {}),
        },
        body: JSON.stringify({ to: destino, message: mensaje }),
      });
      if (!respuesta.ok)
        throw new Error(`El proveedor SMS respondió ${respuesta.status}.`);
      return "WEBHOOK";
    }
    throw new Error("No hay un proveedor SMS configurado.");
  };
}

export function hayProveedorSmsConfigurado(entorno = process.env) {
  const twilioCompleto =
    entorno.TWILIO_ACCOUNT_SID &&
    entorno.TWILIO_AUTH_TOKEN &&
    entorno.TWILIO_FROM_NUMBER;
  return Boolean(twilioCompleto || entorno.SMS_WEBHOOK_URL);
}

export function crearEnviadorSmsRecuperacion({
  env: entorno = process.env,
  sendSms: enviarSms = crearEnviadorSms({ env: entorno }),
  minutosVencimiento = 10,
} = {}) {
  return async ({ to: destino, code: codigo }) => {
    if (!hayProveedorSmsConfigurado(entorno)) return false;
    await enviarSms({
      to: destino,
      message: `Gestor de Turnos: tu código para restablecer la contraseña es ${codigo}. Vence en ${minutosVencimiento} minutos.`,
    });
    return true;
  };
}

export function construirContenidoNotificacion(notificacion, direccionBase = "") {
  const titulo = notificacion?.type || "AVISO";
  const mensaje = notificacion?.message || "";
  const enlace =
    direccionBase && notificacion?.relatedId
      ? `${direccionBase}/?notification=${encodeURIComponent(notificacion.relatedId)}`
      : "";
  const texto = [
    mensaje,
    enlace ? `Ver detalle: ${enlace}` : "",
    "Gestor de Turnos",
  ]
    .filter(Boolean)
    .join("\n\n");
  return {
    subject: `Gestor de Turnos: ${titulo}`,
    text: texto,
    html: `<p>${escaparHtml(mensaje)}</p>${enlace ? `<p><a href="${escaparHtml(enlace)}">Ver detalle</a></p>` : ""}<p>Gestor de Turnos</p>`,
  };
}

export function resolverDestinatariosNotificacion(notificacion, baseDatos) {
  const configuracion = baseDatos?.settings || {};
  if (configuracion.workflowNotificationsEnabled === false) return [];
  const eventosNotificacion = configuracion.workflowNotificationEvents || {};
  if (eventosNotificacion[notificacion?.type] === false) return [];
  const configuracionCanales = configuracion.notificationChannels || {
    EMAIL: true,
    SMS: false,
  };
  const preferenciasNotificacion = configuracion.notificationPreferences || {};
  const usuariosActivos = (baseDatos?.users || []).filter(
    (usuario) => usuario.active !== false,
  );
  const colaboradores = baseDatos?.employees || [];
  let usuariosCandidatos = [];
  if (notificacion?.userId)
    usuariosCandidatos = usuariosActivos.filter(
      (usuario) => usuario.id === notificacion.userId,
    );
  if (!usuariosCandidatos.length && notificacion?.employeeId)
    usuariosCandidatos = usuariosActivos.filter(
      (usuario) => usuario.employeeId === notificacion.employeeId,
    );
  if (!usuariosCandidatos.length && notificacion?.audience === "ADMIN")
    usuariosCandidatos = usuariosActivos.filter(
      (usuario) => usuario.role === "ADMIN",
    );
  if (!usuariosCandidatos.length && notificacion?.audience === "ALL")
    usuariosCandidatos = usuariosActivos;
  const destinatarios = [];
  const clavesVistas = new Set();
  for (const usuario of usuariosCandidatos) {
    const colaborador = colaboradores.find(
      (elemento) => elemento.id === usuario.employeeId,
    );
    const preferenciasUsuario =
      preferenciasNotificacion[usuario.id] ||
      preferenciasNotificacion[usuario.employeeId] ||
      (notificacion?.audience === "ADMIN"
        ? preferenciasNotificacion["role:ADMIN"]
        : {}) ||
      {};
    const canales = [];
    const correo = usuario.email || colaborador?.email || "";
    const telefono = usuario.phone || colaborador?.phone || "";
    if (
      configuracionCanales.EMAIL !== false &&
      preferenciasUsuario.email !== false &&
      correo
    )
      canales.push({ channel: "EMAIL", destination: correo });
    if (
      configuracionCanales.SMS === true &&
      preferenciasUsuario.sms === true &&
      telefono
    )
      canales.push({ channel: "SMS", destination: telefono });
    const clave = `${usuario.id}:${canales.map((canal) => canal.channel).join(",")}`;
    if (canales.length && !clavesVistas.has(clave)) {
      clavesVistas.add(clave);
      destinatarios.push({
        userId: usuario.id,
        employeeId: usuario.employeeId,
        channels: canales,
      });
    }
  }
  return destinatarios;
}

export async function entregarNotificacionDeFlujo(
  notificacion,
  baseDatos,
  dependencias,
) {
  const destinatarios = resolverDestinatariosNotificacion(notificacion, baseDatos);
  const contenidoNotificacion = construirContenidoNotificacion(
    notificacion,
    dependencias.baseUrl || "",
  );
  const canalesEnviados = [];
  const erroresEnvio = [];
  for (const destinatario of destinatarios) {
    for (const { channel: canal, destination: destino } of destinatario.channels) {
      try {
        if (canal === "EMAIL") {
          if (!dependencias.mailTransporter)
            throw new Error("SMTP no configurado.");
          await dependencias.mailTransporter.sendMail({
            from: dependencias.mailFrom,
            to: destino,
            subject: contenidoNotificacion.subject,
            text: contenidoNotificacion.text,
            html: contenidoNotificacion.html,
          });
        } else if (canal === "SMS") {
          if (!dependencias.sendSms) throw new Error("SMS no configurado.");
          await dependencias.sendSms({
            to: destino,
            message: contenidoNotificacion.text,
          });
        }
        canalesEnviados.push(canal);
      } catch (error) {
        erroresEnvio.push(String(error?.message || error).slice(0, 300));
      }
    }
  }
  const estadoEntrega = erroresEnvio.length
    ? canalesEnviados.length
      ? "PARCIAL"
      : "FALLIDA"
    : canalesEnviados.length
      ? "ENVIADA"
      : "OMITIDA";
  notificacion.delivery = {
    status: estadoEntrega,
    attempts: Number(notificacion.delivery?.attempts || 0) + 1,
    channels: [...new Set(canalesEnviados)],
    error: erroresEnvio.join("; ").slice(0, 500),
    sentAt: new Date().toISOString(),
  };
  return notificacion.delivery;
}
