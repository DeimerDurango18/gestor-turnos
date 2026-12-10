import { isPublishedLike } from "./estadoAsignacion.js";

function escapeCalendarText(value) {
  return String(value || "")
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

function dateTime(date, time, overnight = false) {
  const cleanTime = String(time || "").replace(/\+1$/, "");
  const match = cleanTime.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!match) return null;
  const dateValue = new Date(`${date}T00:00:00Z`);
  if (overnight) dateValue.setUTCDate(dateValue.getUTCDate() + 1);
  const datePart = dateValue.toISOString().slice(0, 10).replace(/-/g, "");
  return `${datePart}T${match[1]}${match[2]}00`;
}

function formatUtcTimestamp(date) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

export function buildEmployeeCalendar(assignments, { generatedAt = new Date() } = {}) {
  const events = [];
  for (const assignment of assignments || []) {
    if (!isPublishedLike(assignment.status) && assignment.status !== "BLOQUEADO")
      continue;
    (assignment.intervals || []).forEach((interval, index) => {
      const start = dateTime(assignment.date, interval.start);
      const end = dateTime(
        assignment.date,
        interval.end,
        Boolean(interval.overnight || String(interval.end).endsWith("+1")),
      );
      if (!start || !end) return;
      events.push([
        "BEGIN:VEVENT",
        `UID:${escapeCalendarText(assignment.id)}-${index}@gestor-turnos`,
        `DTSTAMP:${formatUtcTimestamp(generatedAt)}`,
        `DTSTART:${start}`,
        `DTEND:${end}`,
        `SUMMARY:${escapeCalendarText(assignment.templateName || "Turno")}`,
        `DESCRIPTION:${escapeCalendarText(assignment.group || "Turno programado")}`,
        "STATUS:CONFIRMED",
        "END:VEVENT",
      ]);
      });
  }
  return Buffer.from([
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Gestor de Turnos//ES",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:Mis turnos",
    ...events.flat(),
    "END:VCALENDAR",
    "",
  ].join("\r\n"), "utf8");
}