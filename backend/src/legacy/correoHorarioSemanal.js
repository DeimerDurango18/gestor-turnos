import {
  buildWeeklyDirectoryFilename,
  buildPublishedWeeklyDirectoryWorkbook,
} from "./directorioSemanal.js";
import { isValidEmail } from "./horario.js";

const WEEKDAY_NUMBERS = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function zonedDateParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return {
    weekday: WEEKDAY_NUMBERS[values.weekday],
    date: `${values.year}-${values.month}-${values.day}`,
    hour: Number(values.hour),
    minute: Number(values.minute),
  };
}

function addDays(dateString, dayCount) {
  const date = new Date(`${dateString}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + dayCount);
  return date.toISOString().slice(0, 10);
}

export function normalizeSendDay(value, fallback = 6) {
  const day = Number(value);
  return Number.isInteger(day) && day >= 0 && day <= 6 ? day : fallback;
}

export function getUpcomingWeekRange(
  date,
  timeZone = "America/Bogota",
  sendDay = 6,
) {
  const local = zonedDateParts(date, timeZone);
  if (local.weekday !== normalizeSendDay(sendDay)) return null;
  // Si el envío cae lunes se distribuye la semana que empieza ese mismo día;
  // cualquier otro día prepara la semana siguiente (la que inicia el lunes).
  const daysUntilMonday = (1 - local.weekday + 7) % 7;
  const weekStart = addDays(local.date, daysUntilMonday);
  return { from: weekStart, to: addDays(weekStart, 6) };
}

export function isWeeklyScheduleEmailDue(
  date,
  sendTime = "12:00",
  timeZone = "America/Bogota",
  sendDay = 6,
) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(sendTime)) return false;
  const local = zonedDateParts(date, timeZone);
  if (local.weekday !== normalizeSendDay(sendDay)) return false;
  const [sendHour, sendMinute] = sendTime.split(":").map(Number);
  return local.hour * 60 + local.minute >= sendHour * 60 + sendMinute;
}

function pruneDeliveries(deliveries) {
  const keys = Object.keys(deliveries);
  for (const key of keys.slice(0, Math.max(0, keys.length - 200)))
    delete deliveries[key];
}

export async function deliverWeeklySchedules({
  db,
  saveDb,
  sendMail,
  claimDelivery,
  finishDelivery,
  releaseDelivery,
  now = new Date(),
  timeZone = db.settings.weeklyScheduleTimezone || "America/Bogota",
  rangeOverride = null,
  batchId = null,
  employeeIds = null,
}) {
  const settings = db.settings || {};
  if (!rangeOverride && settings.weeklyScheduleEmailEnabled !== true)
    return { sent: 0, skipped: 0, failed: 0, reason: "disabled" };
  if (
    !rangeOverride &&
    !isWeeklyScheduleEmailDue(
      now,
      settings.weeklyScheduleSendTime || "12:00",
      timeZone,
      settings.weeklyScheduleSendDay ?? 6,
    )
  )
    return { sent: 0, skipped: 0, failed: 0, reason: "not-due" };

  const range =
    rangeOverride ||
    getUpcomingWeekRange(now, timeZone, settings.weeklyScheduleSendDay ?? 6);
  if (!range) return { sent: 0, skipped: 0, failed: 0, reason: "not-send-day" };
  const deliveries = settings.weeklyScheduleDeliveries ||= {};
  const allActiveEmployees = (db.employees || []).filter(
    (employee) => employee.active !== false,
  );
  const selectedEmployeeIds = employeeIds ? new Set(employeeIds) : null;
  const recipients = allActiveEmployees.filter(
    (employee) =>
      (!selectedEmployeeIds || selectedEmployeeIds.has(employee.id)) &&
      isValidEmail(employee.email),
  );
  let sent = 0;
  let skipped = 0;
  const noEmail = selectedEmployeeIds
    ? 0
    : allActiveEmployees.length -
      allActiveEmployees.filter((employee) => isValidEmail(employee.email)).length;
  let failed = 0;
  if (!recipients.length)
    return {
      sent,
      skipped,
      failed,
      noEmail,
      recipients: 0,
      week: range,
    };

  const { buffer } = await buildPublishedWeeklyDirectoryWorkbook({
    employees: allActiveEmployees,
    assignments: db.assignments || [],
    availabilityEvents: db.availabilityEvents || [],
    settings,
    from: range.from,
    to: range.to,
  });

  for (const employee of recipients) {
    const deliveryKey = batchId
      ? `${range.from}:manual:${batchId}:${employee.id}`
      : `${range.from}:${employee.id}`;
    const claimed = claimDelivery
      ? await claimDelivery(deliveryKey, now)
      : !deliveries[deliveryKey]?.sentAt;
    if (!claimed) {
      skipped++;
      continue;
    }
    try {
      await sendMail({
        to: employee.email.trim(),
        subject: `Reporte semanal de horarios: ${range.from} a ${range.to}`,
        text: `Adjuntamos el reporte semanal completo del equipo para la semana del ${range.from} al ${range.to}. Incluye los datos de contacto y turnos publicados de todos los colaboradores activos.`,
        html: `<p>Adjuntamos el reporte semanal completo del equipo para la semana del <strong>${range.from}</strong> al <strong>${range.to}</strong>.</p><p>Incluye datos de contacto y turnos publicados de todos los colaboradores activos.</p>`,
        attachments: [{
          filename: buildWeeklyDirectoryFilename({
            weekStart: range.from,
            weekEnd: range.to,
            company: settings.directoryCompany,
          }),
          content: buffer,
          contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        }],
      });
      if (finishDelivery) {
        await finishDelivery(deliveryKey, now);
      } else {
        deliveries[deliveryKey] = { sentAt: now.toISOString() };
        pruneDeliveries(deliveries);
        try {
          await saveDb(db);
        } catch (error) {
          delete deliveries[deliveryKey];
          throw error;
        }
      }
      sent++;
    } catch (error) {
      failed++;
      if (releaseDelivery) {
        try { await releaseDelivery(deliveryKey); } catch (releaseError) {
          console.error("[Correo semanal] No se pudo liberar la reserva:", releaseError.message || releaseError);
        }
      }
      console.error(`[Correo semanal] No se pudo enviar a ${employee.email}:`, error.message || error);
    }
  }
  return {
    sent,
    skipped,
    failed,
    noEmail,
    recipients: recipients.length,
    week: range,
  };
}

export function startWeeklyScheduleEmailWorker({
  getDb,
  saveDb,
  sendMail,
  timeZone,
  claimDelivery,
  finishDelivery,
  releaseDelivery,
  now = () => new Date(),
  onResult = (result) => {
    if (result.sent || result.failed)
      console.log(`[Correo semanal] Enviados: ${result.sent}; fallidos: ${result.failed}.`);
  },
  onError = (error) => console.error("[Correo semanal] Error del programador:", error.message || error),
}) {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const result = await deliverWeeklySchedules({
        db: getDb(),
        saveDb,
        sendMail,
        timeZone,
        claimDelivery,
        finishDelivery,
        releaseDelivery,
        now: now(),
      });
      onResult(result);
    } catch (error) {
      onError(error);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(run, 30_000);
  timer.unref();
  void run();
  return () => clearInterval(timer);
}