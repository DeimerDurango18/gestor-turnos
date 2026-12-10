import test from "node:test";
import assert from "node:assert/strict";
import {
  construirContenidoNotificacion,
  resolverDestinatariosNotificacion,
  entregarNotificacionDeFlujo,
  crearEnviadorSms,
  crearEnviadorSmsRecuperacion,
} from "../../src/legacy/entregaNotificaciones.js";

function crearBaseDatos() {
  return {
    users: [
      {
        id: "u1",
        name: "Admin",
        role: "ADMIN",
        email: "admin@example.com",
        phone: "+573001112233",
        active: true,
      },
      {
        id: "u2",
        name: "Luis",
        role: "VIEWER",
        employeeId: "e1",
        email: "luis@example.com",
        phone: "+573009998877",
        active: true,
      },
    ],
    employees: [{ id: "e1", name: "Luis", email: "luis@example.com", phone: "+573009998877" }],
    settings: {
      workflowNotificationsEnabled: true,
      notificationChannels: { EMAIL: true, SMS: true },
      notificationPreferences: { u2: { sms: true } },
      workflowNotificationEvents: {},
    },
  };
}

test("construye el contenido de notificación en texto y HTML seguro", () => {
  const resultado = construirContenidoNotificacion(
    { type: "ABSENCE_REQUEST", message: "Nueva <ausencia>", relatedId: "a1" },
    "https://turnos.example.com",
  );
  assert.equal(resultado.subject, "Gestor de Turnos: ABSENCE_REQUEST");
  assert.ok(resultado.text.includes("Nueva <ausencia>"));
  assert.ok(resultado.text.includes("notification=a1"));
  assert.ok(resultado.html.includes("&lt;ausencia&gt;"));
});

test("resuelve destinatarios según canales y preferencias configurados", () => {
  const baseDatos = crearBaseDatos();
  const destinatarios = resolverDestinatariosNotificacion(
    { userId: "u2", type: "ABSENCE_REQUEST" },
    baseDatos,
  );
  assert.equal(destinatarios.length, 1);
  assert.deepEqual(
    destinatarios[0].channels.map((canal) => canal.channel),
    ["EMAIL", "SMS"],
  );
  baseDatos.settings.notificationChannels.SMS = false;
  assert.equal(
    resolverDestinatariosNotificacion(
      { userId: "u2", type: "ABSENCE_REQUEST" },
      baseDatos,
    )[0]
      .channels.length,
    1,
  );
  baseDatos.settings.workflowNotificationEvents.ABSENCE_REQUEST = false;
  assert.equal(
    resolverDestinatariosNotificacion(
      { userId: "u2", type: "ABSENCE_REQUEST" },
      baseDatos,
    )
      .length,
    0,
  );
});

test("entrega notificaciones y registra el resultado sin propagar fallos del proveedor", async () => {
  const notificacion = {
    id: "n1",
    type: "SWAP_REQUEST",
    message: "Hay una solicitud",
    userId: "u2",
    delivery: { status: "PENDIENTE", attempts: 0 },
  };
  const mensajesEnviados = [];
  const resultadoEntrega = await entregarNotificacionDeFlujo(
    notificacion,
    crearBaseDatos(),
    {
      mailTransporter: {
        sendMail: async (mensaje) =>
          mensajesEnviados.push(`EMAIL:${mensaje.to}`),
      },
      mailFrom: "no-reply@example.com",
      sendSms: async ({ to }) => mensajesEnviados.push(`SMS:${to}`),
    },
  );
  assert.equal(resultadoEntrega.status, "ENVIADA");
  assert.equal(resultadoEntrega.attempts, 1);
  assert.deepEqual(mensajesEnviados, ["EMAIL:luis@example.com", "SMS:+573009998877"]);
});

test("envía SMS por webhook cuando Twilio no está configurado", async () => {
  const solicitudesRealizadas = [];
  const enviarSms = crearEnviadorSms({
    env: { SMS_WEBHOOK_URL: "https://sms.example.com/send", SMS_WEBHOOK_TOKEN: "t" },
    fetchImpl: async (url, options) => {
      solicitudesRealizadas.push({ url, options });
      return { ok: true, status: 200 };
    },
  });
  const proveedor = await enviarSms({ to: "+573001112233", message: "Hola" });
  assert.equal(proveedor, "WEBHOOK");
  assert.equal(solicitudesRealizadas.length, 1);
  assert.equal(
    solicitudesRealizadas[0].options.headers.Authorization,
    "Bearer t",
  );
});

test("envía SMS mediante el SDK oficial de Twilio cuando hay credenciales", async () => {
  const mensajesTwilio = [];
  const clientesCreados = [];
  const enviarSms = crearEnviadorSms({
    env: {
      TWILIO_ACCOUNT_SID: "AC123",
      TWILIO_AUTH_TOKEN: "token-prueba",
      TWILIO_FROM_NUMBER: "+15005550006",
    },
    crearClienteTwilio: (identificadorCuenta, tokenAutorizacion) => {
      clientesCreados.push({ identificadorCuenta, tokenAutorizacion });
      return {
        messages: {
          create: async (mensaje) => mensajesTwilio.push(mensaje),
        },
      };
    },
  });

  const proveedor = await enviarSms({
    to: "+573001112233",
    message: "Código de prueba",
  });

  assert.equal(proveedor, "TWILIO");
  assert.deepEqual(clientesCreados, [
    { identificadorCuenta: "AC123", tokenAutorizacion: "token-prueba" },
  ]);
  assert.deepEqual(mensajesTwilio, [
    {
      to: "+573001112233",
      from: "+15005550006",
      body: "Código de prueba",
    },
  ]);
});

test("envía códigos de recuperación por el mismo cliente Twilio", async () => {
  const entorno = {
    TWILIO_ACCOUNT_SID: "AC123",
    TWILIO_AUTH_TOKEN: "token-prueba",
    TWILIO_FROM_NUMBER: "+15005550006",
  };
  const mensajesTwilio = [];
  const enviarSms = crearEnviadorSms({
    env: entorno,
    crearClienteTwilio: () => ({
      messages: {
        create: async (mensaje) => mensajesTwilio.push(mensaje),
      },
    }),
  });
  const enviarCodigo = crearEnviadorSmsRecuperacion({
    env: entorno,
    sendSms: enviarSms,
    minutosVencimiento: 10,
  });

  assert.equal(
    await enviarCodigo({ to: "+573001112233", code: "123456" }),
    true,
  );
  assert.deepEqual(mensajesTwilio, [
    {
      to: "+573001112233",
      from: "+15005550006",
      body: "Gestor de Turnos: tu código para restablecer la contraseña es 123456. Vence en 10 minutos.",
    },
  ]);
});

test("no marca como enviado el código SMS si no hay proveedor configurado", async () => {
  const enviarCodigo = crearEnviadorSmsRecuperacion({
    env: {},
    sendSms: async () => assert.fail("No debe intentar enviar sin proveedor."),
  });

  assert.equal(
    await enviarCodigo({ to: "+573001112233", code: "123456" }),
    false,
  );
});
