import "dotenv/config";
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import nodemailer from "nodemailer";
import { fileURLToPath } from "node:url";
import { migrateMorningEntryTimes, SHIFT_TEMPLATES } from "./turnos.js";
import { generatePlan } from "./planificador.js";
import {
  analizarVistaPreviaImportacionPlanificacion,
  prepararImportacionPlanificacion,
} from "./importacionPlanificacion.js";
import { buildReplacementSuggestions } from "./reemplazosAusencias.js";
import { buildAuditEvent } from "./auditoria.js";
import {
  crearEnviadorSmsRecuperacion,
  crearEnviadorSms,
  entregarNotificacionDeFlujo,
  hayProveedorSmsConfigurado,
} from "./entregaNotificaciones.js";
import {
  applyConfirmationMetadata,
  canTransitionAssignmentStatus,
  isVisibleToViewer,
} from "./estadoAsignacion.js";
import { validateCoverage } from "./cobertura.js";
import {
  addDaysISO,
  assignmentOverlapsAvailability,
  buildIntervals,
  calculateWorkMinutes,
  countInclusiveDays,
  findAdjacentOvernightConflict,
  findApprovedAbsence,
  findSameDayAssignment,
  getDayOfWeek,
  getWeekStart,
  isValidISODate,
  migrateFutureMorningAssignments,
} from "./horario.js";
import {
  buildAbsencesWorkbook,
  buildAssignmentsWorkbook,
  buildEmployeeWorkbook,
  buildEmployeesWorkbook,
  assignmentsForPlanningRun,
  buildMonthlySheets,
  buildMonthlyWorkbook,
  buildMonthlyMatrixWorkbook,
  getPublishedRunMonths,
  summarizePlanningRun,
  buildPlanningReport,
  buildReportWorkbook,
} from "./exportacion.js";
import { buildWorkbook } from "./libroExcel.js";
import {
  buildWeeklyDirectoryFilename,
  buildPublishedWeeklyDirectoryWorkbook,
} from "./directorioSemanal.js";
import {
  deliverWeeklySchedules,
  startWeeklyScheduleEmailWorker,
} from "./correoHorarioSemanal.js";
import { parseEmployeeCsv } from "./empleadosCsv.js";
import { buildEmployeeCalendar } from "./calendario.js";
import { calculateOvertime, buildOvertimeSheet } from "./horasExtra.js";
import { tieneVinculosColaborador } from "./colaboradores.js";
import {
  buildGeoVictoriaDailyWorkbook,
  buildGeoVictoriaMonthlyWorkbook,
  buildGeoVictoriaReadiness,
  buildGeoVictoriaWeeklyWorkbook,
} from "./integracionGeoVictoria.js";

const RAIZ_REPOSITORIO = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const PUBLIC = path.join(RAIZ_REPOSITORIO, "frontend", "legacy");
const PORT = Number(process.env.PORT || 3000);
const ABSENCE_TYPES = [
  "Vacaciones",
  "Permiso",
  "Incapacidad médica",
  "Licencia",
  "Día compensatorio",
  "Calamidad doméstica",
  "Licencia de maternidad",
  "Licencia de paternidad",
  "Suspensión",
  "Comisión",
  "Otra ausencia",
];
const SECRET =
  process.env.JWT_SECRET || "cambia-esta-clave-secreta-en-produccion";
if (
  process.env.NODE_ENV === "production" &&
  (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)
)
  throw new Error("En producción configura JWT_SECRET con al menos 32 caracteres aleatorios.");
const createId = () => crypto.randomUUID();
const getCurrentTimestamp = () => new Date().toISOString();
const SMTP_HOST = process.env.SMTP_HOST;
const SMTP_USER = process.env.SMTP_USER;
const SMTP_PASSWORD = process.env.SMTP_PASSWORD;
const SMTP_PORT = Number(process.env.SMTP_PORT || 587);
const mailTransporter =
  SMTP_HOST && SMTP_USER && SMTP_PASSWORD
    ? nodemailer.createTransport({
        host: SMTP_HOST,
        port: SMTP_PORT,
        secure: process.env.SMTP_SECURE === "true" || SMTP_PORT === 465,
        auth: { user: SMTP_USER, pass: SMTP_PASSWORD },
        // Reutiliza la conexión SMTP y evita que un servidor lento deje
        // la petición de recuperación colgada indefinidamente.
        pool: true,
        maxConnections: 2,
        maxMessages: 50,
        connectionTimeout: 15_000,
        greetingTimeout: 15_000,
        socketTimeout: 60_000,
        dnsTimeout: 10_000,
      })
    : null;
const mailFrom =
  process.env.SMTP_FROM || SMTP_USER || "no-reply@gestor-turnos.local";
const dependenciasEntregaNotificaciones = {
  mailTransporter,
  mailFrom,
  sendSms: crearEnviadorSms({ env: process.env }),
  baseUrl: process.env.APP_BASE_URL || "",
};
const PASSWORD_RESET_TTL_MINUTES = 10;
const PASSWORD_RESET_MAX_ATTEMPTS = 5;
const enviarSmsRestablecimiento = crearEnviadorSmsRecuperacion({
  env: process.env,
  sendSms: dependenciasEntregaNotificaciones.sendSms,
  minutosVencimiento: PASSWORD_RESET_TTL_MINUTES,
});
const hashPassword = (
  password,
  salt = crypto.randomBytes(16).toString("hex"),
) => ({ salt, hash: crypto.scryptSync(password, salt, 64).toString("hex") });
const verifyPassword = (password, passwordRecord) => {
  if (!passwordRecord?.salt || !passwordRecord?.hash) return false;
  const expected = Buffer.from(passwordRecord.hash, "hex");
  const actual = Buffer.from(
    hashPassword(password, passwordRecord.salt).hash,
    "hex",
  );
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
};

import {
  claimWeeklyScheduleDelivery,
  consumePasswordReset,
  createPasswordReset,
  closeDb,
  finishWeeklyScheduleDelivery,
  getActivePasswordReset,
  incrementPasswordResetAttempts,
  invalidatePasswordResets,
  loadDb,
  releaseWeeklyScheduleDelivery,
  saveDb,
  getDbInfo,
} from "./baseDatos.js";

async function startDb(maxRetries = 12, delayMs = 5000) {
  let lastError;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await loadDb();
    } catch (error) {
      lastError = error;
      console.error(
        `[Gestor Turnos] Intento ${attempt}/${maxRetries} falló al conectar a SQL Server: ${error.message}`,
      );
      if (attempt < maxRetries) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
  throw lastError;
}

let db = await startDb();

// Migraciones/normalización defensiva sobre el estado persistido.
// Las versiones antiguas sembraron textos con "?" en lugar de tildes y ñ.
const hasBrokenText = (value) =>
  typeof value === "string" && value.includes("?");
let repairedCatalog = false;
const morningEntryMigration = migrateMorningEntryTimes(
  db.templates || SHIFT_TEMPLATES,
);
if (morningEntryMigration.changed) repairedCatalog = true;
db.templates = morningEntryMigration.templates.map((storedTemplate) => {
  const catalogTemplate = SHIFT_TEMPLATES.find(
    (template) => template.id === storedTemplate.id,
  );
  if (!catalogTemplate) return storedTemplate;
  const name = hasBrokenText(storedTemplate.name)
    ? catalogTemplate.name
    : storedTemplate.name;
  const description = hasBrokenText(storedTemplate.description)
    ? catalogTemplate.description
    : storedTemplate.description;
  const group = hasBrokenText(storedTemplate.group)
    ? catalogTemplate.group
    : storedTemplate.group;
  if (
    name !== storedTemplate.name ||
    description !== storedTemplate.description ||
    group !== storedTemplate.group
  )
    repairedCatalog = true;
  return {
    ...catalogTemplate,
    ...storedTemplate,
    name,
    description,
    group,
    days: storedTemplate.days || catalogTemplate.days,
    sourceIds: storedTemplate.sourceIds || catalogTemplate.sourceIds,
  };
});
const repairedTemplateById = new Map(
  db.templates.map((template) => [template.id, template]),
);
const today = new Date().toISOString().slice(0, 10);
const futureAssignmentMigration = migrateFutureMorningAssignments(
  db.assignments || [],
  today,
);
if (futureAssignmentMigration.changed) repairedCatalog = true;
db.assignments = futureAssignmentMigration.assignments.map((assignment) => {
  const template = repairedTemplateById.get(assignment.templateId);
  if (!template) return assignment;
  const group = hasBrokenText(assignment.group)
    ? template.group
    : assignment.group;
  const templateName = hasBrokenText(assignment.templateName)
    ? template.name
    : assignment.templateName;
  if (group === assignment.group && templateName === assignment.templateName)
    return assignment;
  repairedCatalog = true;
  return { ...assignment, group, templateName };
});
if (repairedCatalog) {
  try {
    await persistDb(db);
    console.log(
      "[Migración] Se normalizaron horarios y textos del catálogo de turnos.",
    );
  } catch (error) {
    console.error(
      "[Migración] No se pudo guardar la normalización del catálogo de turnos:",
      error.message,
    );
  }
}
const templateIdSet = new Set(db.templates.map((template) => template.id));
db.employees = (db.employees || []).map((employee) => ({
  ...employee,
  excludedTemplateIds: Array.isArray(employee.excludedTemplateIds)
    ? [...new Set(employee.excludedTemplateIds.filter((templateId) => templateIdSet.has(templateId)))]
    : [],
}));
db.settings = {
  maxWeeklyHours: 0,
  minRestHours: 0,
  maxConsecutiveDays: 0,
  minWeeklyRestDays: 0,
  weeklySlots: {},
  coverage: {
    night: 1,
    afternoon: 2,
    morning: "rest",
    saturdayMorning: 2,
    sunday: 1,
    holiday: 1,
  },
  weeklyScheduleEmailEnabled: false,
  weeklyScheduleSendTime: "12:00",
  weeklyScheduleTimezone: process.env.WEEKLY_SCHEDULE_TIMEZONE || "America/Bogota",
  weeklyScheduleDeliveries: {},
  overtimeRules: {
    dailyOrdinaryHours: 8,
    weeklyOrdinaryHours: 44,
    nightStart: "21:00",
    nightEnd: "06:00",
    surcharges: {},
  },
  ...(db.settings || {}),
  weeklySlots: {
    ...Object.fromEntries(SHIFT_TEMPLATES.map((template) => [template.id, 1])),
    ...((db.settings && db.settings.weeklySlots) || {}),
  },
  coverage: {
    night: 1,
    afternoon: 2,
    morning: "rest",
    saturdayMorning: 2,
    sunday: 1,
    holiday: 1,
    ...((db.settings && db.settings.coverage) || {}),
  },
};
db.availabilityEvents ??= [];
db.assignments ??= [];
db.employees ??= [];
db.users ??= [];
db.planningRuns ??= [];
db.sessions ??= [];
db.history ??= [];
db.swapRequests ??= [];
db.notifications ??= [];
db.planningSnapshots ??= [];
db.absenceReplacementSuggestions ??= [];


function validateTemplateChanges(templateChanges) {
  const dayNames = new Set(["0", "1", "2", "3", "4", "5", "6"]);
  if (
    typeof templateChanges.name !== "string" ||
    !templateChanges.name.trim() ||
    templateChanges.name.trim().length > 80
  )
    return "El nombre del turno es obligatorio y no puede superar 80 caracteres.";
  if (
    typeof templateChanges.description !== "string" ||
    templateChanges.description.length > 300
  )
    return "La descripción no puede superar 300 caracteres.";
  if (
    !templateChanges.days ||
    typeof templateChanges.days !== "object" ||
    Array.isArray(templateChanges.days) ||
    Object.keys(templateChanges.days).some((dayOfWeek) => !dayNames.has(dayOfWeek))
  )
    return "Configura los horarios usando días válidos de la semana.";
  if (
    !templateChanges.sourceIds ||
    typeof templateChanges.sourceIds !== "object" ||
    Array.isArray(templateChanges.sourceIds) ||
    Object.entries(templateChanges.sourceIds).some(
      ([dayOfWeek, sourceId]) =>
        !dayNames.has(dayOfWeek) ||
        !Number.isInteger(sourceId) ||
        Math.abs(sourceId) > 2147483647,
    )
  )
    return "Los IDs del Excel deben ser números enteros válidos.";
  for (const [dayOfWeek, intervals] of Object.entries(templateChanges.days)) {
    if (!Array.isArray(intervals) || intervals.length > 2)
      return "Cada día admite hasta dos intervalos de trabajo.";
    const parsedIntervals = [];
    for (const interval of intervals) {
      if (!Array.isArray(interval) || interval.length !== 2)
        return "Completa la hora de inicio y fin de cada intervalo.";
      const [startTime, endTime] = interval;
      const startMatch =
        typeof startTime === "string" && startTime.match(/^([01]\d|2[0-3]):[0-5]\d$/);
      const endMatch =
        typeof endTime === "string" &&
        endTime.match(/^([01]\d|2[0-3]):[0-5]\d(\+1)?$/);
      if (!startMatch || !endMatch)
        return "Las horas deben tener el formato de 24 horas HH:MM.";
      const startMinutes =
        Number(startTime.slice(0, 2)) * 60 + Number(startTime.slice(3, 5));
      const endMinutes =
        Number(endTime.slice(0, 2)) * 60 + Number(endTime.slice(3, 5));
      const endsNextDay = endTime.endsWith("+1");
      const durationMinutes =
        endMinutes - startMinutes + (endsNextDay ? 1440 : 0);
      if (durationMinutes <= 0 || durationMinutes > 1440)
        return "Cada intervalo debe durar más de 0 y hasta 24 horas.";
      parsedIntervals.push({
        startMinutes,
        endMinutes: endMinutes + (endsNextDay ? 1440 : 0),
      })
  db.collaborators = db.collaborators || [];
;
    }
    parsedIntervals.sort(
      (firstInterval, secondInterval) =>
        firstInterval.startMinutes - secondInterval.startMinutes,
    );
    if (
      parsedIntervals.some(
        (interval, intervalIndex) =>
          intervalIndex > 0 &&
          interval.startMinutes < parsedIntervals[intervalIndex - 1].endMinutes,
      )
    )
      return `Los intervalos del día ${dayOfWeek} no pueden cruzarse.`;
  }
  return null;
}
function normalizeCoverageSettings(coverageChanges) {
  if (
    !coverageChanges ||
    typeof coverageChanges !== "object" ||
    Array.isArray(coverageChanges)
  )
    return { error: "La configuración de cobertura no es válida." };
  const normalizeCount = (value, label) => {
    const number = Number(value);
    if (!Number.isInteger(number) || number < 0 || number > 20)
      return {
        error: `${label} debe ser un entero entre 0 y 20.`,
      };
    return { value: number };
  };
  const coverage = {};
  if (coverageChanges.night !== undefined) {
    const night = normalizeCount(coverageChanges.night, "La cobertura de noche");
    if (night.error) return night;
    coverage.night = night.value;
  }
  if (coverageChanges.afternoon !== undefined) {
    const afternoon = normalizeCount(
      coverageChanges.afternoon,
      "La cobertura de tarde",
    );
    if (afternoon.error) return afternoon;
    coverage.afternoon = afternoon.value;
  }
  if (coverageChanges.morning !== undefined) {
    if (coverageChanges.morning === "rest") coverage.morning = "rest";
    else {
      const morning = normalizeCount(
        coverageChanges.morning,
        "La cobertura de mañana",
      );
      if (morning.error) return morning;
      coverage.morning = morning.value;
    }
  }
  for (const [key, label] of [
    ["saturdayMorning", "Los puestos de mañana del sábado"],
    ["sunday", "El responsable del domingo"],
    ["holiday", "El responsable de festivos"],
  ]) {
    if (coverageChanges[key] === undefined) continue;
    const normalized = normalizeCount(coverageChanges[key], label);
    if (normalized.error) return normalized;
    coverage[key] = normalized.value;
  }
  if (!Object.keys(coverage).length)
    return { error: "Indica al menos un valor de cobertura." };
  return { coverage };
}
const calculateVacationBalance = (employee, year) => {
  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;
  const entitled =
    Number(employee.vacationDaysPerYear ?? (process.env.VACATION_DAYS_MINIMO || 15)) +
    Number(employee.vacationDaysAdjustment ?? 0);
  let used = 0;
  let pending = 0;
  for (const absence of db.availabilityEvents || []) {
    if (absence.employeeId !== employee.id) continue;
    if (absence.type !== "Vacaciones") continue;
    if (!["APROBADA", "PENDIENTE"].includes(absence.status)) continue;
    const clippedStart =
      absence.startDate > yearStart ? absence.startDate : yearStart;
    const clippedEnd = absence.endDate < yearEnd ? absence.endDate : yearEnd;
    if (clippedEnd < clippedStart) continue;
    const days = countInclusiveDays(clippedStart, clippedEnd);
    if (absence.status === "APROBADA") used += days;
    else pending += days;
  }
  return {
    employeeId: employee.id,
    name: employee.name,
    year,
    entitled,
    used,
    pending,
    available: entitled - used - pending,
  };
};
const json = (response, statusCode, responseBody) => {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(responseBody));
};
const readRequestBody = async (request) => {
  const maximumBodyBytes = 20 * 1024 * 1024;
  const bodyChunks = [];
  let totalBodyBytes = 0;
  for await (const chunk of request) {
    totalBodyBytes += chunk.length;
    if (totalBodyBytes > maximumBodyBytes)
      throw new Error("El cuerpo de la solicitud supera el límite de 20 MB.");
    bodyChunks.push(chunk);
  }
  const requestBodyText = Buffer.concat(bodyChunks).toString("utf8");
  if (!requestBodyText) return {};
  try {
    return JSON.parse(requestBodyText);
  } catch {
    throw new Error("JSON inválido.");
  }
};
const signToken = (user) => {
  const payload = Buffer.from(
    JSON.stringify({
      sub: user.id,
      role: user.role,
      sessionVersion: Number(user.sessionVersion) || 0,
      exp: Date.now() + 12 * 60 * 60 * 1000,
    }),
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", SECRET)
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
};
function authenticateRequest(request) {
  const authorizationHeader = request.headers.authorization || "";
  const token = authorizationHeader.startsWith("Bearer ")
    ? authorizationHeader.slice(7)
    : "";
  if (!token) return null;
  const [payloadToken, tokenSignature] = token.split(".");
  if (!payloadToken || !tokenSignature) return null;
  const expected = crypto
    .createHmac("sha256", SECRET)
    .update(payloadToken)
    .digest("base64url");
  if (
    tokenSignature.length !== expected.length ||
    !crypto.timingSafeEqual(
      Buffer.from(tokenSignature),
      Buffer.from(expected),
    )
  )
    return null;
  try {
    const payload = JSON.parse(
      Buffer.from(payloadToken, "base64url").toString(),
    );
    if (payload.exp < Date.now()) return null;
    const user = db.users.find(
      (databaseUser) =>
        databaseUser.id === payload.sub && databaseUser.active,
    );
    if (!user || (Number(user.sessionVersion) || 0) !== (Number(payload.sessionVersion) || 0))
      return null;
    return user;
  } catch {
    return null;
  }
}
function safeUser(user) {
  return {
    id: user.id,
    username: user.username,
    name: user.name,
    role: user.role,
    employeeId: user.employeeId,
    email: user.email || "",
    phone: user.phone || "",
    active: user.active !== false,
  };
}
const isAdmin = (user) => user?.role === "ADMIN";

/* --------------------- Recuperación de contraseña ------------------------ */
const passwordResetRateLimits = new Map();
function checkPasswordResetRateLimit(key, limit, windowMs) {
  const now = Date.now();
  if (passwordResetRateLimits.size > 5000) {
    for (const [entryKey, bucket] of passwordResetRateLimits) {
      if (bucket.resetAt <= now) passwordResetRateLimits.delete(entryKey);
    }
  }
  const bucket = passwordResetRateLimits.get(key);
  if (!bucket || bucket.resetAt <= now) {
    passwordResetRateLimits.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSeconds: 0 };
  }
  if (bucket.count >= limit)
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    };
  bucket.count++;
  return { allowed: true, retryAfterSeconds: 0 };
}
const normalizePhoneDigits = (value) => String(value || "").replace(/\D/g, "");
const phoneMatchKey = (value) => {
  const digits = normalizePhoneDigits(value);
  return digits.length > 10 ? digits.slice(-10) : digits;
};
const isValidEmail = (value) =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || "").trim());
function findUserByIdentifier(identifier) {
  const raw = String(identifier || "").trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();
  const phoneKey = phoneMatchKey(raw);
  return (
    db.users.find((candidate) => {
      if (!candidate.active) return false;
      if (String(candidate.username || "").toLowerCase() === lower) return true;
      if (String(candidate.email || "").toLowerCase() === lower) return true;
      if (phoneKey.length >= 7 && phoneMatchKey(candidate.phone) === phoneKey)
        return true;
      const employee = candidate.employeeId
        ? db.employees.find((item) => item.id === candidate.employeeId)
        : null;
      if (!employee) return false;
      if (String(employee.email || "").toLowerCase() === lower) return true;
      return (
        phoneKey.length >= 7 && phoneMatchKey(employee.phone) === phoneKey
      );
    }) || null
  );
}
function getPasswordResetDestination(user) {
  const employee = user.employeeId
    ? db.employees.find((item) => item.id === user.employeeId)
    : null;
  const email = [user.email, employee?.email]
    .map((value) => String(value || "").trim())
    .find((value) => isValidEmail(value));
  if (email) return { channel: "EMAIL", destination: email };
  const phone = [user.phone, employee?.phone]
    .map((value) => String(value || "").trim())
    .find((value) => phoneMatchKey(value).length >= 7);
  if (phone) return { channel: "SMS", destination: phone };
  return null;
}
function maskPasswordResetDestination(channel, destination) {
  if (channel === "EMAIL") {
    const [local, domain] = String(destination).split("@");
    const visible = local.slice(0, Math.min(2, local.length));
    return `${visible}${"*".repeat(Math.max(2, local.length - visible.length))}@${domain}`;
  }
  const digits = normalizePhoneDigits(destination);
  return `***${digits.slice(-4)}`;
}
const hashPasswordResetCode = (code) =>
  crypto.createHmac("sha256", SECRET).update(String(code)).digest("hex");
const escapeHtml = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character],
  );
function getAppBaseUrl(request) {
  const configured = String(
    process.env.APP_BASE_URL || process.env.PUBLIC_APP_URL || "",
  )
    .trim()
    .replace(/\/+$/, "");
  if (configured) return configured;
  const host = request?.headers?.host || `localhost:${PORT}`;
  const forwardedProto = String(request?.headers?.["x-forwarded-proto"] || "")
    .split(",")[0]
    .trim();
  const protocol =
    forwardedProto || (request?.socket?.encrypted ? "https" : "http");
  return `${protocol}://${host}`;
}
async function deliverPasswordResetCode({
  channel,
  destination,
  name,
  username,
  code,
  baseUrl,
}) {
  if (channel === "EMAIL") {
    if (!mailTransporter) return false;
    const displayName = name || username || "usuario";
    const resetUrl = `${baseUrl}/?reset=1&identifier=${encodeURIComponent(
      username || "",
    )}#code=${encodeURIComponent(code)}`;
    const safeName = escapeHtml(displayName);
    const safeUrl = escapeHtml(resetUrl);
    const subject = "Código para restablecer tu contraseña - Gestor de Turnos";
    const text = [
      `Hola ${displayName},`,
      "",
      `Tu código para restablecer la contraseña es ${code}.`,
      `Vence en ${PASSWORD_RESET_TTL_MINUTES} minutos.`,
      "",
      "Abre este enlace para crear tu nueva contraseña:",
      resetUrl,
      "",
      "Si no solicitaste este cambio, ignora este mensaje.",
      "",
      "Gestor de Turnos",
    ].join("\n");
    const html = `<!doctype html>
<html lang="es">
  <body style="margin:0; padding:24px; background:#f3f4f6; font-family:Arial,Helvetica,sans-serif; color:#1f2937;">
    <div style="max-width:560px; margin:0 auto; background:#ffffff; border-radius:12px; padding:28px;">
      <p style="margin:0 0 16px;">Hola ${safeName},</p>
      <p style="margin:0 0 8px;">Tu código para restablecer la contraseña es:</p>
      <p style="margin:16px 0; font-size:32px; font-weight:700; letter-spacing:8px; color:#111827;">${code}</p>
      <p style="margin:0 0 20px;">Este código vence en ${PASSWORD_RESET_TTL_MINUTES} minutos.</p>
      <p style="margin:24px 0;">
        <a href="${safeUrl}" style="display:inline-block; background:#2563eb; color:#ffffff; padding:12px 20px; border-radius:8px; text-decoration:none; font-weight:600;">Crear nueva contraseña</a>
      </p>
      <p style="margin:0 0 8px;">Si el botón no funciona, copia y pega este enlace en tu navegador:</p>
      <p style="margin:0 0 20px; word-break:break-all; color:#2563eb;">${safeUrl}</p>
      <p style="margin:0; color:#6b7280; font-size:14px;">Si no solicitaste este cambio, ignora este mensaje.</p>
      <p style="margin:20px 0 0; color:#6b7280; font-size:14px;">Gestor de Turnos</p>
    </div>
  </body>
</html>`;
    await mailTransporter.sendMail({
      from: mailFrom,
      to: destination,
      subject,
      text,
      html,
    });
    return true;
  }
  return enviarSmsRestablecimiento({ to: destination, code });
}
function publicAssignment(assignment) {
  return { ...assignment };
}
const XLSX_CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
function sendDownload(response, filename, buffer, contentType) {
  const fallbackFilename = filename
    .replace(/[^\x20-\x7E]/g, "_")
    .replace(/["\\]/g, "_");
  const encodedFilename = encodeURIComponent(filename).replace(
    /['()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  response.writeHead(200, {
    "Content-Type": contentType,
    "Content-Disposition": `attachment; filename="${fallbackFilename}"; filename*=UTF-8''${encodedFilename}`,
    "Content-Length": buffer.length,
    "Cache-Control": "no-store",
  });
  response.end(buffer);
}
function isAssignmentVisibleToViewer(assignment) {
  return isVisibleToViewer(assignment);
}
function getDateRange(requestUrl, { required = false } = {}) {
  const from = requestUrl.searchParams.get("from");
  const to = requestUrl.searchParams.get("to");
  if (required && (!from || !to))
    return { error: "Indica las fechas inicial y final del reporte." };
  if (from && !isValidISODate(from))
    return { error: "La fecha inicial no es válida." };
  if (to && !isValidISODate(to))
    return { error: "La fecha final no es válida." };
  if (from && to && to < from)
    return { error: "La fecha final debe ser igual o posterior a la inicial." };
  return { from: from || "0000-01-01", to: to || "9999-12-31" };
}
function buildCandidateAssignment(employee, template, dateString, status = "BORRADOR") {
  const intervals = buildIntervals(template, dateString);
  if (!intervals.length)
    return {
      error:
        "Este tipo de turno no tiene jornada configurada para esa fecha.",
    };
  return {
    candidate: {
      employeeId: employee.id,
      employeeName: employee.name,
      templateId: template.id,
      templateName: template.name,
      group: template.group,
      date: dateString,
      intervals,
      workMinutes: calculateWorkMinutes(intervals),
      status,
    },
  };
}
function getExcludedTemplateIds(employee) {
  if (!employee || !Array.isArray(employee.excludedTemplateIds)) return [];
  return employee.excludedTemplateIds.filter((templateId) => typeof templateId === "string");
}

function validateAssignmentCandidate(candidate, ignoredAssignmentIds = []) {
  const employee = db.employees.find(
    (databaseEmployee) => databaseEmployee.id === candidate.employeeId,
  );
  if (employee && getExcludedTemplateIds(employee).includes(candidate.templateId)) {
    const template = db.templates.find(
      (shiftTemplate) => shiftTemplate.id === candidate.templateId,
    );
    return {
      error: `${employee.name} está excluido del turno ${template?.name || candidate.templateName || candidate.templateId}.`,
      excluded: true,
    };
  }
  const approvedAbsence = findApprovedAbsence(
    db.availabilityEvents,
    candidate,
  );
  if (approvedAbsence)
    return {
      error: `El colaborador tiene una ausencia aprobada (${approvedAbsence.type}) del ${approvedAbsence.startDate} al ${approvedAbsence.endDate}.`,
      absence: approvedAbsence,
    };
  const sameDayAssignment = findSameDayAssignment(
    db.assignments,
    candidate,
    ignoredAssignmentIds,
  );
  if (sameDayAssignment)
    return {
      error: `El colaborador ya tiene el turno ${sameDayAssignment.templateName} el ${sameDayAssignment.date}.`,
      conflict: sameDayAssignment,
    };
  const adjacentConflict = findAdjacentOvernightConflict(
    db.assignments,
    candidate,
    ignoredAssignmentIds,
  );
  if (adjacentConflict)
    return {
      error: `Conflicto con la jornada nocturna ${adjacentConflict.templateName} del ${adjacentConflict.date}; no se puede encadenar sin descanso.`,
      conflict: adjacentConflict,
    };
  return null;
}
function validatePublication(db, scope = {}) {
  const sourceAssignments = Array.isArray(scope.assignments)
    ? scope.assignments
    : db.assignments || [];
  const activeAssignments = sourceAssignments.filter(
    (assignment) => assignment.status !== "CANCELADO",
  );
  const selected = Array.isArray(scope.assignmentIds)
    ? new Set(scope.assignmentIds)
    : null;
  let from = scope.from;
  let to = scope.to;
  if (!from || !to) {
    const dates = activeAssignments
      .filter((assignment) => !selected || selected.has(assignment.id))
      .map((assignment) => assignment.date)
      .filter((date) => isValidISODate(date))
      .sort();
    if (!dates.length) return null;
    from ||= dates[0];
    to ||= dates[dates.length - 1];
  }
  const scopedAssignments = activeAssignments.filter(
    (assignment) => assignment.date >= from && assignment.date <= to,
  );
  if (!scopedAssignments.length) return null;
  return validateCoverage({
    assignments: scopedAssignments,
    employees: db.employees,
    availabilityEvents: db.availabilityEvents,
    templates: db.templates,
    settings: {
      weeklySlots: db.settings.weeklySlots,
      maxWeeklyHours: db.settings.maxWeeklyHours,
      minRestHours: db.settings.minRestHours,
      maxConsecutiveDays: db.settings.maxConsecutiveDays,
      minWeeklyRestDays: db.settings.minWeeklyRestDays,
      holidays: db.settings.holidays || [],
    },
    coverage: db.settings.coverage,
    from,
    to,
  });
}

function publicationBlockedPayload(validation) {
  return {
    error: `No se puede publicar: ${validation.criticalIssues.length} incidencia(s) crítica(s) de cobertura. Corrígelas o confirma una publicación forzada con motivo.`,
    issues: validation.criticalIssues.slice(0, 30),
    summary: validation.summary,
    blocking: true,
  };
}

function forcedPublicationError(publishData) {
  if (!publishData || !publishData.force) return null;
  if (
    typeof publishData.reason !== "string" ||
    publishData.reason.trim().length < 5
  )
    return "Para forzar la publicación debes indicar un motivo de al menos 5 caracteres.";
  return null;
}

function recordAuditEvent(options) {
  db.history ??= [];
  const event = buildAuditEvent(options);
  db.history.push(event);
  db.history = db.history.slice(-2000);
  return event;
}
function recordAssignmentHistory(assignment, before, after, reason, user) {
  return recordAuditEvent({
    action: "MODIFICACION_ASIGNACION",
    entityType: "assignment",
    entityId: assignment.id,
    before,
    after,
    reason: reason || "Modificación manual",
    user,
  });
}
function createNotification({ type, message, audience = null, userId = null, employeeId = null, relatedId = null }) {
  db.notifications ??= [];
  db.notifications.push({
    id: createId(),
    type,
    message,
    userId: userId || null,
    employeeId: employeeId || null,
    audience: audience || null,
    relatedId: relatedId || null,
    createdAt: getCurrentTimestamp(),
    readAt: null,
    delivery: {
      status: "PENDIENTE",
      attempts: 0,
      channels: [],
      error: "",
      sentAt: null,
    },
  });
  db.notifications = db.notifications.slice(-500);
}
async function persistDb(database = db) {
  await saveDb(database);
  const pending = (database.notifications || []).filter(
    (notification) =>
      notification.delivery?.status === "PENDIENTE" &&
      Number(notification.delivery?.attempts || 0) < 3,
  );
  if (!pending.length) return;
  const results = [];
  for (const notification of pending) {
    try {
      const delivery = await entregarNotificacionDeFlujo(
        notification,
        database,
        dependenciasEntregaNotificaciones,
      );
      results.push({
        id: notification.id,
        status: delivery.status,
        error: delivery.error || "",
      });
    } catch (error) {
      notification.delivery = {
        status: "FALLIDA",
        attempts: Number(notification.delivery?.attempts || 0) + 1,
        channels: [],
        error: String(error?.message || error).slice(0, 500),
        sentAt: getCurrentTimestamp(),
      };
      results.push({
        id: notification.id,
        status: notification.delivery.status,
        error: notification.delivery.error,
      });
    }
  }
  recordAuditEvent({
    action: "DELIVER_NOTIFICATIONS",
    entityType: "notification",
    entityId: "bulk",
    before: null,
    after: results,
    reason: "Entrega automática de notificaciones de flujo",
    user: { id: "system", name: "Sistema" },
  });
  await saveDb(database);
}
function discardPendingSuggestions(absenceId, user, reason) {
  const now = getCurrentTimestamp();
  for (const suggestion of db.absenceReplacementSuggestions || []) {
    if (
      suggestion.absenceId === absenceId &&
      suggestion.status === "PENDIENTE"
    ) {
      suggestion.status = "DESCARTADA";
      suggestion.resolvedAt = now;
      suggestion.resolvedBy = user?.id || null;
      suggestion.resolutionReason = reason;
    }
  }
}
function generateSuggestionsForAbsence(absence, user) {
  const result = buildReplacementSuggestions({
    absence: { ...absence, status: "APROBADA" },
    assignments: db.assignments,
    employees: db.employees,
    availabilityEvents: db.availabilityEvents,
    templates: db.templates,
    weeklySlots: db.settings.weeklySlots,
    coverage: db.settings.coverage,
    maxWeeklyHours: db.settings.maxWeeklyHours,
    minRestHours: db.settings.minRestHours,
    maxConsecutiveDays: db.settings.maxConsecutiveDays,
    minWeeklyRestDays: db.settings.minWeeklyRestDays,
    holidays: db.settings.holidays || [],
  });
  const suggestions = (result.suggestions || []).map((suggestion) => ({
    ...suggestion,
    absenceId: absence.id,
    absenceType: absence.type,
    createdAt: getCurrentTimestamp(),
    createdBy: user?.id || null,
    createdByName: user?.name || "",
  }));
  return { ...result, suggestions };
}
function performAssignmentSwap(user, swapRequest) {
  const firstAssignment = db.assignments.find(
    (assignment) => assignment.id === swapRequest.firstAssignmentId,
  );
  const secondAssignment = db.assignments.find(
    (assignment) => assignment.id === swapRequest.secondAssignmentId,
  );
  if (!firstAssignment || !secondAssignment)
    return { status: 404, error: "Selecciona dos turnos existentes para el cambio." };
  if (firstAssignment.id === secondAssignment.id)
    return { status: 400, error: "Selecciona dos turnos diferentes." };
  if ([firstAssignment.status, secondAssignment.status].includes("CANCELADO"))
    return { status: 409, error: "No se pueden intercambiar turnos cancelados." };
  if (firstAssignment.date !== secondAssignment.date)
    return {
      status: 400,
      error:
        "El cambio de un solo día requiere que ambos turnos sean de la misma fecha. Para mover un turno a otra fecha usa Editar.",
    };
  if (firstAssignment.employeeId === secondAssignment.employeeId)
    return { status: 400, error: "Selecciona dos colaboradores diferentes." };
  const firstEmployee = db.employees.find(
    (employee) => employee.id === firstAssignment.employeeId && employee.active,
  );
  const secondEmployee = db.employees.find(
    (employee) => employee.id === secondAssignment.employeeId && employee.active,
  );
  if (!firstEmployee || !secondEmployee)
    return { status: 409, error: "Ambos colaboradores deben estar activos." };
  const hasLockedAssignment =
    firstAssignment.protected ||
    secondAssignment.protected ||
    [firstAssignment.status, secondAssignment.status].includes("BLOQUEADO");
  if (hasLockedAssignment && !swapRequest.confirmProtected)
    return { status: 409, error: "Alguno de los turnos está bloqueado. Confirma el cambio explícitamente." };
  const ignoredAssignmentIds = [firstAssignment.id, secondAssignment.id];
  const firstCandidate = {
    ...firstAssignment,
    employeeId: secondEmployee.id,
    employeeName: secondEmployee.name,
  };
  const secondCandidate = {
    ...secondAssignment,
    employeeId: firstEmployee.id,
    employeeName: firstEmployee.name,
  };
  for (const [candidate, employee] of [
    [firstCandidate, secondEmployee],
    [secondCandidate, firstEmployee],
  ]) {
    const validation = validateAssignmentCandidate(candidate, ignoredAssignmentIds);
    if (validation)
      return {
        status: 409,
        error: `No se puede asignar a ${employee.name}: ${validation.error}`,
        conflict: validation.conflict || null,
        absence: validation.absence || null,
      };
  }
  const beforeFirst = {
    employeeId: firstAssignment.employeeId,
    date: firstAssignment.date,
    templateId: firstAssignment.templateId,
    status: firstAssignment.status,
  };
  const beforeSecond = {
    employeeId: secondAssignment.employeeId,
    date: secondAssignment.date,
    templateId: secondAssignment.templateId,
    status: secondAssignment.status,
  };
  firstAssignment.employeeId = secondEmployee.id;
  firstAssignment.employeeName = secondEmployee.name;
  secondAssignment.employeeId = firstEmployee.id;
  secondAssignment.employeeName = firstEmployee.name;
  const now = getCurrentTimestamp();
  firstAssignment.updatedAt = now;
  firstAssignment.updatedBy = user.id;
  secondAssignment.updatedAt = now;
  secondAssignment.updatedBy = user.id;
  const reason =
    String(swapRequest.reason || "").trim() ||
    `Cambio de turno del ${firstAssignment.date}`;
  const afterFirst = {
    employeeId: firstAssignment.employeeId,
    date: firstAssignment.date,
    templateId: firstAssignment.templateId,
    status: firstAssignment.status,
  };
  const afterSecond = {
    employeeId: secondAssignment.employeeId,
    date: secondAssignment.date,
    templateId: secondAssignment.templateId,
    status: secondAssignment.status,
  };
  firstAssignment.lastChange = { before: beforeFirst, after: afterFirst, reason };
  secondAssignment.lastChange = { before: beforeSecond, after: afterSecond, reason };
  recordAssignmentHistory(firstAssignment, beforeFirst, afterFirst, reason, user);
  recordAssignmentHistory(secondAssignment, beforeSecond, afterSecond, reason, user);
  return {
    status: 200,
    assignments: [firstAssignment, secondAssignment],
    message: `Cambio realizado: ${firstEmployee.name} y ${secondEmployee.name} intercambiaron turnos el ${firstAssignment.date}.`,
  };
}
function filterVisibleAssignments(assignments, user) {
  return isAdmin(user)
    ? assignments
    : assignments.filter(isAssignmentVisibleToViewer);
}
async function handleApi(request, response, requestUrl) {
  const method = request.method;
  const pathname = requestUrl.pathname;
  if (method === "OPTIONS") {
    response.writeHead(204);
    return response.end();
  }
  if (pathname === "/api/health")
    return json(response, 200, {
      ok: true,
      app: "Gestor de Turnos",
      version: "0.1.0",
    });
  if (pathname === "/api/auth/login" && method === "POST") {
    const loginData = await readRequestBody(request);
    const user = db.users.find(
      (databaseUser) =>
        databaseUser.username === String(loginData.username || "").trim() &&
        databaseUser.active,
    );
    if (
      !user ||
      !verifyPassword(String(loginData.password || ""), user.password)
    )
      return json(response, 401, {
        error: "Usuario o contraseña incorrectos.",
      });
    return json(response, 200, {
      token: signToken(user),
      user: safeUser(user),
    });
  }
  if (pathname === "/api/auth/password-reset/request" && method === "POST") {
    const resetRequestData = await readRequestBody(request);
    const identifier = String(resetRequestData.identifier || "").trim();
    const clientIp = request.socket?.remoteAddress || "desconocida";
    const ipLimit = checkPasswordResetRateLimit(
      `password-reset-request-ip:${clientIp}`,
      10,
      15 * 60 * 1000,
    );
    if (!ipLimit.allowed) {
      response.setHeader("Retry-After", String(ipLimit.retryAfterSeconds));
      return json(response, 429, {
        error: `Demasiadas solicitudes. Intenta de nuevo en ${ipLimit.retryAfterSeconds} segundos.`,
      });
    }
    if (!identifier)
      return json(response, 400, {
        error: "Escribe tu usuario, correo o celular.",
      });
    const identifierLimit = checkPasswordResetRateLimit(
      `password-reset-request-id:${identifier.toLowerCase()}`,
      5,
      15 * 60 * 1000,
    );
    if (!identifierLimit.allowed) {
      response.setHeader("Retry-After", String(identifierLimit.retryAfterSeconds));
      return json(response, 429, {
        error: `Demasiados intentos. Intenta de nuevo en ${identifierLimit.retryAfterSeconds} segundos.`,
      });
    }
    const targetUser = findUserByIdentifier(identifier);
    if (!targetUser)
      return json(response, 200, {
        ok: true,
        message:
          "Si los datos están registrados, recibirás un código de recuperación.",
      });
    const contact = getPasswordResetDestination(targetUser);
    if (!contact)
      return json(response, 200, {
        ok: true,
        message:
          "Este usuario no tiene un correo o celular registrado. Contacta al administrador.",
      });
    const code = String(crypto.randomInt(100000, 1000000));
    const resetId = await createPasswordReset({
      userId: targetUser.id,
      channel: contact.channel,
      destination: contact.destination,
      codeHash: hashPasswordResetCode(code),
      ip: clientIp,
      ttlMinutes: PASSWORD_RESET_TTL_MINUTES,
    });
    if (!resetId)
      return json(response, 500, {
        error: "No se pudo crear la solicitud de recuperación.",
      });
    let delivered = false;
    let deliveryError = null;
    try {
      delivered = await deliverPasswordResetCode({
        channel: contact.channel,
        destination: contact.destination,
        name: targetUser.name || targetUser.username,
        username: targetUser.username,
        code,
        baseUrl: getAppBaseUrl(request),
      });
    } catch (error) {
      deliveryError = error;
    }
    const maskedDestination = maskPasswordResetDestination(
      contact.channel,
      contact.destination,
    );
    if (!delivered) {
      if (process.env.NODE_ENV === "production") {
        await consumePasswordReset(resetId);
        return json(response, 503, {
          error: deliveryError
            ? "No se pudo enviar el código. Intenta más tarde."
            : "El envío de códigos de recuperación no está configurado.",
        });
      }
      if (deliveryError) {
        console.warn(
          `[Recuperación] Falló el envío del código de ${targetUser.username}: ${deliveryError.message}`,
        );
        console.warn(
          `[Recuperación] Código de ${targetUser.username}: ${code}`,
        );
      } else {
        console.warn(
          `[Recuperación] Sin transporte de ${contact.channel === "EMAIL" ? "correo" : "SMS"}; código de ${targetUser.username}: ${code}`,
        );
      }
      return json(response, 200, {
        ok: true,
        channel: contact.channel,
        destination: maskedDestination,
        devMode: true,
        message: deliveryError
          ? `Modo desarrollo: no se pudo enviar el ${contact.channel === "EMAIL" ? "correo (revisa la configuración SMTP)" : "SMS"}; el código se escribió en la consola del servidor.`
          : `Modo desarrollo: no hay ${contact.channel === "EMAIL" ? "SMTP" : "proveedor SMS"} configurado. El código se escribió en la consola del servidor.`,
      });
    }
    return json(response, 200, {
      ok: true,
      channel: contact.channel,
      destination: maskedDestination,
      expiresInMinutes: PASSWORD_RESET_TTL_MINUTES,
      message:
        contact.channel === "EMAIL"
          ? "Enviamos un código al correo registrado."
          : "Enviamos un código al celular registrado.",
    });
  }
  if (pathname === "/api/auth/password-reset/confirm" && method === "POST") {
    const confirmData = await readRequestBody(request);
    const identifier = String(confirmData.identifier || "").trim();
    const code = String(confirmData.code || "").replace(/\D/g, "");
    const newPassword = String(confirmData.newPassword || "");
    const clientIp = request.socket?.remoteAddress || "desconocida";
    const ipLimit = checkPasswordResetRateLimit(
      `password-reset-confirm-ip:${clientIp}`,
      20,
      15 * 60 * 1000,
    );
    if (!ipLimit.allowed) {
      response.setHeader("Retry-After", String(ipLimit.retryAfterSeconds));
      return json(response, 429, {
        error: `Demasiados intentos. Espera ${ipLimit.retryAfterSeconds} segundos.`,
      });
    }
    if (!identifier || !/^\d{6}$/.test(code))
      return json(response, 400, {
        error: "El código debe tener 6 dígitos.",
      });
    if (newPassword.length < 8)
      return json(response, 400, {
        error: "La nueva contraseña debe tener al menos 8 caracteres.",
      });
    const targetUser = findUserByIdentifier(identifier);
    if (!targetUser)
      return json(response, 400, { error: "Código inválido o vencido." });
    const reset = await getActivePasswordReset(targetUser.id);
    if (!reset)
      return json(response, 400, {
        error: "Código inválido o vencido. Solicita uno nuevo.",
      });
    if (Number(reset.Intentos) >= PASSWORD_RESET_MAX_ATTEMPTS) {
      await consumePasswordReset(reset.RestablecimientoId);
      return json(response, 400, {
        error: "Se agotaron los intentos. Solicita un código nuevo.",
      });
    }
    const expectedHash = Buffer.from(reset.CodigoHash, "hex");
    const receivedHash = Buffer.from(hashPasswordResetCode(code), "hex");
    const codeMatches =
      expectedHash.length === receivedHash.length &&
      crypto.timingSafeEqual(expectedHash, receivedHash);
    if (!codeMatches) {
      await incrementPasswordResetAttempts(reset.RestablecimientoId);
      const remaining = Math.max(
        0,
        PASSWORD_RESET_MAX_ATTEMPTS - (Number(reset.Intentos) + 1),
      );
      if (remaining === 0) {
        await consumePasswordReset(reset.RestablecimientoId);
        return json(response, 400, {
          error: "Se agotaron los intentos. Solicita un código nuevo.",
        });
      }
      return json(response, 400, {
        error: `Código inválido. Te quedan ${remaining} intento(s).`,
      });
    }
    targetUser.password = hashPassword(newPassword);
    targetUser.sessionVersion =
      (Number(targetUser.sessionVersion) || 0) + 1;
    await consumePasswordReset(reset.RestablecimientoId);
    await invalidatePasswordResets(targetUser.id);
    await persistDb(db);
    return json(response, 200, {
      ok: true,
      message: "Contraseña actualizada. Ya puedes iniciar sesión.",
    });
  }
  const user = authenticateRequest(request);
  if (!user)
    return json(response, 401, { error: "Debes iniciar sesión." });
  if (pathname === "/api/auth/me" && method === "GET")
    return json(response, 200, { user: safeUser(user) });
  if (pathname === "/api/bootstrap" && method === "GET") {
    const employees = isAdmin(user)
      ? db.employees
      : db.employees.map(({ id, name, position, active }) => ({
          id,
          name,
          position,
          active,
        }));
    const availabilityEvents = isAdmin(user)
      ? db.availabilityEvents
      : user.employeeId
        ? db.availabilityEvents.filter(
            (event) => event.employeeId === user.employeeId,
          )
        : [];
    const notifications = (db.notifications || [])
      .filter((notification) =>
        isAdmin(user)
          ? true
          : notification.userId === user.id ||
            notification.employeeId === user.employeeId ||
            notification.audience === "ALL",
      )
      .sort((a, b) =>
        String(b.createdAt || "").localeCompare(String(a.createdAt || "")),
      )
      .slice(0, 100);
    return json(response, 200, {
      user: safeUser(user),
      employees,
      templates: db.templates,
      assignments: filterVisibleAssignments(db.assignments, user).map(
        publicAssignment,
      ),
      settings: db.settings,
      availabilityEvents,
      notifications,
    });
  }
  if (pathname === "/api/auth/logout" && method === "POST") {
    user.sessionVersion = (Number(user.sessionVersion) || 0) + 1;
    await persistDb(db);
    return json(response, 200, { ok: true });
  }
  if (pathname === "/api/employees" && method === "GET") {
    const employeeRows = isAdmin(user)
      ? db.employees
      : db.employees.map(({ id, name, position, active }) => ({
          id,
          name,
          position,
          active,
        }));
    return json(response, 200, { employees: employeeRows });
  }
  // Colaboradores management
  if (pathname === "/api/collaborators" && method === "GET") {
    const employeeRows = isAdmin(user)
      ? db.collaborators
      : db.collaborators.map(({ id, name, email, active }) => ({ id, name, email, active }));
    return json(response, 200, { collaborators: employeeRows });
  }
  if (pathname === "/api/collaborators" && method === "POST") {
    if (!isAdmin(user))
      return json(response, 403, { error: "Solo un administrador puede agregar colaboradores." });
    const body = await readRequestBody(request);
    const { name, email, active } = body;
    if (!name)
      return json(response, 400, { error: "El nombre es requerido." });
    const newCollaborator = {
      id: crypto.randomUUID(),
      name: name.trim(),
      email: (email || "").trim(),
      active: active !== false,
      createdAt: getCurrentTimestamp(),
    };
    db.collaborators = db.collaborators || [];
    db.collaborators.push(newCollaborator);
    await persistDb(db);
    return json(response, 201, { success: true, collaborator: newCollaborator });
  }
  if (pathname === "/api/collaborators/:id" && method === "PUT") {
    if (!isAdmin(user))
      return json(response, 403, { error: "Solo un administrador puede actualizar colaboradores." });
    const parts = pathname.split("/");
    const collaboratorId = parts[parts.length - 1];
    const body = await readRequestBody(request);
    const { active, reason } = body;
    const collaborator = db.collaborators.find((c) => c.id === collaboratorId);
    if (!collaborator)
      return json(response, 404, { error: "Colaborador no encontrado." });
    collaborator.active = active !== false;
    if (reason) collaborator.disableReason = reason;
    collaborator.disabledAt = collaborator.disabledAt || getCurrentTimestamp();
    await persistDb(db);
    return json(response, 200, { success: true, collaborator });
  }
  if (pathname.startsWith("/api/collaborators/") && method === "DELETE") {
    if (!isAdmin(user))
      return json(response, 403, { error: "Solo un administrador puede eliminar colaboradores." });
    const parts = pathname.split("/");
    const collaboratorId = parts[parts.length - 1];
    const index = db.collaborators.findIndex((c) => c.id === collaboratorId);
    if (index === -1)
      return json(response, 404, { error: "Colaborador no encontrado." });
    const removed = db.collaborators.splice(index, 1)[0];
    await persistDb(db);
    return json(response, 200, { success: true, removed });
  }
  if (pathname === "/api/employees" && method === "GET") {
    const employeeRows = isAdmin(user)
      ? db.employees
      : db.employees.map(({ id, name, position, active }) => ({
          id,
          name,
          position,
          active,
        }));
    return json(response, 200, { employees: employeeRows });
  }
  if (pathname === "/api/employees/import" && method === "POST") {
    if (!isAdmin(user))
      return json(response, 403, { error: "Solo un administrador puede importar empleados." });
    const body = await readRequestBody(request);
    let rows;
    try {
      rows = parseEmployeeCsv(body.csv);
    } catch (error) {
      return json(response, 400, { error: error.message || "No se pudo leer el CSV." });
    }
    const documents = new Set(
      db.employees.map((employee) => String(employee.document || "").toLowerCase()).filter(Boolean),
    );
    const emails = new Set(
      db.employees.map((employee) => String(employee.email || "").toLowerCase()).filter(Boolean),
    );
    const imported = [];
    const errors = [];
    let skipped = 0;
    for (const row of rows) {
      if (!row.name) {
        errors.push({ row: row.rowNumber, error: "Falta el nombre." });
        continue;
      }
      if (row.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) {
        errors.push({ row: row.rowNumber, error: "El correo no tiene un formato válido." });
        continue;
      }
      if (row.document.length > 40 || row.name.length > 300 || row.email.length > 160 ||
        row.phone.length > 40 || row.area.length > 120 || row.position.length > 120 ||
        row.costCenterId.length > 60) {
        errors.push({ row: row.rowNumber, error: "Uno de los campos supera su longitud permitida." });
        continue;
      }
      const documentKey = row.document.toLowerCase();
      const emailKey = row.email.toLowerCase();
      if ((documentKey && documents.has(documentKey)) || (emailKey && emails.has(emailKey))) {
        skipped++;
        continue;
      }
      if (documentKey) documents.add(documentKey);
      if (emailKey) emails.add(emailKey);
      imported.push({
        id: createId(),
        name: row.name,
        firstName: row.firstName,
        lastName: row.lastName,
        document: row.document,
        email: row.email,
        phone: row.phone,
        area: row.area,
        position: row.position,
        costCenterId: row.costCenterId,
        vacationDaysPerYear: 15,
        vacationDaysAdjustment: 0,
        excludedTemplateIds: [],
        active: true,
        createdAt: getCurrentTimestamp(),
      });
    }
    if (imported.length) {
      db.employees.push(...imported);
      recordAuditEvent({
        action: "IMPORT_EMPLOYEES",
        entityType: "employee",
        entityId: "bulk",
        before: null,
        after: imported,
        reason: `Importación de ${imported.length} colaboradores`,
        user,
      });
      await persistDb(db);
    }
    return json(response, 200, {
      created: imported.length,
      skipped,
      errors: errors.slice(0, 25),
      errorCount: errors.length,
    });
  }
  if (pathname === "/api/employees" && method === "POST") {
    if (!isAdmin(user))
      return json(response, 403, {
        error: "Solo un administrador puede gestionar empleados.",
      });
    const employeeData = await readRequestBody(request);
    if (!employeeData.name?.trim())
      return json(response, 400, { error: "El nombre es obligatorio." });
    const vacationDaysPerYear = Number(employeeData.vacationDaysPerYear ?? 15);
    const vacationDaysAdjustment = Number(employeeData.vacationDaysAdjustment ?? 0);
    if (
      !Number.isFinite(vacationDaysPerYear) ||
      vacationDaysPerYear < 0 ||
      vacationDaysPerYear > 365 ||
      !Number.isFinite(vacationDaysAdjustment) ||
      vacationDaysAdjustment < -365 ||
      vacationDaysAdjustment > 365
    )
      return json(response, 400, { error: "Los días de vacaciones deben estar dentro del rango permitido." });
    let excludedTemplateIds = [];
    if (employeeData.excludedTemplateIds !== undefined) {
      if (
        !Array.isArray(employeeData.excludedTemplateIds) ||
        employeeData.excludedTemplateIds.some(
          (templateId) =>
            typeof templateId !== "string" ||
            !db.templates.some((template) => template.id === templateId),
        )
      )
        return json(response, 400, {
          error: "Las exclusiones de turno deben corresponder a turnos existentes.",
        });
      excludedTemplateIds = [...new Set(employeeData.excludedTemplateIds)];
    }
    const newEmployee = {
      id: createId(),
      name: employeeData.name.trim(),
      firstName: String(employeeData.firstName || "").trim(),
      lastName: String(employeeData.lastName || "").trim(),
      document: employeeData.document || "",
      email: employeeData.email || "",
      phone: String(employeeData.phone || "").trim(),
      area: String(employeeData.area || "").trim(),
      position: employeeData.position || "Colaborador",
      costCenterId: employeeData.costCenterId || "",
      vacationDaysPerYear,
      vacationDaysAdjustment,
      excludedTemplateIds,
      active: employeeData.active !== false,
      createdAt: getCurrentTimestamp(),
    };
    db.employees.push(newEmployee);
    recordAuditEvent({
      action: "CREATE_EMPLOYEE",
      entityType: "employee",
      entityId: newEmployee.id,
      before: null,
      after: newEmployee,
      reason: "Creación de colaborador",
      user,
    });
    await persistDb(db);
    return json(response, 201, { employee: newEmployee });
  }
  const employeePathMatch = pathname.match(/^\/api\/employees\/([^/]+)$/);
  if (employeePathMatch && method === "PATCH") {
    if (!isAdmin(user))
      return json(response, 403, { error: "Sin permisos." });
    const employee = db.employees.find(
      (databaseEmployee) =>
        databaseEmployee.id === employeePathMatch[1],
    );
    if (!employee)
      return json(response, 404, { error: "Empleado no encontrado." });
    const employeeChanges = await readRequestBody(request);
    const employeeBefore = { ...employee };
    for (const [propertyName, minimum, maximum] of [
      ["vacationDaysPerYear", 0, 365],
      ["vacationDaysAdjustment", -365, 365],
    ]) {
      if (employeeChanges[propertyName] === undefined) continue;
      const propertyValue = Number(employeeChanges[propertyName]);
      if (!Number.isFinite(propertyValue) || propertyValue < minimum || propertyValue > maximum)
        return json(response, 400, { error: "Los días de vacaciones deben estar dentro del rango permitido." });
      employeeChanges[propertyName] = propertyValue;
    }
    if (employeeChanges.excludedTemplateIds !== undefined) {
      if (
        !Array.isArray(employeeChanges.excludedTemplateIds) ||
        employeeChanges.excludedTemplateIds.some(
          (templateId) =>
            typeof templateId !== "string" ||
            !db.templates.some((template) => template.id === templateId),
        )
      )
        return json(response, 400, {
          error: "Las exclusiones de turno deben corresponder a turnos existentes.",
        });
      employeeChanges.excludedTemplateIds = [
        ...new Set(employeeChanges.excludedTemplateIds),
      ];
    }
    for (const propertyName of [
      "name",
      "firstName",
      "lastName",
      "document",
      "email",
      "phone",
      "area",
      "position",
      "costCenterId",
      "vacationDaysPerYear",
      "vacationDaysAdjustment",
      "excludedTemplateIds",
      "active",
    ])
      if (employeeChanges[propertyName] !== undefined)
        employee[propertyName] =
          typeof employeeChanges[propertyName] === "string"
            ? employeeChanges[propertyName].trim()
            : employeeChanges[propertyName];
    recordAuditEvent({
      action: "UPDATE_EMPLOYEE",
      entityType: "employee",
      entityId: employee.id,
      before: employeeBefore,
      after: employee,
      reason: employeeChanges.reason || "Actualización de colaborador",
      user,
    });
    await persistDb(db);
    return json(response, 200, { employee });
  }
  if (employeePathMatch && method === "DELETE") {
    if (!isAdmin(user))
      return json(response, 403, { error: "Sin permisos." });
    const employee = db.employees.find(
      (databaseEmployee) =>
        databaseEmployee.id === employeePathMatch[1],
    );
    if (!employee)
      return json(response, 404, { error: "Colaborador no encontrado." });
    if (tieneVinculosColaborador(db, employee.id))
      return json(response, 409, {
        error:
          "No se puede eliminar porque tiene historial o registros asociados. Desactívalo para conservar sus datos.",
      });

    db.employees = db.employees.filter(
      (databaseEmployee) => databaseEmployee.id !== employee.id,
    );
    recordAuditEvent({
      action: "DELETE_EMPLOYEE",
      entityType: "employee",
      entityId: employee.id,
      before: employee,
      after: null,
      reason: "Eliminación de colaborador sin registros asociados",
      user,
    });
    await persistDb(db);
    return json(response, 200, {
      success: true,
      deletedEmployeeId: employee.id,
    });
  }
  if (pathname === "/api/templates" && method === "GET")
    return json(response, 200, { templates: db.templates });
  const templatePathMatch = pathname.match(/^\/api\/templates\/([^/]+)$/);
  if (templatePathMatch && method === "PATCH") {
    if (!isAdmin(user))
      return json(response, 403, { error: "Solo un administrador puede editar turnos." });
    const template = db.templates.find(
      (savedTemplate) => savedTemplate.id === templatePathMatch[1],
    );
    if (!template)
      return json(response, 404, { error: "Turno no encontrado." });
    const templateChanges = await readRequestBody(request);
    const templateBefore = {
      ...template,
      days: structuredClone(template.days || {}),
      sourceIds: structuredClone(template.sourceIds || {}),
    };
    const validationError = validateTemplateChanges(templateChanges);
    if (validationError)
      return json(response, 400, { error: validationError });
    template.name = templateChanges.name.trim();
    template.description = templateChanges.description.trim();
    template.days = templateChanges.days;
    template.sourceIds = templateChanges.sourceIds;
    recordAuditEvent({
      action: "UPDATE_TEMPLATE",
      entityType: "template",
      entityId: template.id,
      before: templateBefore,
      after: template,
      reason: templateChanges.reason || "Actualización de turno",
      user,
    });
    await persistDb(db);
    return json(response, 200, { template });
  }
  if (pathname === "/api/settings" && method === "GET")
    return json(response, 200, { settings: db.settings });
  if (pathname === "/api/settings" && method === "PATCH") {
    if (!isAdmin(user))
      return json(response, 403, { error: "Sin permisos." });
    const settingsChanges = await readRequestBody(request);
    const settingsBefore = { ...db.settings };
    const numericSettings = [
      ["maxWeeklyHours", 0, 60],
      ["minRestHours", 0, 24],
      ["maxConsecutiveDays", 0, 14],
      ["minWeeklyRestDays", 0, 7],
    ];
    for (const [settingName, minimum, maximum] of numericSettings) {
      if (settingsChanges[settingName] === undefined) continue;
      const settingValue = Number(settingsChanges[settingName]);
      if (!Number.isFinite(settingValue) || settingValue < minimum || settingValue > maximum)
        return json(response, 400, { error: `El valor de ${settingName} debe estar entre ${minimum} y ${maximum}.` });
    }
    if (settingsChanges.coverage !== undefined) {
      const coverageResult = normalizeCoverageSettings(settingsChanges.coverage);
      if (coverageResult.error)
        return json(response, 400, { error: coverageResult.error });
    }
    if (settingsChanges.weeklySlots !== undefined) {
      if (
        !settingsChanges.weeklySlots ||
        typeof settingsChanges.weeklySlots !== "object" ||
        Array.isArray(settingsChanges.weeklySlots) ||
        Object.entries(settingsChanges.weeklySlots).some(
          ([templateId, slotCount]) =>
            !db.templates.some((template) => template.id === templateId) ||
            !Number.isInteger(Number(slotCount)) ||
            Number(slotCount) < 0 ||
            Number(slotCount) > 20,
        )
      )
        return json(response, 400, { error: "Los puestos semanales deben ser enteros de 0 a 20 y pertenecer a turnos existentes." });
    }
    if (
      settingsChanges.holidays !== undefined &&
      (!Array.isArray(settingsChanges.holidays) ||
        settingsChanges.holidays.some((holiday) => !isValidISODate(holiday)))
    )
      return json(response, 400, { error: "Los festivos deben ser una lista de fechas válidas en formato AAAA-MM-DD." });
    if (settingsChanges.overtimeRules !== undefined) {
      const overtimeChanges = settingsChanges.overtimeRules;
      if (!overtimeChanges || typeof overtimeChanges !== "object" || Array.isArray(overtimeChanges))
        return json(response, 400, { error: "Las reglas de horas extras no son válidas." });
      for (const [settingName, minimum, maximum] of [
        ["dailyOrdinaryHours", 0, 24],
        ["weeklyOrdinaryHours", 0, 168],
      ]) {
        if (overtimeChanges[settingName] === undefined) continue;
        const settingValue = Number(overtimeChanges[settingName]);
        if (!Number.isFinite(settingValue) || settingValue < minimum || settingValue > maximum)
          return json(response, 400, { error: `${settingName} debe estar entre ${minimum} y ${maximum}.` });
      }
      for (const timeSetting of ["nightStart", "nightEnd"]) {
        if (
          overtimeChanges[timeSetting] !== undefined &&
          !/^([01]\d|2[0-3]):[0-5]\d$/.test(overtimeChanges[timeSetting])
        )
          return json(response, 400, { error: `La hora ${timeSetting} debe usar formato HH:MM.` });
      }
      if (overtimeChanges.surcharges !== undefined) {
        const surchargeChanges = overtimeChanges.surcharges;
        if (
          !surchargeChanges ||
          typeof surchargeChanges !== "object" ||
          Array.isArray(surchargeChanges) ||
          Object.values(surchargeChanges).some(
            (surcharge) =>
              !Number.isFinite(Number(surcharge)) ||
              Number(surcharge) < 0 ||
              Number(surcharge) > 5,
          )
        )
          return json(response, 400, { error: "Los recargos deben ser porcentajes entre 0 y 500." });
      }
    }
    if (settingsChanges.maxWeeklyHours !== undefined)
      db.settings.maxWeeklyHours = Number(settingsChanges.maxWeeklyHours);
    if (settingsChanges.minRestHours !== undefined)
      db.settings.minRestHours = Number(settingsChanges.minRestHours);
    if (settingsChanges.maxConsecutiveDays !== undefined)
      db.settings.maxConsecutiveDays = Number(settingsChanges.maxConsecutiveDays);
    if (settingsChanges.minWeeklyRestDays !== undefined)
      db.settings.minWeeklyRestDays = Number(settingsChanges.minWeeklyRestDays);
    if (settingsChanges.weeklySlots)
      db.settings.weeklySlots = { ...db.settings.weeklySlots, ...settingsChanges.weeklySlots };
    if (settingsChanges.coverage) {
      db.settings.coverage = {
        night: 1,
        afternoon: 2,
        morning: "rest",
        saturdayMorning: 2,
        sunday: 1,
        holiday: 1,
        ...db.settings.coverage,
        ...settingsChanges.coverage,
      };
    }
    if (settingsChanges.holidays)
      db.settings.holidays = [...new Set(settingsChanges.holidays)];
    if (settingsChanges.overtimeRules && typeof settingsChanges.overtimeRules === "object")
      db.settings.overtimeRules = { ...(db.settings.overtimeRules || {}), ...settingsChanges.overtimeRules };
    if (settingsChanges.geovictoriaCostCenterId !== undefined)
      db.settings.geovictoriaCostCenterId = String(settingsChanges.geovictoriaCostCenterId || "").trim();
    if (settingsChanges.geovictoriaRestShiftId !== undefined)
      db.settings.geovictoriaRestShiftId = String(settingsChanges.geovictoriaRestShiftId || "").trim();
    for (const settingName of [
      "directoryHeader",
      "directoryCompany",
      "directoryContract",
      "directoryAfterHoursLabel",
      "directoryAfterHoursPhone",
      "directoryAfterHoursSchedule",
    ])
      if (settingsChanges[settingName] !== undefined)
        db.settings[settingName] = String(settingsChanges[settingName] || "").trim();
    if (settingsChanges.directoryAfterHoursEnabled !== undefined)
      db.settings.directoryAfterHoursEnabled = Boolean(settingsChanges.directoryAfterHoursEnabled);
    if (settingsChanges.weeklyScheduleEmailEnabled !== undefined)
      if (typeof settingsChanges.weeklyScheduleEmailEnabled !== "boolean")
        return json(response, 400, { error: "La activación del correo semanal debe ser verdadera o falsa." });
    if (settingsChanges.weeklyScheduleSendTime !== undefined &&
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(settingsChanges.weeklyScheduleSendTime))
      return json(response, 400, { error: "La hora del correo semanal debe usar formato HH:MM." });
    if (settingsChanges.weeklyScheduleSendDay !== undefined) {
      const sendDay = Number(settingsChanges.weeklyScheduleSendDay);
      if (!Number.isInteger(sendDay) || sendDay < 0 || sendDay > 6)
        return json(response, 400, { error: "El día del correo semanal debe estar entre 0 (domingo) y 6 (sábado)." });
    }
    if (settingsChanges.weeklyScheduleTimezone !== undefined) {
      if (typeof settingsChanges.weeklyScheduleTimezone !== "string" ||
        !settingsChanges.weeklyScheduleTimezone.trim())
        return json(response, 400, { error: "Indica una zona horaria IANA válida." });
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: settingsChanges.weeklyScheduleTimezone.trim() });
      } catch {
        return json(response, 400, { error: "La zona horaria IANA no es válida." });
      }
    }
    if (
      settingsChanges.workflowNotificationsEnabled !== undefined &&
      typeof settingsChanges.workflowNotificationsEnabled !== "boolean"
    )
      return json(response, 400, { error: "La activación de notificaciones debe ser verdadera o falsa." });
    if (settingsChanges.notificationChannels !== undefined) {
      const channels = settingsChanges.notificationChannels;
      if (
        !channels ||
        typeof channels !== "object" ||
        Array.isArray(channels) ||
        Object.entries(channels).some(
          ([channel, enabled]) =>
            !["EMAIL", "SMS"].includes(channel) || typeof enabled !== "boolean",
        )
      )
        return json(response, 400, { error: "Los canales de notificación no son válidos." });
    }
    if (settingsChanges.notificationPreferences !== undefined) {
      const preferences = settingsChanges.notificationPreferences;
      if (
        !preferences ||
        typeof preferences !== "object" ||
        Array.isArray(preferences) ||
        Object.entries(preferences).some(
          ([key, preference]) =>
            !(
              key === "role:ADMIN" ||
              db.users.some((savedUser) => savedUser.id === key) ||
              db.employees.some((savedEmployee) => savedEmployee.id === key)
            ) ||
            !preference ||
            typeof preference !== "object" ||
            Array.isArray(preference) ||
            Object.entries(preference).some(
              ([channel, enabled]) =>
                !["email", "sms"].includes(channel) ||
                typeof enabled !== "boolean",
            ),
        )
      )
        return json(response, 400, { error: "Las preferencias de notificación no son válidas." });
    }
    if (settingsChanges.workflowNotificationEvents !== undefined) {
      const events = settingsChanges.workflowNotificationEvents;
      if (
        !events ||
        typeof events !== "object" ||
        Array.isArray(events) ||
        Object.values(events).some((enabled) => typeof enabled !== "boolean")
      )
        return json(response, 400, { error: "La configuración de eventos de notificación no es válida." });
    }
    if (settingsChanges.workflowNotificationsEnabled !== undefined)
      db.settings.workflowNotificationsEnabled = settingsChanges.workflowNotificationsEnabled;
    if (settingsChanges.notificationChannels !== undefined)
      db.settings.notificationChannels = {
        ...(db.settings.notificationChannels || {}),
        ...settingsChanges.notificationChannels,
      };
    if (settingsChanges.notificationPreferences !== undefined)
      db.settings.notificationPreferences = {
        ...(db.settings.notificationPreferences || {}),
        ...settingsChanges.notificationPreferences,
      };
    if (settingsChanges.workflowNotificationEvents !== undefined)
      db.settings.workflowNotificationEvents = {
        ...(db.settings.workflowNotificationEvents || {}),
        ...settingsChanges.workflowNotificationEvents,
      };
    if (settingsChanges.weeklyScheduleEmailEnabled !== undefined)
      db.settings.weeklyScheduleEmailEnabled = Boolean(settingsChanges.weeklyScheduleEmailEnabled);
    if (settingsChanges.weeklyScheduleSendTime !== undefined)
      db.settings.weeklyScheduleSendTime = settingsChanges.weeklyScheduleSendTime;
    if (settingsChanges.weeklyScheduleSendDay !== undefined)
      db.settings.weeklyScheduleSendDay = Number(settingsChanges.weeklyScheduleSendDay);
    if (settingsChanges.weeklyScheduleTimezone !== undefined)
      db.settings.weeklyScheduleTimezone = settingsChanges.weeklyScheduleTimezone.trim();
    recordAuditEvent({
      action: "UPDATE_SETTINGS",
      entityType: "settings",
      entityId: "global",
      before: settingsBefore,
      after: db.settings,
      reason: settingsChanges.reason || "Cambio de configuración",
      user,
    });
    await persistDb(db);
    return json(response, 200, { settings: db.settings });
  }
  if (pathname === "/api/availability" && method === "GET") {
    let availabilityEvents = db.availabilityEvents;
    if (!isAdmin(user)) {
      if (!user.employeeId)
        return json(response, 200, { availabilityEvents: [] });
      availabilityEvents = availabilityEvents.filter(
        (availabilityEvent) =>
          availabilityEvent.employeeId === user.employeeId,
      );
    }
    const startDate = requestUrl.searchParams.get("from");
    const endDate = requestUrl.searchParams.get("to");
    if (startDate)
      availabilityEvents = availabilityEvents.filter(
        (availabilityEvent) => availabilityEvent.endDate >= startDate,
      );
    if (endDate)
      availabilityEvents = availabilityEvents.filter(
        (availabilityEvent) => availabilityEvent.startDate <= endDate,
      );
    return json(response, 200, { availabilityEvents });
  }
  if (pathname === "/api/availability" && method === "POST") {
    const absenceRequest = await readRequestBody(request);
    const employeeId = isAdmin(user)
      ? absenceRequest.employeeId
      : user.employeeId;
    if (!isAdmin(user) && !employeeId)
      return json(response, 403, {
        error: "Tu usuario no está asociado a un colaborador.",
      });
    const employee = db.employees.find(
      (databaseEmployee) =>
        databaseEmployee.id === employeeId && databaseEmployee.active,
    );
    if (!employee)
      return json(response, 400, {
        error: "Selecciona un colaborador activo.",
      });
    if (!ABSENCE_TYPES.includes(absenceRequest.type))
      return json(response, 400, {
        error: "Selecciona un tipo de ausencia válido.",
      });
    if (
      !isValidISODate(absenceRequest.startDate) ||
      !isValidISODate(absenceRequest.endDate) ||
      absenceRequest.endDate < absenceRequest.startDate
    )
      return json(response, 400, {
        error: "El período de ausencia no es válido.",
      });
    const description = String(absenceRequest.description || "").trim();
    if (description.length > 500)
      return json(response, 400, {
        error: "El detalle no puede superar 500 caracteres.",
      });
    const overlappingRequest = db.availabilityEvents.some(
      (existingEvent) =>
        existingEvent.employeeId === employee.id &&
        !["RECHAZADA", "CANCELADA"].includes(existingEvent.status) &&
        absenceRequest.startDate <= existingEvent.endDate &&
        absenceRequest.endDate >= existingEvent.startDate,
    );
    if (overlappingRequest)
      return json(response, 409, {
        error:
          "Ya existe una solicitud pendiente o aprobada que se cruza con esas fechas.",
      });
    const newAvailabilityEvent = {
      id: createId(),
      employeeId: employee.id,
      employeeName: employee.name,
      type: absenceRequest.type,
      startDate: absenceRequest.startDate,
      endDate: absenceRequest.endDate,
      description,
      status: "PENDIENTE",
      requestedBy: user.id,
      requesterName: user.name,
      createdAt: getCurrentTimestamp(),
      reviewedBy: null,
      reviewedAt: null,
    };
    db.availabilityEvents.push(newAvailabilityEvent);
    recordAuditEvent({
      action: "CREATE_ABSENCE",
      entityType: "absence",
      entityId: newAvailabilityEvent.id,
      before: null,
      after: newAvailabilityEvent,
      reason: "Solicitud de ausencia",
      user,
    });
    createNotification({
      type: "ABSENCE_REQUEST",
      message: `Nueva solicitud de ${newAvailabilityEvent.type} de ${employee.name}.`,
      audience: "ADMIN",
      employeeId: employee.id,
      relatedId: newAvailabilityEvent.id,
    });
    await persistDb(db);
    return json(response, 201, {
      availabilityEvent: newAvailabilityEvent,
    });
  }
  const availabilityPathMatch = pathname.match(
    /^\/api\/availability\/([^/]+)$/,
  );
  if (availabilityPathMatch && method === "PATCH") {
    const availabilityEvent = db.availabilityEvents.find(
      (event) => event.id === availabilityPathMatch[1],
    );
    if (!availabilityEvent)
      return json(response, 404, {
        error: "Solicitud de ausencia no encontrada.",
      });
    const reviewRequest = await readRequestBody(request);
    const availabilityBefore = { ...availabilityEvent };
    const now = getCurrentTimestamp();
    const isOwner =
      Boolean(user.employeeId) &&
      user.employeeId === availabilityEvent.employeeId;
    const isRequester = availabilityEvent.requestedBy === user.id;
    if (reviewRequest.status === "CANCELADA") {
      if (!isAdmin(user) && !isOwner && !isRequester)
        return json(response, 403, {
          error:
            "Solo el colaborador asociado o un administrador puede cancelar esta ausencia.",
        });
      if (availabilityEvent.status === "CANCELADA")
        return json(response, 409, {
          error: "La ausencia ya está cancelada.",
        });
      availabilityEvent.status = "CANCELADA";
      availabilityEvent.cancelledBy = user.id;
      availabilityEvent.cancelledByName = user.name;
      availabilityEvent.cancelledAt = now;
      discardPendingSuggestions(
        availabilityEvent.id,
        user,
        "Ausencia cancelada.",
      );
      recordAuditEvent({
        action: "CANCEL_ABSENCE",
        entityType: "absence",
        entityId: availabilityEvent.id,
        before: availabilityBefore,
        after: availabilityEvent,
        reason: reviewRequest.reason || "Ausencia cancelada",
        user,
      });
      createNotification({
        type: "ABSENCE_CANCELLED",
        message: "Una solicitud de ausencia fue cancelada.",
        userId: availabilityEvent.requestedBy,
        employeeId: availabilityEvent.employeeId,
        relatedId: availabilityEvent.id,
      });
      await persistDb(db);
      return json(response, 200, { availabilityEvent });
    }
    if (!isAdmin(user))
      return json(response, 403, {
        error: "Solo un administrador puede revisar las solicitudes.",
      });
    if (availabilityEvent.status !== "PENDIENTE")
      return json(response, 409, {
        error: "Solo se pueden revisar solicitudes pendientes.",
      });
    if (!["APROBADA", "RECHAZADA"].includes(reviewRequest.status))
      return json(response, 400, {
        error: "El resultado debe ser aprobado o rechazado.",
      });
    let cancelledAssignments = 0;
    let suggestionsCreated = 0;
    if (reviewRequest.status === "APROBADA") {
      const conflictingAssignments = db.assignments.filter((assignment) =>
        assignmentOverlapsAvailability(assignment, availabilityEvent),
      );
      if (conflictingAssignments.length) {
        const conflictSummary = conflictingAssignments.map((assignment) => ({
          id: assignment.id,
          employeeName: assignment.employeeName,
          date: assignment.date,
          templateName: assignment.templateName,
          status: assignment.status,
          protected: Boolean(assignment.protected),
        }));
        if (!reviewRequest.resolveConflicts)
          return json(response, 409, {
            error: `No se puede aprobar todavía: ${conflictingAssignments.length} turno(s) existentes se cruzan con estas fechas. Confirma si deseas cancelarlos o reasígnalos primero.`,
            conflicts: conflictSummary,
          });
        const protectedConflicts = conflictingAssignments.filter(
          (assignment) =>
            assignment.protected || assignment.status === "BLOQUEADO",
        );
        if (protectedConflicts.length && !reviewRequest.force)
          return json(response, 409, {
            error: `Hay ${protectedConflicts.length} turno(s) bloqueado(s) en conflicto. Desbloquéalos o confirma la cancelación forzada.`,
            conflicts: conflictSummary,
          });
        const suggestionResult = generateSuggestionsForAbsence(
          availabilityEvent,
          user,
        );
        suggestionsCreated = suggestionResult.suggestions.length;
        if (suggestionsCreated) {
          db.absenceReplacementSuggestions.push(
            ...suggestionResult.suggestions,
          );
          createNotification({
            type: "REPLACEMENT_SUGGESTION",
            message: `Se generaron ${suggestionsCreated} sugerencia(s) de reemplazo para la ausencia de ${availabilityEvent.employeeName || availabilityEvent.employeeId}.`,
            audience: "ADMIN",
            relatedId: availabilityEvent.id,
          });
        }
        for (const conflictingAssignment of conflictingAssignments) {
          const before = {
            employeeId: conflictingAssignment.employeeId,
            date: conflictingAssignment.date,
            templateId: conflictingAssignment.templateId,
            status: conflictingAssignment.status,
          };
          conflictingAssignment.status = "CANCELADO";
          conflictingAssignment.updatedAt = now;
          conflictingAssignment.updatedBy = user.id;
          recordAssignmentHistory(
            conflictingAssignment,
            before,
            { ...before, status: conflictingAssignment.status },
            `Cancelado al aprobar ausencia (${availabilityEvent.type})`,
            user,
          );
          cancelledAssignments++;
        }
      }
    }
    availabilityEvent.status = reviewRequest.status;
    availabilityEvent.reviewedBy = user.id;
    availabilityEvent.reviewerName = user.name;
    availabilityEvent.reviewedAt = now;
    if (reviewRequest.status === "RECHAZADA")
      discardPendingSuggestions(
        availabilityEvent.id,
        user,
        "Ausencia rechazada.",
      );
    recordAuditEvent({
      action: reviewRequest.status === "APROBADA" ? "APPROVE_ABSENCE" : "REJECT_ABSENCE",
      entityType: "absence",
      entityId: availabilityEvent.id,
      before: availabilityBefore,
      after: availabilityEvent,
      reason:
        reviewRequest.reason ||
        (reviewRequest.status === "APROBADA"
          ? `Ausencia aprobada; ${cancelledAssignments} turno(s) cancelado(s) y ${suggestionsCreated} sugerencia(s).`
          : "Ausencia rechazada"),
      user,
    });
    createNotification({
      type: `ABSENCE_${reviewRequest.status}`,
      message: reviewRequest.status === "APROBADA"
        ? `Tu solicitud de ${availabilityEvent.type} fue aprobada.`
        : `Tu solicitud de ${availabilityEvent.type} fue rechazada.`,
      userId: availabilityEvent.requestedBy,
      employeeId: availabilityEvent.employeeId,
      relatedId: availabilityEvent.id,
    });
    await persistDb(db);
    return json(response, 200, {
      availabilityEvent,
      cancelledAssignments,
      suggestionsCreated,
    });
  }
  if (pathname === "/api/absence-replacements" && method === "GET") {
    if (!isAdmin(user))
      return json(response, 403, { error: "Solo administradores." });
    const from = requestUrl.searchParams.get("from");
    const to = requestUrl.searchParams.get("to");
    const status = requestUrl.searchParams.get("status");
    let suggestions = [...(db.absenceReplacementSuggestions || [])];
    if (from) suggestions = suggestions.filter((item) => item.date >= from);
    if (to) suggestions = suggestions.filter((item) => item.date <= to);
    if (status)
      suggestions = suggestions.filter((item) => item.status === status);
    const summary = {
      pending: suggestions.filter((item) => item.status === "PENDIENTE").length,
      applied: suggestions.filter((item) => item.status === "APLICADA").length,
      discarded: suggestions.filter((item) => item.status === "DESCARTADA").length,
    };
    return json(response, 200, {
      suggestions,
      replacements: suggestions,
      summary,
    });
  }

  if (pathname === "/api/absence-replacements" && method === "POST") {
    if (!isAdmin(user))
      return json(response, 403, { error: "Solo administradores." });
    const body = await readRequestBody(request);
    const { absenceId } = body;
    if (!absenceId)
      return json(response, 400, { error: "absenceId es requerido." });
    const absence = db.availabilityEvents.find(
      (event) => event.id === absenceId,
    );
    if (!absence)
      return json(response, 404, { error: "Ausencia no encontrada." });
    if (absence.status !== "APROBADA")
      return json(response, 400, {
        error: "Solo se pueden generar sugerencias para ausencias aprobadas.",
      });
    const existing = (db.absenceReplacementSuggestions || []).filter(
      (item) => item.absenceId === absenceId && item.status === "PENDIENTE",
    );
    if (existing.length)
      return json(response, 200, {
        message: "Ya existen sugerencias pendientes para esta ausencia.",
        suggestions: existing,
        warnings: [],
        conflicts: [],
        summary: { totalConflicts: 0, totalSuggestions: existing.length },
      });
    const result = generateSuggestionsForAbsence(absence, user);
    if (result.suggestions.length) {
      db.absenceReplacementSuggestions.push(...result.suggestions);
      recordAuditEvent({
        action: "GENERATE_REPLACEMENT_SUGGESTIONS",
        entityType: "replacementSuggestion",
        entityId: absence.id,
        before: null,
        after: result.suggestions,
        reason: "Generación manual de sugerencias de reemplazo",
        user,
      });
      await persistDb(db);
    }
    return json(response, 200, {
      suggestions: result.suggestions,
      warnings: result.warnings,
      conflicts: result.conflicts,
      summary: result.summary,
    });
  }

  const suggestionPathMatch = pathname.match(
    /^\/api\/absence-replacements\/([^/]+)$/,
  );
  if (suggestionPathMatch && method === "PATCH") {
    if (!isAdmin(user))
      return json(response, 403, { error: "Solo administradores." });
    const suggestion = (db.absenceReplacementSuggestions || []).find(
      (item) => item.id === suggestionPathMatch[1],
    );
    if (!suggestion)
      return json(response, 404, { error: "Sugerencia no encontrada." });
    if (suggestion.status !== "PENDIENTE")
      return json(response, 409, {
        error: "La sugerencia ya fue resuelta.",
        suggestion,
      });
    const body = await readRequestBody(request);
    if (!["APPLY", "DISCARD"].includes(body.action))
      return json(response, 400, {
        error: "La acción debe ser APPLY o DISCARD.",
      });
    if (body.action === "DISCARD") {
      const suggestionBefore = { ...suggestion };
      suggestion.status = "DESCARTADA";
      suggestion.resolvedAt = getCurrentTimestamp();
      suggestion.resolvedBy = user.id;
      suggestion.resolutionReason = body.reason || "Descartada por administrador.";
      recordAuditEvent({
        action: "DISCARD_REPLACEMENT_SUGGESTION",
        entityType: "replacementSuggestion",
        entityId: suggestion.id,
        before: suggestionBefore,
        after: suggestion,
        reason: suggestion.resolutionReason,
        user,
      });
      await persistDb(db);
      return json(response, 200, { suggestion });
    }
    const employee = db.employees.find(
      (item) =>
        item.id === suggestion.employeeId && item.active !== false,
    );
    const template = db.templates.find(
      (item) => item.id === suggestion.templateId,
    );
    if (!employee || !template)
      return json(response, 409, {
        error: "El colaborador o el turno de la sugerencia ya no está disponible.",
        suggestion,
      });
    const { candidate, error: candidateError } = buildCandidateAssignment(
      employee,
      template,
      suggestion.date,
      "BORRADOR",
    );
    if (candidateError)
      return json(response, 409, { error: candidateError, suggestion });
    const validation = validateAssignmentCandidate(candidate);
    if (validation)
      return json(response, 409, {
        error: `No se puede aplicar la sugerencia: ${validation.error}`,
        conflict: validation.conflict || null,
        absence: validation.absence || null,
        suggestion,
      });
    const now = getCurrentTimestamp();
    const replacementForId = suggestion.replacementForId || suggestion.replacementFor;
    const assignment = {
      ...candidate,
      id: createId(),
      source: "REEMPLAZO",
      protected: false,
      createdAt: now,
      createdBy: user.id,
      replacementFor: replacementForId,
      replacementForId,
      replacementForName: suggestion.replacementForName,
      notes: suggestion.reason || `Reemplazo por ${suggestion.absenceType}`,
    };
    const suggestionBefore = { ...suggestion };
    db.assignments.push(assignment);
    recordAssignmentHistory(
      assignment,
      {},
      {
        employeeId: assignment.employeeId,
        date: assignment.date,
        templateId: assignment.templateId,
        status: "BORRADOR",
      },
      `Sugerencia de reemplazo aplicada para ${suggestion.replacementForName || replacementForId}`,
      user,
    );
    suggestion.status = "APLICADA";
    suggestion.assignmentId = assignment.id;
    suggestion.resolvedAt = now;
    suggestion.resolvedBy = user.id;
    recordAuditEvent({
      action: "APPLY_REPLACEMENT_SUGGESTION",
      entityType: "replacementSuggestion",
      entityId: suggestion.id,
      before: suggestionBefore,
      after: { ...suggestion, assignmentId: assignment.id },
      reason: `Reemplazo aplicado: ${assignment.id}`,
      user,
    });
    await persistDb(db);
    return json(response, 200, { suggestion, assignment });
  }

  if (pathname === "/api/absence-replacements/history" && method === "GET") {
    if (!isAdmin(user))
      return json(response, 403, { error: "Solo administradores." });
    const employeeId = requestUrl.searchParams.get("employeeId");
    let history = (db.absenceReplacementSuggestions || []).filter((item) =>
      ["APLICADA", "DESCARTADA"].includes(item.status),
    );
    if (employeeId)
      history = history.filter(
        (item) =>
          item.replacementFor === employeeId ||
          item.replacementForId === employeeId ||
          item.employeeId === employeeId,
      );
    return json(response, 200, { history });
  }

  if (pathname === "/api/assignments" && method === "GET") {
    let assignments = filterVisibleAssignments(db.assignments, user);
    const startDate = requestUrl.searchParams.get("from");
    const endDate = requestUrl.searchParams.get("to");
    if (startDate)
      assignments = assignments.filter(
        (assignment) => assignment.date >= startDate,
      );
    if (endDate)
      assignments = assignments.filter(
        (assignment) => assignment.date <= endDate,
      );
    return json(response, 200, {
      assignments: assignments.map(publicAssignment),
    });
  }
  if (pathname === "/api/assignments" && method === "POST") {
    if (!isAdmin(user))
      return json(response, 403, {
        error: "Solo administradores pueden asignar turnos.",
      });
    const assignmentData = await readRequestBody(request);
    if (!isValidISODate(assignmentData.date))
      return json(response, 400, {
        error: "La fecha de la asignación no es válida.",
      });
    const employee = db.employees.find(
      (databaseEmployee) =>
        databaseEmployee.id === assignmentData.employeeId &&
        databaseEmployee.active,
    );
    const template = db.templates.find(
      (shiftTemplate) => shiftTemplate.id === assignmentData.templateId,
    );
    if (!employee || !template)
      return json(response, 400, {
        error: "Empleado, turno y fecha son obligatorios.",
      });
    const candidateResult = buildCandidateAssignment(
      employee,
      template,
      assignmentData.date,
      assignmentData.status === "PUBLICADO" ? "PUBLICADO" : "BORRADOR",
    );
    if (candidateResult.error)
      return json(response, 400, { error: candidateResult.error });
    const validationError = validateAssignmentCandidate(
      candidateResult.candidate,
    );
    if (validationError)
      return json(response, 409, {
        error: validationError.error,
        conflict: validationError.conflict || null,
        absence: validationError.absence || null,
      });
    const assignment = {
      id: createId(),
      ...candidateResult.candidate,
      source: "MANUAL",
      protected: false,
      createdAt: getCurrentTimestamp(),
      updatedAt: getCurrentTimestamp(),
      createdBy: user.id,
    };
    if (assignment.status === "PUBLICADO")
      assignment.publishedAt = getCurrentTimestamp();
    db.assignments.push(assignment);
    recordAssignmentHistory(
      assignment,
      null,
      {
        employeeId: assignment.employeeId,
        date: assignment.date,
        templateId: assignment.templateId,
        status: assignment.status,
      },
      "Creación manual de asignación",
      user,
    );
    await persistDb(db);
    return json(response, 201, { assignment });
  }
  if (pathname === "/api/assignments/swap" && method === "POST") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const swapRequest = await readRequestBody(request);
    const result = performAssignmentSwap(user, swapRequest);
    if (result.status !== 200) {
      return json(response, result.status, {
        error: result.error,
        ...(result.conflict ? { conflict: result.conflict } : {}),
        ...(result.absence ? { absence: result.absence } : {}),
      });
    }
    await persistDb(db);
    return json(response, 200, {
      assignments: result.assignments,
      message: result.message,
    });
  }
  const assignmentPathMatch = pathname.match(/^\/api\/assignments\/([^/]+)$/);
  if (assignmentPathMatch && (method === "PATCH" || method === "DELETE")) {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const assignment = db.assignments.find(
      (databaseAssignment) =>
        databaseAssignment.id === assignmentPathMatch[1],
    );
    if (!assignment)
      return json(response, 404, { error: "Asignación no encontrada." });
    const now = getCurrentTimestamp();
    if (method === "DELETE") {
      if (assignment.protected || assignment.status === "BLOQUEADO")
        return json(response, 409, {
          error: "Desbloquea la asignación antes de cancelarla.",
        });
      const before = {
        employeeId: assignment.employeeId,
        date: assignment.date,
        templateId: assignment.templateId,
        status: assignment.status,
      };
      assignment.status = "CANCELADO";
      assignment.updatedAt = now;
      assignment.updatedBy = user.id;
      recordAssignmentHistory(
        assignment,
        before,
        { ...before, status: assignment.status },
        "Cancelación manual",
        user,
      );
      await persistDb(db);
      return json(response, 200, { assignment });
    }
    const assignmentChanges = await readRequestBody(request);
    const previousStatus = assignment.status;
    const before = {
      employeeId: assignment.employeeId,
      date: assignment.date,
      templateId: assignment.templateId,
      status: assignment.status,
    };
    if (
      (assignment.protected || assignment.status === "BLOQUEADO") &&
      !assignmentChanges.confirmProtected
    )
      return json(response, 409, {
        error:
          "La asignación está bloqueada. Confirma explícitamente el cambio.",
      });
    const targetEmployee = assignmentChanges.employeeId
      ? db.employees.find(
          (employee) =>
            employee.id === assignmentChanges.employeeId && employee.active,
        )
      : db.employees.find(
          (employee) => employee.id === assignment.employeeId,
        );
    if (!targetEmployee)
      return json(response, 400, { error: "Empleado inválido o inactivo." });
    const targetTemplate = assignmentChanges.templateId
      ? db.templates.find(
          (template) => template.id === assignmentChanges.templateId,
        )
      : db.templates.find(
          (template) => template.id === assignment.templateId,
        );
    if (!targetTemplate)
      return json(response, 400, { error: "Tipo de jornada inválido." });
    const targetDate = assignmentChanges.date || assignment.date;
    if (!isValidISODate(targetDate))
      return json(response, 400, { error: "La fecha no es válida." });
    const requestedStatus = assignmentChanges.status;
    if (
      requestedStatus !== undefined &&
      !canTransitionAssignmentStatus(assignment.status, requestedStatus)
    )
      return json(response, 409, {
        error: `No se puede cambiar el estado de ${assignment.status} a ${requestedStatus}.`,
      });
    const targetStatus = requestedStatus || assignment.status;
    const scheduleChanged =
      targetEmployee.id !== assignment.employeeId ||
      targetTemplate.id !== assignment.templateId ||
      targetDate !== assignment.date;
    const publishing =
      targetStatus === "PUBLICADO" && assignment.status !== "PUBLICADO";
    let historyReason = assignmentChanges.reason || "Modificación manual";
    let candidate = {
      ...assignment,
      employeeId: targetEmployee.id,
      employeeName: targetEmployee.name,
      templateId: targetTemplate.id,
      templateName: targetTemplate.name,
      group: targetTemplate.group,
      date: targetDate,
      status: targetStatus,
    };
    if (scheduleChanged) {
      const candidateResult = buildCandidateAssignment(
        targetEmployee,
        targetTemplate,
        targetDate,
        targetStatus,
      );
      if (candidateResult.error)
        return json(response, 400, { error: candidateResult.error });
      candidate = { ...candidate, ...candidateResult.candidate };
      const validationError = validateAssignmentCandidate(candidate, [
        assignment.id,
      ]);
      if (validationError)
        return json(response, 409, {
          error: validationError.error,
          conflict: validationError.conflict || null,
          absence: validationError.absence || null,
        });
    }
    if (publishing) {
      const forceError = forcedPublicationError(assignmentChanges);
      if (forceError) return json(response, 400, { error: forceError });
      const dates = [assignment.date, targetDate]
        .filter((date) => isValidISODate(date))
        .sort();
      const hypothetical = db.assignments.map((savedAssignment) =>
        savedAssignment.id === assignment.id
          ? { ...savedAssignment, ...candidate }
          : savedAssignment,
      );
      const validation = validatePublication(db, {
        assignments: hypothetical,
        from: dates[0],
        to: dates[dates.length - 1],
      });
      if (validation?.criticalIssues.length && !assignmentChanges.force)
        return json(response, 409, publicationBlockedPayload(validation));
      if (assignmentChanges.force)
        historyReason = `${historyReason} (publicación forzada: ${assignmentChanges.reason.trim()}; ${validation?.criticalIssues.length ?? 0} incidencia(s) crítica(s))`;
    }
    assignment.employeeId = candidate.employeeId;
    assignment.employeeName = candidate.employeeName;
    assignment.templateId = candidate.templateId;
    assignment.templateName = candidate.templateName;
    assignment.group = candidate.group;
    assignment.date = candidate.date;
    assignment.intervals = candidate.intervals;
    assignment.workMinutes = candidate.workMinutes;
    assignment.status = targetStatus;
    if (targetStatus === "CONFIRMADO") {
      Object.assign(
        assignment,
        applyConfirmationMetadata(assignment, user, now, "ADMIN"),
      );
    } else {
      delete assignment.confirmedAt;
      delete assignment.confirmedBy;
      delete assignment.confirmationChannel;
    }
    if (assignmentChanges.protected !== undefined)
      assignment.protected = Boolean(assignmentChanges.protected);
    if (targetStatus === "PUBLICADO") assignment.publishedAt ||= now;
    if (targetStatus === "BORRADOR") delete assignment.publishedAt;
    assignment.updatedAt = now;
    assignment.updatedBy = user.id;
    const after = {
      employeeId: assignment.employeeId,
      date: assignment.date,
      templateId: assignment.templateId,
      status: assignment.status,
    };
    const reason = historyReason;
    assignment.lastChange = { before, after, reason };
    recordAssignmentHistory(assignment, before, after, reason, user);
    if (targetStatus === "CONFIRMADO" && previousStatus !== "CONFIRMADO") {
      const assignedUser = (db.users || []).find(
        (savedUser) =>
          savedUser.active !== false &&
          savedUser.employeeId === assignment.employeeId,
      );
      createNotification({
        type: "ASSIGNMENT_CONFIRMED",
        message: `Tu turno del ${assignment.date} (${assignment.templateName}) fue confirmado.`,
        userId: assignedUser?.id || null,
        employeeId: assignment.employeeId,
        relatedId: assignment.id,
      });
    }
    await persistDb(db);
    return json(response, 200, { assignment });
  }
  if (pathname === "/api/planning/import-preview" && method === "POST") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const solicitudImportacion = await readRequestBody(request);
    try {
      const matrizAnalizada = await analizarVistaPreviaImportacionPlanificacion({
        workbookBase64: solicitudImportacion.workbookBase64,
        fileName: solicitudImportacion.fileName || "",
        employees: db.employees,
        templates: db.templates,
      });
      return json(response, 200, {
        format: matrizAnalizada.format,
        fileName: matrizAnalizada.fileName,
        sourceRange: matrizAnalizada.sourceRange,
        summary: matrizAnalizada.summary,
        issues: matrizAnalizada.issues,
        sample: matrizAnalizada.records.slice(0, 30),
      });
    } catch (error) {
      return json(response, 400, {
        error: `No se pudo leer la matriz: ${error.message}`,
      });
    }
  }
  if (pathname === "/api/planning/generate" && method === "POST") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const solicitudPlanificacion = await readRequestBody(request);
    let importacionPreparada = null;
    if (solicitudPlanificacion.import?.workbookBase64) {
      try {
        importacionPreparada = await prepararImportacionPlanificacion({
          workbookBase64: solicitudPlanificacion.import.workbookBase64,
          fileName: solicitudPlanificacion.import.fileName || "",
          employees: db.employees,
          templates: db.templates,
          startDate: solicitudPlanificacion.startDate,
          endDate: solicitudPlanificacion.endDate,
          existing: db.assignments,
        });
      } catch (error) {
        return json(response, 400, {
          error: `No se pudo leer la matriz: ${error.message}`,
        });
      }
      const incidenciasBloqueantes = importacionPreparada.issues.filter(
        (incidencia) => incidencia.severity === "error",
      );
      if (incidenciasBloqueantes.length)
        return json(response, 400, {
          error: "La matriz importada tiene incidencias que impiden generar.",
          issues: importacionPreparada.issues,
          summary: importacionPreparada.summary,
        });
    }

    const asignacionesImportadas = (importacionPreparada?.assignments || []).map((asignacion) => ({
      ...asignacion,
      id: createId(),
      createdAt: getCurrentTimestamp(),
      createdBy: user.id,
      planningRunId: null,
    }));
    const asignacionesParaPlanificador = [...db.assignments, ...asignacionesImportadas];
    const resultadoPlanificacion = generatePlan({
      startDate: solicitudPlanificacion.startDate,
      endDate: solicitudPlanificacion.endDate,
      employees: db.employees,
      templates: db.templates,
      existing: asignacionesParaPlanificador,
      blockedKeys: importacionPreparada?.blockedKeys || [],
      availabilityEvents: db.availabilityEvents,
      weeklySlots: db.settings.weeklySlots,
      coverage: db.settings.coverage,
      maxWeeklyHours: db.settings.maxWeeklyHours,
      minRestHours: db.settings.minRestHours,
      maxConsecutiveDays: db.settings.maxConsecutiveDays,
      minWeeklyRestDays: db.settings.minWeeklyRestDays,
      holidays: db.settings.holidays || [],
    });
    // No se reemplaza ninguna asignación. Se agregan solo borradores que no tengan colisión.
    const clavesExistentes = new Set(
      asignacionesParaPlanificador
        .filter((asignacion) => asignacion.status !== "CANCELADO")
        .map((asignacion) => `${asignacion.employeeId}|${asignacion.date}`),
    );
    const asignacionesAgregadas = resultadoPlanificacion.assignments
      .filter(
        (asignacion) =>
          !clavesExistentes.has(`${asignacion.employeeId}|${asignacion.date}`),
      )
      .map((asignacion) => ({
        ...asignacion,
        id: createId(),
        createdAt: getCurrentTimestamp(),
        createdBy: user.id,
        planningRunId: null,
      }));
    const advertenciasImportacion = (importacionPreparada?.issues || [])
      .filter((incidencia) => incidencia.severity === "warning")
      .map((incidencia) => `[Matriz] ${incidencia.message}`);
    const advertencias = [...new Set([...advertenciasImportacion, ...resultadoPlanificacion.warnings])];
    const periodoGeneracion = `${solicitudPlanificacion.startDate} a ${solicitudPlanificacion.endDate}`;
    const sufijoImportacion = importacionPreparada ? " (matriz importada)" : "";
    const generacion = {
      id: createId(),
      name: `Generación ${periodoGeneracion}${sufijoImportacion}`,
      startDate: solicitudPlanificacion.startDate,
      endDate: solicitudPlanificacion.endDate,
      createdAt: getCurrentTimestamp(),
      createdBy: user.id,
      createdByName: user.name,
      status: "BORRADOR",
      created: asignacionesImportadas.length + asignacionesAgregadas.length,
      warnings: advertencias,
      conflicts: resultadoPlanificacion.conflicts || [],
      coverage: resultadoPlanificacion.summary?.coverage || db.settings.coverage,
    };
    for (const asignacion of [...asignacionesImportadas, ...asignacionesAgregadas])
      asignacion.planningRunId = generacion.id;
    db.assignments.push(...asignacionesImportadas, ...asignacionesAgregadas);
    db.planningRuns.push(generacion);
    db.planningRuns = db.planningRuns.slice(-50);
    await persistDb(db);
    return json(response, 200, {
      run: generacion,
      created: asignacionesImportadas.length + asignacionesAgregadas.length,
      imported: asignacionesImportadas.length,
      rests: importacionPreparada?.blockedKeys.length || 0,
      importSummary: importacionPreparada?.summary || null,
      importIssues: importacionPreparada?.issues || [],
      warnings: advertencias,
      conflicts: resultadoPlanificacion.conflicts || [],
      summary: resultadoPlanificacion.summary,
      note: resultadoPlanificacion.note,
    });
  }
  if (pathname === "/api/planning/publish" && method === "POST") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const publishRequest = await readRequestBody(request);
    const selectedAssignmentIds = new Set(publishRequest.ids || []);
    const forceError = forcedPublicationError(publishRequest);
    if (forceError) return json(response, 400, { error: forceError });
    const publishableIds = db.assignments
      .filter(
        (assignment) =>
          assignment.status === "BORRADOR" &&
          (selectedAssignmentIds.size
            ? selectedAssignmentIds.has(assignment.id)
            : true),
      )
      .map((assignment) => assignment.id);
    if (!publishableIds.length)
      return json(response, 400, {
        error: "No hay borradores pendientes por publicar.",
      });
    const validation = validatePublication(db, {
      assignmentIds: publishableIds,
    });
    if (validation?.criticalIssues.length && !publishRequest.force)
      return json(response, 409, publicationBlockedPayload(validation));
    const historyReason = publishRequest.force
      ? `Publicación masiva de borradores (publicación forzada: ${publishRequest.reason.trim()}; ${validation?.criticalIssues.length ?? 0} incidencia(s) crítica(s))`
      : "Publicación masiva de borradores";
    let publishedCount = 0;
    const publishedAt = getCurrentTimestamp();
    for (const assignment of db.assignments) {
      if (
        (selectedAssignmentIds.size
          ? selectedAssignmentIds.has(assignment.id)
          : assignment.status === "BORRADOR") &&
        assignment.status === "BORRADOR"
      ) {
        const before = {
          employeeId: assignment.employeeId,
          date: assignment.date,
          templateId: assignment.templateId,
          status: assignment.status,
        };
        assignment.status = "PUBLICADO";
        assignment.publishedAt = publishedAt;
        assignment.publishedBy = user.id;
        assignment.updatedAt = publishedAt;
        recordAssignmentHistory(
          assignment,
          before,
          { ...before, status: assignment.status },
          historyReason,
          user,
        );
        publishedCount++;
      }
    }
    // Mantiene coherente el estado de cada generación con sus turnos.
    for (const run of db.planningRuns || []) {
      const runAssignments = db.assignments.filter(
        (assignment) => assignment.planningRunId === run.id,
      );
      if (!runAssignments.length) continue;
      const drafts = runAssignments.filter(
        (assignment) => assignment.status === "BORRADOR",
      ).length;
      const published = runAssignments.filter(
        (assignment) => assignment.status === "PUBLICADO",
      ).length;
      if (published && !drafts) {
        run.status = "PUBLICADO";
        run.publishedAt = publishedAt;
      } else if (!published) {
        run.status = "BORRADOR";
        delete run.publishedAt;
      } else run.status = "MIXTO";
    }
    recordAuditEvent({
      action: "PUBLISH_PLANNING",
      entityType: "planningRun",
      entityId: "bulk",
      before: { published: 0 },
      after: { published: publishedCount },
      reason: historyReason,
      user,
    });
    if (publishedCount)
      createNotification({
        type: "PLANNING_PUBLISHED",
        message: `${publishedCount} turno(s) fueron publicados.`,
        audience: "ALL",
      });
    await persistDb(db);
    return json(response, 200, { published: publishedCount });
  }
  if (pathname === "/api/planning/published-months" && method === "GET") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    return json(response, 200, getPublishedRunMonths(db));
  }
  if (pathname === "/api/planning/runs" && method === "GET") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    return json(response, 200, {
      runs: [...(db.planningRuns || [])]
        .reverse()
        .map((run) => summarizePlanningRun(run, db.assignments)),
    });
  }
  const planningRunActionMatch = pathname.match(
    /^\/api\/planning\/runs\/([^/]+)\/(publish|unpublish)$/,
  );
  if (planningRunActionMatch && method === "POST") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const [, runId, action] = planningRunActionMatch;
    const run = (db.planningRuns || []).find(
      (savedRun) => savedRun.id === runId,
    );
    if (!run)
      return json(response, 404, {
        error: "Generación de planeación no encontrada.",
      });
    const runBefore = { ...run };
    const now = getCurrentTimestamp();
    const runAssignments = (db.assignments || []).filter(
      (assignment) => assignment.planningRunId === run.id,
    );
    if (action === "publish") {
      const drafts = runAssignments.filter(
        (assignment) => assignment.status === "BORRADOR",
      );
      if (!drafts.length)
        return json(response, 409, {
          error: "Esta generación no tiene borradores pendientes por publicar.",
        });
      const publishData = await readRequestBody(request);
      const forceError = forcedPublicationError(publishData);
      if (forceError) return json(response, 400, { error: forceError });
      const validation = validatePublication(db, {
        from: run.startDate,
        to: run.endDate,
        assignmentIds: drafts.map((assignment) => assignment.id),
      });
      if (validation?.criticalIssues.length && !publishData.force)
        return json(response, 409, publicationBlockedPayload(validation));
      const historyReason = publishData.force
        ? `Publicación de generación automática (publicación forzada: ${publishData.reason.trim()}; ${validation?.criticalIssues.length ?? 0} incidencia(s) crítica(s))`
        : "Publicación de generación automática";
      for (const assignment of drafts) {
        const before = {
          employeeId: assignment.employeeId,
          date: assignment.date,
          templateId: assignment.templateId,
          status: assignment.status,
        };
        assignment.status = "PUBLICADO";
        assignment.publishedAt = now;
        assignment.publishedBy = user.id;
        assignment.updatedAt = now;
        recordAssignmentHistory(
          assignment,
          before,
          { ...before, status: assignment.status },
          historyReason,
          user,
        );
      }
      run.status = "PUBLICADO";
      run.publishedAt = now;
      createNotification({
        type: "PLANNING_PUBLISHED",
        message: `${drafts.length} turno(s) de la generación ${run.name || run.id} fueron publicados.`,
        audience: "ALL",
      });
    } else {
      const published = runAssignments.filter(
        (assignment) =>
          assignment.status === "PUBLICADO" &&
          !assignment.protected,
      );
      if (!published.length)
        return json(response, 409, {
          error:
            "Esta generación no tiene turnos publicados que se puedan desactivar.",
        });
      for (const assignment of published) {
        const before = {
          employeeId: assignment.employeeId,
          date: assignment.date,
          templateId: assignment.templateId,
          status: assignment.status,
        };
        assignment.status = "BORRADOR";
        delete assignment.publishedAt;
        assignment.updatedAt = now;
        assignment.updatedBy = user.id;
        recordAssignmentHistory(
          assignment,
          before,
          { ...before, status: assignment.status },
          "Desactivación de generación publicada",
          user,
        );
      }
      run.status = "BORRADOR";
      delete run.publishedAt;
    }
    recordAuditEvent({
      action: action === "publish" ? "PUBLISH_PLANNING_RUN" : "UNPUBLISH_PLANNING_RUN",
      entityType: "planningRun",
      entityId: run.id,
      before: runBefore,
      after: run,
      reason:
        action === "publish"
          ? "Publicación de generación automática"
          : "Desactivación de generación publicada",
      user,
    });
    await persistDb(db);
    return json(response, 200, {
      run,
      published: action === "publish" ? runAssignments.filter((a) => a.status === "PUBLICADO").length : 0,
      unpublished: action === "unpublish" ? runAssignments.filter((a) => a.status === "BORRADOR").length : 0,
    });
  }
  const planningRunExportMatch = pathname.match(
    /^\/api\/planning\/runs\/([^/]+)\/export\.xlsx$/,
  );
  if (planningRunExportMatch && method === "GET") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const run = (db.planningRuns || []).find(
      (savedRun) => savedRun.id === planningRunExportMatch[1],
    );
    if (!run)
      return json(response, 404, {
        error: "Generación de planeación no encontrada.",
      });
    const runAssignments = assignmentsForPlanningRun(
      run,
      db.assignments || [],
    );
    if (!runAssignments.length)
      return json(response, 404, {
        error: "La generación no tiene turnos para exportar.",
      });
    const runDb = {
      planningRuns: [run],
      employees: db.employees,
      assignments: runAssignments,
      availabilityEvents: db.availabilityEvents,
      templates: db.templates,
      settings: db.settings,
    };
    const monthlyResult = buildMonthlySheets(runDb, 3);
    if (monthlyResult.error) {
      return json(response, 400, { error: monthlyResult.error });
    }
    const buffer = await buildMonthlyWorkbook(monthlyResult.sheets, {
      employees: db.employees,
    });
    const firstMonthStart = new Date(run.startDate || run.from);
    const monthName = firstMonthStart.toLocaleString("es-MX", { month: "long" });
    const year = firstMonthStart.getFullYear();
    return sendDownload(
      response,
      `Programacion_Turnos_${monthName}_${year}.xlsx`,
      buffer,
      XLSX_CONTENT_TYPE,
    );
  }
  const planningRunDeleteMatch = pathname.match(
    /^\/api\/planning\/runs\/([^/]+)$/,
  );
  if (planningRunDeleteMatch && method === "DELETE") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const run = (db.planningRuns || []).find(
      (savedRun) => savedRun.id === planningRunDeleteMatch[1],
    );
    if (!run)
      return json(response, 404, {
        error: "Generación de planeación no encontrada.",
      });
    const deleteRequest = await readRequestBody(request);
    const runAssignments = (db.assignments || []).filter(
      (assignment) => assignment.planningRunId === run.id,
    );
    const publishedCount = runAssignments.filter(
      (assignment) => assignment.status === "PUBLICADO",
    ).length;
    const blockedCount = runAssignments.filter(
      (assignment) =>
        assignment.status === "BLOQUEADO" || assignment.protected,
    ).length;
    const locked = runAssignments.filter(
      (assignment) =>
        assignment.protected ||
        ["PUBLICADO", "BLOQUEADO"].includes(assignment.status),
    );
    if (locked.length && !deleteRequest.cascade)
      return json(response, 409, {
        error: `La generación tiene ${locked.length} turno(s) publicados o bloqueados asignados a colaboradores. Si confirmas el borrado, esos turnos también se eliminarán de la planeación.`,
        locked: locked.length,
        published: publishedCount,
        blocked: blockedCount,
        requiresCascade: true,
      });
    const now = getCurrentTimestamp();
    for (const assignment of locked) {
      const before = {
        employeeId: assignment.employeeId,
        date: assignment.date,
        templateId: assignment.templateId,
        status: assignment.status,
      };
      recordAssignmentHistory(
        assignment,
        before,
        { ...before, status: "CANCELADO", deletedWithPlanningRun: true },
        `Eliminado al borrar la generación ${run.name || run.id}`,
        user,
      );
      assignment.updatedAt = now;
      assignment.updatedBy = user.id;
    }
    const runAssignmentIds = new Set(
      runAssignments.map((assignment) => assignment.id),
    );
    db.assignments = (db.assignments || []).filter(
      (assignment) => !runAssignmentIds.has(assignment.id),
    );
    db.planningRuns = (db.planningRuns || []).filter(
      (savedRun) => savedRun.id !== run.id,
    );
    if (publishedCount)
      createNotification({
        type: "PLANNING_DELETED",
        message: `Se eliminó una generación de planeación y ${publishedCount} turno(s) publicado(s) dejaron de estar vigentes.`,
        audience: "ALL",
        relatedId: run.id,
      });
    await persistDb(db);
    return json(response, 200, {
      deleted: true,
      removedAssignments: runAssignmentIds.size,
      removedPublished: publishedCount,
      removedBlocked: blockedCount,
    });
  }
  if (pathname === "/api/audit" && method === "GET") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const fromParam = requestUrl.searchParams.get("from");
    const toParam = requestUrl.searchParams.get("to");
    if (fromParam && !isValidISODate(fromParam))
      return json(response, 400, { error: "La fecha inicial no es válida." });
    let from = fromParam || "0000-01-01";
    let to = "9999-12-31";
    if (toParam && isValidISODate(toParam)) to = `${toParam}T23:59:59.999Z`;
    else if (toParam) {
      if (
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(
          toParam,
        ) ||
        Number.isNaN(Date.parse(toParam))
      )
        return json(response, 400, { error: "La fecha final no es válida." });
      to = toParam;
    }
    if (fromParam && toParam && to.slice(0, 10) < from)
      return json(response, 400, {
        error: "La fecha final debe ser igual o posterior a la inicial.",
      });
    const entityType = requestUrl.searchParams.get("entityType");
    const action = requestUrl.searchParams.get("action");
    const userId = requestUrl.searchParams.get("userId");
    const query = requestUrl.searchParams.get("q")?.trim().toLowerCase();
    const requestedLimit = Number(requestUrl.searchParams.get("limit") || 200);
    const limit = Math.min(
      Math.max(Number.isFinite(requestedLimit) ? requestedLimit : 200, 1),
      1000,
    );
    const events = (db.history || [])
      .filter((event) => {
        const at = String(event.at || "");
        if (at < from || at > to) return false;
        if (entityType && event.entityType !== entityType) return false;
        if (action && event.action !== action) return false;
        if (userId && event.userId !== userId) return false;
        if (!query) return true;
        return [event.action, event.entityType, event.entityId, event.reason, event.userName]
          .some((value) => String(value || "").toLowerCase().includes(query));
      })
      .sort((first, second) =>
        String(second.at || "").localeCompare(String(first.at || "")),
      );
    return json(response, 200, {
      events: events.slice(0, limit),
      total: events.length,
    });
  }
  if (pathname === "/api/planning/history" && method === "GET") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const userNames = new Map(
      (db.users || []).map((record) => [
        record.id,
        record.name || record.username,
      ]),
    );
    return json(response, 200, {
      runs: (db.planningRuns || []).map((run) => ({
        ...run,
        createdByName:
          run.createdByName || userNames.get(run.createdBy) || "Administrador",
      })),
      snapshots: db.planningSnapshots || [],
      history: db.history || [],
    });
  }
  if (pathname === "/api/planning/snapshots" && method === "POST") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const snapshotRequest = await readRequestBody(request);
    if (
      !isValidISODate(snapshotRequest.from) ||
      !isValidISODate(snapshotRequest.to) ||
      snapshotRequest.to < snapshotRequest.from
    )
      return json(response, 400, { error: "Indica un período válido para guardar." });
    const snapshotAssignments = db.assignments.filter(
      (assignment) =>
        assignment.date >= snapshotRequest.from &&
        assignment.date <= snapshotRequest.to &&
        assignment.status !== "CANCELADO",
    );
    if (!snapshotAssignments.length)
      return json(response, 409, { error: "No hay turnos para guardar en ese período." });
    const snapshot = {
      id: createId(),
      name: String(snapshotRequest.name || "").trim().slice(0, 100) ||
        `Versión ${snapshotRequest.from} a ${snapshotRequest.to}`,
      from: snapshotRequest.from,
      to: snapshotRequest.to,
      createdAt: getCurrentTimestamp(),
      createdBy: user.id,
      creatorName: user.name,
      assignments: structuredClone(snapshotAssignments),
    };
    db.planningSnapshots.push(snapshot);
    db.planningSnapshots = db.planningSnapshots.slice(-30);
    await persistDb(db);
    return json(response, 201, { snapshot });
  }
  const snapshotRestoreMatch = pathname.match(
    /^\/api\/planning\/snapshots\/([^/]+)\/restore$/,
  );
  if (snapshotRestoreMatch && method === "POST") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const snapshot = db.planningSnapshots.find(
      (savedSnapshot) => savedSnapshot.id === snapshotRestoreMatch[1],
    );
    if (!snapshot)
      return json(response, 404, { error: "Versión de planeación no encontrada." });
    const replaceableDrafts = db.assignments.filter(
      (assignment) =>
        assignment.date >= snapshot.from &&
        assignment.date <= snapshot.to &&
        assignment.status === "BORRADOR" &&
        !assignment.protected,
    );
    const ignoredAssignmentIds = replaceableDrafts.map(
      (assignment) => assignment.id,
    );
    const candidates = [];
    let skippedProtectedAssignments = 0;
    for (const savedAssignment of snapshot.assignments) {
      const employee = db.employees.find(
        (savedEmployee) =>
          savedEmployee.id === savedAssignment.employeeId &&
          savedEmployee.active,
      );
      if (!employee)
        return json(response, 409, {
          error: `No se puede restaurar: ${savedAssignment.employeeName} ya no está activo.`,
        });
      const candidate = {
        ...savedAssignment,
        employeeName: employee.name,
        status: "BORRADOR",
        protected: false,
      };
      const validation = validateAssignmentCandidate(
        candidate,
        ignoredAssignmentIds,
      );
      if (
        validation?.conflict &&
        (validation.conflict.status === "PUBLICADO" ||
          validation.conflict.status === "BLOQUEADO" ||
          validation.conflict.protected)
      ) {
        skippedProtectedAssignments++;
        continue;
      }
      if (validation)
        return json(response, 409, {
          error: `No se puede restaurar el ${candidate.date}: ${validation.error}`,
        });
      if (
        findSameDayAssignment(candidates, candidate) ||
        findAdjacentOvernightConflict(candidates, candidate)
      )
        return json(response, 409, {
          error: `La versión contiene turnos incompatibles para ${employee.name} el ${candidate.date}.`,
        });
      candidates.push(candidate);
    }
    const now = getCurrentTimestamp();
    for (const draft of replaceableDrafts) {
      const before = {
        employeeId: draft.employeeId,
        date: draft.date,
        templateId: draft.templateId,
        status: draft.status,
      };
      draft.status = "CANCELADO";
      draft.updatedAt = now;
      draft.updatedBy = user.id;
      recordAssignmentHistory(
        draft,
        before,
        { ...before, status: "CANCELADO" },
        `Reemplazado al restaurar ${snapshot.name}`,
        user,
      );
    }
    const restoredAssignments = candidates.map((candidate) => ({
      ...candidate,
      id: createId(),
      status: "BORRADOR",
      source: "RESTAURADA",
      protected: false,
      planningRunId: null,
      createdAt: now,
      createdBy: user.id,
      restoredFromSnapshotId: snapshot.id,
    }));
    db.assignments.push(...restoredAssignments);
    createNotification({
      type: "PLANNING_RESTORED",
      message: `Se restauró "${snapshot.name}" como borradores.`,
      audience: "ADMIN",
      relatedId: snapshot.id,
    });
    await persistDb(db);
    return json(response, 200, {
      restored: restoredAssignments.length,
      skippedProtected: skippedProtectedAssignments,
    });
  }
  if (pathname === "/api/backup" && method === "GET") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const backup = {
      format: "gestor-turnos-backup",
      version: 1,
      exportedAt: getCurrentTimestamp(),
      database: db,
    };
    const buffer = Buffer.from(JSON.stringify(backup, null, 2));
    return sendDownload(
      response,
      `respaldo_gestor_turnos_${new Date().toISOString().slice(0, 10)}.json`,
      buffer,
      "application/json; charset=utf-8",
    );
  }
  if (pathname === "/api/backup/restore" && method === "POST") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const backup = await readRequestBody(request);
    const restoredDatabase = backup.database;
    if (
      backup.format !== "gestor-turnos-backup" ||
      backup.version !== 1 ||
      !restoredDatabase ||
      !["users", "employees", "templates", "assignments", "availabilityEvents"].every(
        (collectionName) => Array.isArray(restoredDatabase[collectionName]),
      ) ||
      !restoredDatabase.settings ||
      !restoredDatabase.users.some(
        (savedUser) =>
          savedUser.id === user.id &&
          savedUser.role === "ADMIN" &&
          savedUser.active !== false,
      )
    )
      return json(response, 400, {
        error: "El archivo no es un respaldo válido o no conserva la cuenta administradora actual.",
      });
    restoredDatabase.swapRequests ??= [];
    restoredDatabase.notifications ??= [];
    restoredDatabase.planningSnapshots ??= [];
    restoredDatabase.absenceReplacementSuggestions ??= [];
    restoredDatabase.planningRuns ??= [];
    restoredDatabase.history ??= [];
    restoredDatabase.sessions = [];
    const existingDatabase = db;
    const previousDatabase = structuredClone(existingDatabase);
    const restoredCurrentUser = restoredDatabase.users.find(
      (savedUser) => savedUser.id === user.id,
    );
    restoredCurrentUser.sessionVersion = Number(user.sessionVersion) || 0;
    for (const propertyName of Object.keys(existingDatabase))
      delete existingDatabase[propertyName];
    Object.assign(existingDatabase, restoredDatabase);
    try {
      await saveDb(existingDatabase);
    } catch (error) {
      for (const propertyName of Object.keys(existingDatabase))
        delete existingDatabase[propertyName];
      Object.assign(existingDatabase, previousDatabase);
      throw error;
    }
    return json(response, 200, {
      restored: true,
      message: "Respaldo restaurado. La sesión actual se mantiene.",
    });
  }
  if (pathname === "/api/users" && method === "GET") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    return json(response, 200, { users: db.users.map(safeUser) });
  }
  if (pathname === "/api/users" && method === "POST") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const userData = await readRequestBody(request);
    const username = String(userData.username || "").trim();
    const name = String(userData.name || "").trim();
    const password = String(userData.password || "");
    const email = String(userData.email || "").trim();
    const phone = String(userData.phone || "").trim();
    if (email && !isValidEmail(email))
      return json(response, 400, {
        error: "El correo no tiene un formato válido.",
      });
    if (phone.length > 50)
      return json(response, 400, {
        error: "El celular no puede superar 50 caracteres.",
      });
    if (!username || !password || !name || !["ADMIN", "VIEWER"].includes(userData.role))
      return json(response, 400, {
        error: "Nombre, usuario, contraseña y rol son obligatorios.",
      });
    if (password.length < 8)
      return json(response, 400, {
        error: "La contraseña debe tener al menos 8 caracteres.",
      });
    if (db.users.some((databaseUser) => databaseUser.username === username))
      return json(response, 409, { error: "El usuario ya existe." });
    if (
      userData.role === "VIEWER" &&
      !db.employees.some((employee) => employee.id === userData.employeeId)
    )
      return json(response, 400, { error: "Asocia el usuario a un empleado." });
    const newUser = {
      id: createId(),
      username,
      name,
      role: userData.role,
      employeeId: userData.role === "ADMIN" ? null : userData.employeeId || null,
      email,
      phone,
      password: hashPassword(password),
      active: userData.active !== false,
    };
    db.users.push(newUser);
    recordAuditEvent({
      action: "CREATE_USER",
      entityType: "user",
      entityId: newUser.id,
      before: null,
      after: newUser,
      reason: "Creación de usuario",
      user,
    });
    await persistDb(db);
    return json(response, 201, { user: safeUser(newUser) });
  }
  const userPathMatch = pathname.match(/^\/api\/users\/([^/]+)$/);
  if (userPathMatch && method === "PATCH") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const targetUser = db.users.find(
      (databaseUser) => databaseUser.id === userPathMatch[1],
    );
    if (!targetUser)
      return json(response, 404, { error: "Usuario no encontrado." });
    const userChanges = await readRequestBody(request);
    const userBefore = { ...targetUser };
    const updatedUser = { ...targetUser };
    if (userChanges.name !== undefined) {
      if (!String(userChanges.name).trim())
        return json(response, 400, { error: "El nombre es obligatorio." });
      updatedUser.name = String(userChanges.name).trim();
    }
    if (userChanges.username !== undefined) {
      const username = String(userChanges.username).trim();
      if (!username)
        return json(response, 400, { error: "El usuario es obligatorio." });
      if (
        db.users.some(
          (databaseUser) =>
            databaseUser.id !== targetUser.id &&
            databaseUser.username.toLowerCase() === username.toLowerCase(),
        )
      )
        return json(response, 409, { error: "El usuario ya existe." });
      updatedUser.username = username;
    }
    if (userChanges.email !== undefined) {
      const email = String(userChanges.email || "").trim();
      if (email && !isValidEmail(email))
        return json(response, 400, {
          error: "El correo no tiene un formato válido.",
        });
      updatedUser.email = email;
    }
    if (userChanges.phone !== undefined) {
      const phone = String(userChanges.phone || "").trim();
      if (phone.length > 50)
        return json(response, 400, {
          error: "El celular no puede superar 50 caracteres.",
        });
      updatedUser.phone = phone;
    }
    if (userChanges.role !== undefined) {
      if (!["ADMIN", "VIEWER"].includes(userChanges.role))
        return json(response, 400, { error: "El rol no es válido." });
      updatedUser.role = userChanges.role;
    }
    if (userChanges.employeeId !== undefined)
      updatedUser.employeeId = userChanges.employeeId || null;
    if (userChanges.active !== undefined)
      updatedUser.active = Boolean(userChanges.active);
    if (userChanges.password) {
      if (String(userChanges.password).length < 8)
        return json(response, 400, {
          error: "La nueva contraseña debe tener al menos 8 caracteres.",
        });
      updatedUser.password = hashPassword(String(userChanges.password));
      updatedUser.sessionVersion = (Number(targetUser.sessionVersion) || 0) + 1;
    }
    if (
      updatedUser.role === "VIEWER" &&
      !db.employees.some((employee) => employee.id === updatedUser.employeeId)
    )
      return json(response, 400, {
        error: "Asocia el usuario de consulta a un colaborador.",
      });
    if (updatedUser.id === user.id && !updatedUser.active)
      return json(response, 400, {
        error: "No puedes desactivar tu propia cuenta.",
      });
    const otherActiveAdmins = db.users.filter(
      (databaseUser) =>
        databaseUser.id !== targetUser.id &&
        databaseUser.role === "ADMIN" &&
        databaseUser.active,
    );
    if (updatedUser.role !== "ADMIN" && otherActiveAdmins.length === 0)
      return json(response, 400, {
        error: "Debe existir al menos un administrador activo.",
      });
    Object.assign(targetUser, updatedUser);
    recordAuditEvent({
      action: "UPDATE_USER",
      entityType: "user",
      entityId: targetUser.id,
      before: userBefore,
      after: targetUser,
      reason: userChanges.reason || "Actualización de usuario",
      user,
    });
    await persistDb(db);
    return json(response, 200, { user: safeUser(targetUser) });
  }
  if (userPathMatch && method === "DELETE") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const targetUser = db.users.find(
      (databaseUser) => databaseUser.id === userPathMatch[1],
    );
    if (!targetUser)
      return json(response, 404, { error: "Usuario no encontrado." });
    if (targetUser.id === user.id)
      return json(response, 400, {
        error: "No puedes eliminar tu propia cuenta.",
      });
    const otherActiveAdmins = db.users.filter(
      (databaseUser) =>
        databaseUser.id !== targetUser.id &&
        databaseUser.role === "ADMIN" &&
        databaseUser.active,
    );
    if (targetUser.role === "ADMIN" && targetUser.active && otherActiveAdmins.length === 0)
      return json(response, 400, {
        error: "Debe existir al menos un administrador activo.",
      });
    db.users = db.users.filter(
      (databaseUser) => databaseUser.id !== targetUser.id,
    );
    recordAuditEvent({
      action: "DELETE_USER",
      entityType: "user",
      entityId: targetUser.id,
      before: targetUser,
      after: null,
      reason: "Eliminación de usuario",
      user,
    });
    await persistDb(db);
    return json(response, 200, { deleted: true });
  }
  if (pathname === "/api/reports/summary" && method === "GET") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const range = getDateRange(requestUrl, { required: true });
    if (range.error) return json(response, 400, { error: range.error });
    const report = buildPlanningReport({
      employees: db.employees,
      assignments: db.assignments,
      availabilityEvents: db.availabilityEvents,
      templates: db.templates,
      settings: db.settings,
      from: range.from,
      to: range.to,
    });
    return json(response, 200, { report });
  }
  if (pathname === "/api/export/monthly-matrix.xlsx" && method === "GET") {
    const range = getDateRange(requestUrl, { required: true });
    if (range.error) return json(response, 400, { error: range.error });
    const visibleAssignments = filterVisibleAssignments(db.assignments, user).filter(
      (assignment) =>
        assignment.status !== "CANCELADO" &&
        assignment.date >= range.from &&
        assignment.date <= range.to,
    );
    const visibleAbsences = isAdmin(user)
      ? db.availabilityEvents
      : (db.availabilityEvents || []).filter(
          (event) =>
            event.employeeId === user.employeeId ||
            event.requestedBy === user.id,
        );
    const buffer = buildMonthlyMatrixWorkbook({
      employees: db.employees,
      assignments: visibleAssignments,
      availabilityEvents: visibleAbsences,
      templates: db.templates,
      from: range.from,
      to: range.to,
    });
    return sendDownload(
      response,
      `matriz_mensual_${range.from}_${range.to}.xlsx`,
      buffer,
      XLSX_CONTENT_TYPE,
    );
  }
  if (pathname === "/api/export/assignments.xlsx" && method === "GET") {
    const range = getDateRange(requestUrl);
    if (range.error) return json(response, 400, { error: range.error });
    let exportedAssignments = filterVisibleAssignments(db.assignments, user);
    exportedAssignments = exportedAssignments.filter(
      (assignment) =>
        assignment.date >= range.from && assignment.date <= range.to,
    );
    if (requestUrl.searchParams.get("includeCancelled") !== "1")
      exportedAssignments = exportedAssignments.filter(
        (assignment) => assignment.status !== "CANCELADO",
      );
    const visibleAbsences = isAdmin(user)
      ? db.availabilityEvents
      : db.availabilityEvents.filter(
          (event) =>
            event.employeeId === user.employeeId ||
            event.requestedBy === user.id,
        );
    const buffer = buildAssignmentsWorkbook({
      assignments: exportedAssignments,
      employees: db.employees,
      availabilityEvents: visibleAbsences,
      templates: db.templates,
      from: range.from,
      to: range.to,
    });
    return sendDownload(
      response,
      `planeacion_${range.from}_${range.to}.xlsx`,
      buffer,
      XLSX_CONTENT_TYPE,
    );
  }
  if (pathname === "/api/export/calendar.ics" && method === "GET") {
    const range = getDateRange(requestUrl, { required: true });
    if (range.error) return json(response, 400, { error: range.error });
    if (countInclusiveDays(range.from, range.to) > 366)
      return json(response, 400, { error: "El calendario admite rangos de hasta 366 días." });
    const employeeId = isAdmin(user)
      ? requestUrl.searchParams.get("employeeId")
      : user.employeeId;
    if (!employeeId)
      return json(response, 400, { error: "Selecciona un colaborador para exportar su calendario." });
    const employee = db.employees.find((savedEmployee) => savedEmployee.id === employeeId);
    if (!employee) return json(response, 404, { error: "Colaborador no encontrado." });
    const calendarAssignments = db.assignments.filter(
      (assignment) =>
        assignment.employeeId === employee.id &&
        assignment.date >= range.from &&
        assignment.date <= range.to &&
        isAssignmentVisibleToViewer(assignment),
    );
    return sendDownload(
      response,
      `turnos_${employee.id}_${range.from}_${range.to}.ics`,
      buildEmployeeCalendar(calendarAssignments),
      "text/calendar; charset=utf-8",
    );
  }
  if (pathname === "/api/export/absences.xlsx" && method === "GET") {
    const range = getDateRange(requestUrl);
    if (range.error) return json(response, 400, { error: range.error });
    let exportedAbsences = db.availabilityEvents.filter(
      (event) => event.endDate >= range.from && event.startDate <= range.to,
    );
    if (!isAdmin(user))
      exportedAbsences = exportedAbsences.filter(
        (event) =>
          event.employeeId === user.employeeId ||
          event.requestedBy === user.id,
      );
    const buffer = buildAbsencesWorkbook({
      availabilityEvents: exportedAbsences,
      employees: db.employees,
    });
    return sendDownload(
      response,
      `ausencias_${range.from}_${range.to}.xlsx`,
      buffer,
      XLSX_CONTENT_TYPE,
    );
  }
  if (pathname === "/api/export/employees.xlsx" && method === "GET") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const buffer = buildEmployeesWorkbook({ employees: db.employees });
    return sendDownload(
      response,
      "colaboradores.xlsx",
      buffer,
      XLSX_CONTENT_TYPE,
    );
  }
  if (pathname === "/api/weekly-schedules/send" && method === "POST") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    if (!mailTransporter)
      return json(response, 503, { error: "El correo SMTP no está configurado." });
    const sendRequest = await readRequestBody(request);
    const from = String(sendRequest.from || "").trim();
    const to = String(sendRequest.to || "").trim();
    let employeeIds;
    if (sendRequest.employeeIds !== undefined) {
      if (
        !Array.isArray(sendRequest.employeeIds) ||
        sendRequest.employeeIds.length === 0 ||
        sendRequest.employeeIds.some(
          (employeeId) =>
            typeof employeeId !== "string" || !employeeId.trim(),
        )
      )
        return json(response, 400, {
          error: "Selecciona al menos un colaborador válido para el envío.",
        });
      employeeIds = [...new Set(sendRequest.employeeIds.map((id) => id.trim()))];
      const eligibleEmployeeIds = new Set(
        (db.employees || [])
          .filter(
            (employee) =>
              employee.active !== false && isValidEmail(employee.email),
          )
          .map((employee) => employee.id),
      );
      if (employeeIds.some((employeeId) => !eligibleEmployeeIds.has(employeeId)))
        return json(response, 400, {
          error:
            "La selección incluye colaboradores inactivos o sin correo válido. Actualiza la lista e inténtalo de nuevo.",
        });
    }
    if (!isValidISODate(from) || !isValidISODate(to))
      return json(response, 400, { error: "Selecciona una semana válida." });
    const weekStart = getWeekStart(from);
    const weekEnd = addDaysISO(weekStart, 6);
    if (getWeekStart(to) !== weekStart)
      return json(response, 400, {
        error: "Las fechas deben pertenecer a la misma semana.",
      });
    const result = await deliverWeeklySchedules({
      db,
      saveDb,
      claimDelivery: claimWeeklyScheduleDelivery,
      finishDelivery: finishWeeklyScheduleDelivery,
      releaseDelivery: releaseWeeklyScheduleDelivery,
      sendMail: (message) => mailTransporter.sendMail({ from: mailFrom, ...message }),
      rangeOverride: { from: weekStart, to: weekEnd },
      batchId: createId(),
      employeeIds,
    });
    if (!result.recipients)
      return json(response, 400, {
        error: "No hay colaboradores activos con correo válido.",
      });
    return json(response, 200, result);
  }
  if (pathname === "/api/export/weekly-directory.xlsx" && method === "GET") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const anchor =
      requestUrl.searchParams.get("from") ||
      requestUrl.searchParams.get("to") ||
      undefined;
    const { buffer, weekStart, weekEnd } = await buildPublishedWeeklyDirectoryWorkbook({
      employees: db.employees,
      assignments: db.assignments,
      availabilityEvents: db.availabilityEvents,
      templates: db.templates,
      settings: db.settings,
      from: anchor,
      to: anchor,
    });
    return sendDownload(
      response,
      buildWeeklyDirectoryFilename({
        weekStart,
        weekEnd,
        company: db.settings.directoryCompany,
      }),
      buffer,
      XLSX_CONTENT_TYPE,
    );
  }
  if (pathname === "/api/export/report.xlsx" && method === "GET") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const range = getDateRange(requestUrl, { required: true });
    if (range.error) return json(response, 400, { error: range.error });
    const report = buildPlanningReport({
      employees: db.employees,
      assignments: db.assignments,
      availabilityEvents: db.availabilityEvents,
      templates: db.templates,
      settings: db.settings,
      from: range.from,
      to: range.to,
    });
    const periodAssignments = db.assignments.filter(
      (assignment) =>
        assignment.status !== "CANCELADO" &&
        assignment.date >= range.from &&
        assignment.date <= range.to,
    );
    const buffer = buildReportWorkbook({
      report,
      employees: db.employees,
      assignments: periodAssignments,
      availabilityEvents: db.availabilityEvents,
      templates: db.templates,
      from: range.from,
      to: range.to,
    });
    return sendDownload(
      response,
      `reporte_${range.from}_${range.to}.xlsx`,
      buffer,
      XLSX_CONTENT_TYPE,
    );
  }
  if (pathname === "/api/reports/geovictoria" && method === "GET") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const range = getDateRange(requestUrl, { required: true });
    if (range.error) return json(response, 400, { error: range.error });
    const readiness = buildGeoVictoriaReadiness({
      assignments: db.assignments,
      employees: db.employees,
      templates: db.templates,
      settings: db.settings,
      availabilityEvents: db.availabilityEvents,
      from: range.from,
      to: range.to,
    });
    return json(response, 200, { readiness });
  }
  if (
    pathname === "/api/export/geovictoria/daily.xlsx" &&
    method === "GET"
  ) {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const range = getDateRange(requestUrl, { required: true });
    if (range.error) return json(response, 400, { error: range.error });
    const buffer = buildGeoVictoriaDailyWorkbook({
      assignments: db.assignments,
      employees: db.employees,
      templates: db.templates,
      settings: db.settings,
      from: range.from,
      to: range.to,
    });
    return sendDownload(
      response,
      `geovictoria_asignacion_${range.from}_${range.to}.xlsx`,
      buffer,
      XLSX_CONTENT_TYPE,
    );
  }
  if (
    pathname === "/api/export/geovictoria/weekly.xlsx" &&
    method === "GET"
  ) {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const range = getDateRange(requestUrl, { required: true });
    if (range.error) return json(response, 400, { error: range.error });
    const buffer = buildGeoVictoriaWeeklyWorkbook({
      assignments: db.assignments,
      employees: db.employees,
      templates: db.templates,
      settings: db.settings,
      from: range.from,
      to: range.to,
    });
    return sendDownload(
      response,
      `geovictoria_semanal_${range.from}_${range.to}.xlsx`,
      buffer,
      XLSX_CONTENT_TYPE,
    );
  }
  if (
    pathname === "/api/export/geovictoria/monthly.xlsx" &&
    method === "GET"
  ) {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const range = getDateRange(requestUrl, { required: true });
    if (range.error) return json(response, 400, { error: range.error });
    const buffer = buildGeoVictoriaMonthlyWorkbook({
      assignments: db.assignments,
      employees: db.employees,
      templates: db.templates,
      settings: db.settings,
      from: range.from,
      to: range.to,
    });
    return sendDownload(
      response,
      `geovictoria_mensual_${range.from}_${range.to}.xlsx`,
      buffer,
      XLSX_CONTENT_TYPE,
    );
  }
  const employeeExportMatch = pathname.match(
    /^\/api\/export\/employee\/([^/]+)\.xlsx$/,
  );
  if (employeeExportMatch && method === "GET") {
    const employee = db.employees.find(
      (databaseEmployee) => databaseEmployee.id === employeeExportMatch[1],
    );
    if (!employee)
      return json(response, 404, { error: "Colaborador no encontrado." });
    if (
      !isAdmin(user) &&
      user.employeeId !== employee.id
    )
      return json(response, 403, { error: "Sin permisos." });
    const range = getDateRange(requestUrl);
    if (range.error) return json(response, 400, { error: range.error });
    const employeeAssignments = db.assignments.filter(
      (assignment) =>
        assignment.employeeId === employee.id &&
        assignment.date >= range.from &&
        assignment.date <= range.to &&
        (isAdmin(user) || isAssignmentVisibleToViewer(assignment)),
    );
    const employeeAbsences = db.availabilityEvents.filter(
      (event) =>
        event.employeeId === employee.id &&
        event.endDate >= range.from &&
        event.startDate <= range.to,
    );
    const buffer = buildEmployeeWorkbook({
      employee,
      assignments: employeeAssignments,
      availabilityEvents: employeeAbsences,
    });
    const safeName = employee.name.replace(/[^a-zA-Z0-9_-]+/g, "_");
    return sendDownload(
      response,
      `colaborador_${safeName}.xlsx`,
      buffer,
      XLSX_CONTENT_TYPE,
    );
  }
  if (pathname === "/api/reports/leave-balances" && method === "GET") {
    const requestedYear = requestUrl.searchParams.get("year");
    const year = requestedYear
      ? Number(requestedYear)
      : new Date().getFullYear();
    if (!Number.isInteger(year) || year < 2000 || year > 2100)
      return json(response, 400, { error: "El año debe estar entre 2000 y 2100." });
    const targetEmployees = isAdmin(user)
      ? db.employees
      : db.employees.filter((employee) => employee.id === user.employeeId);
    const balances = targetEmployees.map((employee) =>
      calculateVacationBalance(employee, year),
    );
    return json(response, 200, { year, balances });
  }
  if (pathname === "/api/reports/overtime" && method === "GET") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const range = getDateRange(requestUrl, { required: true });
    if (range.error) return json(response, 400, { error: range.error });
    try {
      const report = calculateOvertime({
        employees: db.employees,
        assignments: db.assignments,
        settings: db.settings,
        from: range.from,
        to: range.to,
      });
      return json(response, 200, { report });
    } catch (error) {
      return json(response, 400, { error: error.message || "No se pudo calcular horas extras." });
    }
  }
  if (pathname === "/api/export/overtime.xlsx" && method === "GET") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const range = getDateRange(requestUrl, { required: true });
    if (range.error) return json(response, 400, { error: range.error });
    const report = calculateOvertime({
      employees: db.employees,
      assignments: db.assignments,
      settings: db.settings,
      from: range.from,
      to: range.to,
    });
    const buffer = buildWorkbook({ sheets: [buildOvertimeSheet(report)] });
    return sendDownload(response, `horas_extras_${range.from}_${range.to}.xlsx`, buffer, XLSX_CONTENT_TYPE);
  }
  if (pathname === "/api/notifications" && method === "GET") {
    const items = (db.notifications || []).filter((n) =>
      isAdmin(user) ? true : n.userId === user.id || n.employeeId === user.employeeId || n.audience === "ALL"
    ).sort((a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||"")));
    return json(response, 200, { notifications: items.slice(0, 100) });
  }
  if (pathname === "/api/notifications/read" && method === "POST") {
    const body = await readRequestBody(request);
    const ids = new Set(body.ids || []);
    let updated = 0;
    for (const n of db.notifications || []) {
      const visible = isAdmin(user) ? true : n.userId === user.id || n.employeeId === user.employeeId || n.audience === "ALL";
      if (!visible) continue;
      if ((ids.size === 0 || ids.has(n.id)) && !n.readAt) { n.readAt = getCurrentTimestamp(); updated++; }
    }
    if (updated) await persistDb(db);
    return json(response, 200, { updated });
  }
  const notificationRetryMatch = pathname.match(
    /^\/api\/notifications\/([^/]+)\/retry$/,
  );
  if (notificationRetryMatch && method === "POST") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const notification = (db.notifications || []).find(
      (item) => item.id === notificationRetryMatch[1],
    );
    if (!notification)
      return json(response, 404, { error: "Notificación no encontrada." });
    const before = { ...(notification.delivery || {}) };
    notification.delivery = {
      status: "PENDIENTE",
      attempts: 0,
      channels: [],
      error: "",
      sentAt: null,
    };
    recordAuditEvent({
      action: "RETRY_NOTIFICATION",
      entityType: "notification",
      entityId: notification.id,
      before,
      after: notification.delivery,
      reason: "Reintento manual de entrega",
      user,
    });
    await persistDb(db);
    return json(response, 200, { notification });
  }
  if (pathname === "/api/swap-requests/options" && method === "GET") {
    const assignmentId = requestUrl.searchParams.get("assignmentId");
    const ownAssignment = db.assignments.find(
      (assignment) => assignment.id === assignmentId,
    );
    if (!ownAssignment)
      return json(response, 404, { error: "Turno no encontrado." });
    if (!isAdmin(user) && ownAssignment.employeeId !== user.employeeId)
      return json(response, 403, { error: "Solo puedes consultar opciones para tus turnos." });
    if (ownAssignment.status !== "PUBLICADO")
      return json(response, 409, { error: "Solo se pueden intercambiar turnos publicados." });
    const candidates = db.assignments
      .filter(
        (assignment) =>
          assignment.date === ownAssignment.date &&
          assignment.id !== ownAssignment.id &&
          assignment.employeeId !== ownAssignment.employeeId &&
          assignment.status === "PUBLICADO",
      )
      .map((assignment) => ({
        id: assignment.id,
        date: assignment.date,
        employeeId: assignment.employeeId,
        employeeName: assignment.employeeName,
        templateName: assignment.templateName,
        group: assignment.group,
        intervals: assignment.intervals,
      }));
    return json(response, 200, { assignments: candidates });
  }
  if (pathname === "/api/swap-requests" && method === "GET") {
    let items = db.swapRequests || [];
    if (!isAdmin(user)) {
      items = items.filter((r) => r.requestedBy === user.id || r.requesterEmployeeId === user.employeeId || r.targetEmployeeId === user.employeeId);
    }
    const swapRequests = items.map((swapRequest) => ({
      ...swapRequest,
      firstAssignment: db.assignments.find(
        (assignment) => assignment.id === swapRequest.firstAssignmentId,
      ) || null,
      secondAssignment: db.assignments.find(
        (assignment) => assignment.id === swapRequest.secondAssignmentId,
      ) || null,
    }));
    return json(response, 200, { swapRequests });
  }
  if (pathname === "/api/swap-requests" && method === "POST") {
    const body = await readRequestBody(request);
    const requesterEmployeeId = isAdmin(user) ? (body.requesterEmployeeId || user.employeeId) : user.employeeId;
    if (!requesterEmployeeId) return json(response, 403, { error: "Tu usuario no está asociado a un colaborador." });
    const firstAssignment = db.assignments.find((a) => a.id === body.firstAssignmentId);
    const secondAssignment = db.assignments.find((a) => a.id === body.secondAssignmentId);
    if (!firstAssignment || !secondAssignment) return json(response, 404, { error: "Selecciona dos turnos existentes." });
    if (firstAssignment.id === secondAssignment.id || firstAssignment.employeeId === secondAssignment.employeeId)
      return json(response, 400, { error: "Selecciona dos turnos diferentes de colaboradores distintos." });
    if (firstAssignment.date !== secondAssignment.date)
      return json(response, 400, { error: "Los turnos deben ser de la misma fecha." });
    if ([firstAssignment.status, secondAssignment.status].some((status) => status !== "PUBLICADO"))
      return json(response, 409, { error: "Solo se pueden solicitar intercambios entre turnos publicados y desbloqueados." });
    if (!isAdmin(user) && ![firstAssignment.employeeId, secondAssignment.employeeId].includes(requesterEmployeeId))
      return json(response, 403, { error: "Solo puedes proponer un cambio que incluya uno de tus turnos." });
    if (isAdmin(user) && ![firstAssignment.employeeId, secondAssignment.employeeId].includes(requesterEmployeeId))
      return json(response, 400, { error: "El colaborador solicitante debe tener uno de los turnos seleccionados." });
    const duplicateRequest = db.swapRequests.some(
      (savedRequest) =>
        savedRequest.status === "PENDIENTE" &&
        new Set([savedRequest.firstAssignmentId, savedRequest.secondAssignmentId]).has(firstAssignment.id) &&
        new Set([savedRequest.firstAssignmentId, savedRequest.secondAssignmentId]).has(secondAssignment.id),
    );
    if (duplicateRequest)
      return json(response, 409, { error: "Ya existe una solicitud pendiente para estos turnos." });
    const reqItem = {
      id: createId(),
      status: "PENDIENTE",
      firstAssignmentId: firstAssignment.id,
      secondAssignmentId: secondAssignment.id,
      requesterEmployeeId,
      targetEmployeeId: firstAssignment.employeeId === requesterEmployeeId ? secondAssignment.employeeId : firstAssignment.employeeId,
      requestedBy: user.id,
      requesterName: user.name,
      reason: String(body.reason || "").trim().slice(0, 500),
      createdAt: getCurrentTimestamp(),
      reviewedBy: null,
      reviewedAt: null,
    };
    db.swapRequests.push(reqItem);
    createNotification({
      type: "SWAP_REQUEST",
      message: `Nueva solicitud de intercambio de turno (${firstAssignment.date}).`,
      audience: "ADMIN",
      relatedId: reqItem.id,
    });
    const targetUser = db.users.find(
      (databaseUser) =>
        databaseUser.role !== "ADMIN" &&
        databaseUser.employeeId === reqItem.targetEmployeeId &&
        databaseUser.active,
    );
    if (targetUser)
      createNotification({
        type: "SWAP_REQUEST",
        message: `${user.name} te propone intercambiar un turno del ${firstAssignment.date}.`,
        userId: targetUser.id,
        employeeId: reqItem.targetEmployeeId,
        relatedId: reqItem.id,
      });
    await persistDb(db);
    return json(response, 201, { swapRequest: reqItem });
  }
  const swapRequestPathMatch = pathname.match(/^\/api\/swap-requests\/([^/]+)$/);
  if (swapRequestPathMatch && method === "PATCH") {
    if (!isAdmin(user))
      return json(response, 403, { error: "Solo un administrador puede revisar intercambios." });
    const swapRequest = db.swapRequests.find(
      (savedRequest) => savedRequest.id === swapRequestPathMatch[1],
    );
    if (!swapRequest)
      return json(response, 404, { error: "Solicitud de intercambio no encontrada." });
    if (swapRequest.status !== "PENDIENTE")
      return json(response, 409, { error: "La solicitud ya fue revisada." });
    const review = await readRequestBody(request);
    if (!["APROBADA", "RECHAZADA"].includes(review.status))
      return json(response, 400, { error: "Selecciona aprobar o rechazar la solicitud." });
    if (review.status === "APROBADA") {
      const swapResult = performAssignmentSwap(user, {
        firstAssignmentId: swapRequest.firstAssignmentId,
        secondAssignmentId: swapRequest.secondAssignmentId,
        reason: swapRequest.reason || "Intercambio aprobado por administración",
        confirmProtected: false,
      });
      if (swapResult.status !== 200)
        return json(response, swapResult.status, { error: swapResult.error });
    }
    swapRequest.status = review.status;
    swapRequest.reviewedBy = user.id;
    swapRequest.reviewerName = user.name;
    swapRequest.reviewedAt = getCurrentTimestamp();
    const requesterUser = db.users.find(
      (databaseUser) => databaseUser.id === swapRequest.requestedBy,
    );
    createNotification({
      type: `SWAP_${review.status}`,
      message: review.status === "APROBADA"
        ? "Tu intercambio de turnos fue aprobado."
        : "Tu solicitud de intercambio fue rechazada.",
      userId: requesterUser?.id || null,
      employeeId: swapRequest.requesterEmployeeId,
      relatedId: swapRequest.id,
    });
    createNotification({
      type: `SWAP_${review.status}`,
      message: review.status === "APROBADA"
        ? "El intercambio de turnos fue aprobado."
        : "La solicitud de intercambio fue rechazada.",
      employeeId: swapRequest.targetEmployeeId,
      relatedId: swapRequest.id,
    });
    await persistDb(db);
    return json(response, 200, { swapRequest });
  }
  if (pathname === "/api/dashboard" && method === "GET") {
    const today = new Date().toISOString().slice(0, 10);
    const visibleAssignments = filterVisibleAssignments(db.assignments, user);
    const activeAssignments = visibleAssignments.filter(
      (a) => a.status !== "CANCELADO",
    );
    const todayAssignments = activeAssignments.filter(
      (a) => a.date === today,
    );
    const draftCount = isAdmin(user)
      ? db.assignments.filter((a) => a.status === "BORRADOR").length
      : 0;
    const pendingAbsences = isAdmin(user)
      ? db.availabilityEvents.filter((e) => e.status === "PENDIENTE").length
      : db.availabilityEvents.filter(
          (e) =>
            e.status === "PENDIENTE" &&
            (e.employeeId === user.employeeId ||
              e.requestedBy === user.id),
        ).length;
    return json(response, 200, {
      today,
      todayCount: todayAssignments.length,
      draftCount,
      pendingAbsences,
      activeEmployees: db.employees.filter((e) => e.active).length,
      totalAssignments: activeAssignments.length,
    });
  }
  if (pathname === "/api/assignments/cancelled" && method === "DELETE") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const cutoffDate = addDaysISO(new Date().toISOString().slice(0, 10), -90);
    const before = db.assignments.length;
    db.assignments = db.assignments.filter(
      (a) => a.status !== "CANCELADO" || a.date > cutoffDate,
    );
    const removed = before - db.assignments.length;
    if (removed > 0) await persistDb(db);
    return json(response, 200, { removed });
  }
  if (pathname === "/api/assignments/bulk-status" && method === "PATCH") {
    if (!isAdmin(user)) return json(response, 403, { error: "Sin permisos." });
    const bulkRequest = await readRequestBody(request);
    const { status, from, to } = bulkRequest;
    if (!["PUBLICADO", "BORRADOR"].includes(status))
      return json(response, 400, { error: "El estado debe ser PUBLICADO o BORRADOR." });
    if (from && !isValidISODate(from))
      return json(response, 400, { error: "Fecha inicial inválida." });
    if (to && !isValidISODate(to))
      return json(response, 400, { error: "Fecha final inválida." });
    if (status === "PUBLICADO") {
      const forceError = forcedPublicationError(bulkRequest);
      if (forceError) return json(response, 400, { error: forceError });
      const targetIds = db.assignments
        .filter(
          (assignment) =>
            !["CANCELADO", "BLOQUEADO", "PUBLICADO"].includes(
              assignment.status,
            ) &&
            (!from || assignment.date >= from) &&
            (!to || assignment.date <= to),
        )
        .map((assignment) => assignment.id);
      if (!targetIds.length) return json(response, 200, { updated: 0 });
      const validation = validatePublication(db, {
        from,
        to,
        assignmentIds: targetIds,
      });
      if (validation?.criticalIssues.length && !bulkRequest.force)
        return json(response, 409, publicationBlockedPayload(validation));
    }
    const now = getCurrentTimestamp();
    let count = 0;
    const bulkReason = bulkRequest.force
      ? `Cambio masivo a PUBLICADO (publicación forzada: ${bulkRequest.reason.trim()})`
      : `Cambio masivo a ${status}`;
    for (const assignment of db.assignments) {
      if (assignment.status === "CANCELADO" || assignment.status === "BLOQUEADO") continue;
      if (from && assignment.date < from) continue;
      if (to && assignment.date > to) continue;
      if (assignment.status === status) continue;
      const before = { employeeId: assignment.employeeId, date: assignment.date, templateId: assignment.templateId, status: assignment.status };
      assignment.status = status;
      assignment.updatedAt = now;
      assignment.updatedBy = user.id;
      if (status === "PUBLICADO") assignment.publishedAt ||= now;
      if (status === "BORRADOR") delete assignment.publishedAt;
      recordAssignmentHistory(assignment, before, { ...before, status }, bulkReason, user);
      count++;
    }
    if (count > 0) await persistDb(db);
    return json(response, 200, { updated: count });
  }
  return json(response, 404, { error: "La acción solicitada no está disponible en esta versión." });
}
const mime = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};
export async function manejarSolicitudLegada(request, response) {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "same-origin");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (request.headers["x-forwarded-proto"] === "https")
    response.setHeader("Strict-Transport-Security", "max-age=31536000");
  try {
    const requestUrl = new URL(
      request.url,
      `http://${request.headers.host || "localhost"}`,
    );
    if (requestUrl.pathname.startsWith("/api/"))
      return await handleApi(request, response, requestUrl);
    const filePath = path.join(
      PUBLIC,
      requestUrl.pathname === "/"
        ? "index.html"
        : decodeURIComponent(requestUrl.pathname),
    );
    if (!filePath.startsWith(PUBLIC)) {
      response.writeHead(403);
      return response.end("Forbidden");
    }
    try {
      const fileContents = await fs.readFile(filePath);
      response.writeHead(200, {
        "Content-Type":
          mime[path.extname(filePath)] || "application/octet-stream",
        "Cache-Control": "no-store",
      });
      response.end(fileContents);
    } catch {
      response.writeHead(404, { "Content-Type": "text/plain" });
      response.end("Not found");
    }
  } catch (error) {
    console.error("[Gestor Turnos Error]", error.message || error);
    if (error.code === "SQL_STATE_CONFLICT") {
      try {
        db = await loadDb();
      } catch (reloadError) {
        console.error("[Gestor Turnos Error] No se pudo recargar el estado:", reloadError.message || reloadError);
      }
    }
    const status = error.code === "SQL_STATE_CONFLICT"
      ? 409
      : error.message === "JSON inválido."
      ? 400
      : error.message?.includes("límite de 20 MB")
        ? 413
        : 500;
    json(response, status, { error: error.message || "Error interno del servidor." });
  }
}

let trabajadorCorreoIniciado = false;
export function iniciarServiciosDeAplicacion(puerto = PORT) {
  const info = getDbInfo();
  console.log(`\nGestor de Turnos disponible en http://localhost:${puerto}`);
  console.log(`   Base de datos: SQL Server (${info.dbName} en ${info.server})`);
  console.log(`   Modo: ${process.env.NODE_ENV || "desarrollo"}\n`);
  if (mailTransporter && !trabajadorCorreoIniciado) {
    startWeeklyScheduleEmailWorker({
      getDb: () => db,
      saveDb,
      claimDelivery: claimWeeklyScheduleDelivery,
      finishDelivery: finishWeeklyScheduleDelivery,
      releaseDelivery: releaseWeeklyScheduleDelivery,
      sendMail: (message) => mailTransporter.sendMail({
        from: mailFrom,
        ...message,
      }),
    });
    trabajadorCorreoIniciado = true;
  }
  if (mailTransporter) {
    if (db.settings?.weeklyScheduleEmailEnabled === true) {
      const sendDayNames = [
        "domingos",
        "lunes",
        "martes",
        "miércoles",
        "jueves",
        "viernes",
        "sábados",
      ];
      const sendDay = Number(db.settings.weeklyScheduleSendDay ?? 6);
      console.log(
        `   Correo semanal: activo (${sendDayNames[sendDay] || "sábados"} ${db.settings.weeklyScheduleSendTime || "12:00"} ${db.settings.weeklyScheduleTimezone || "America/Bogota"})`,
      );
    } else {
      console.log(
        "   Correo semanal: SMTP listo, pero el envío automático está desactivado en Configuración",
      );
    }
  } else {
    console.log(
      db.settings?.weeklyScheduleEmailEnabled === true
        ? "   Correo semanal: activado, pero falta configurar SMTP_HOST, SMTP_USER y SMTP_PASSWORD"
        : "   Correo semanal: configura SMTP_HOST, SMTP_USER y SMTP_PASSWORD para activarlo",
    );
  }
  console.log(
    `   Recuperación de contraseña: ${mailTransporter ? "correo activo" : "correo no configurado"}` +
      `${hayProveedorSmsConfigurado(process.env) ? " · SMS activo" : " · SMS no configurado"}`,
  );
}

export async function cerrarPersistencia() {
  await closeDb();
}

const archivoEjecutado = process.argv[1]
  ? path.resolve(process.argv[1])
  : "";
const esEjecucionDirecta =
  archivoEjecutado === fileURLToPath(import.meta.url);

if (esEjecucionDirecta) {
  const servidorHttp = http.createServer(manejarSolicitudLegada);
  servidorHttp.listen(PORT, "0.0.0.0", () =>
    iniciarServiciosDeAplicacion(PORT),
  );

  process.on("uncaughtException", (error) => {
    console.error("[Gestor Turnos] Error no capturado:", error);
  });

  process.on("unhandledRejection", (reason) => {
    console.error("[Gestor Turnos] Promesa rechazada no manejada:", reason);
  });

  const cerrarServidor = async (senal) => {
    console.log(`\n[Gestor Turnos] Recibido ${senal}, cerrando servidor...`);
    const temporizadorCierre = setTimeout(() => {
      console.error("[Gestor Turnos] Cierre forzado por tiempo de espera.");
      process.exit(1);
    }, 10_000);

    try {
      await new Promise((resolver, rechazar) => {
        servidorHttp.close((error) =>
          error ? rechazar(error) : resolver(),
        );
      });
      await closeDb();
      clearTimeout(temporizadorCierre);
      console.log("[Gestor Turnos] Servidor y base de datos detenidos.");
      process.exit(0);
    } catch (error) {
      clearTimeout(temporizadorCierre);
      console.error("[Gestor Turnos] Error al cerrar el servidor:", error);
      process.exit(1);
    }
  };

  process.on("SIGTERM", () => cerrarServidor("SIGTERM"));
  process.on("SIGINT", () => cerrarServidor("SIGINT"));
}
