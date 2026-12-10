import test from "node:test";
import assert from "node:assert/strict";
import { buildEmployeeCalendar } from "../../src/legacy/calendario.js";

test("exporta intervalos publicados al calendario e incluye turnos nocturnos", () => {
  const calendar = buildEmployeeCalendar([
    {
      id: "published",
      date: "2026-11-16",
      status: "PUBLICADO",
      templateName: "Noche, soporte",
      group: "Noche; rotación",
      intervals: [
        { start: "21:00", end: "06:00+1", overnight: true },
        { start: "07:00", end: "08:00" },
      ],
    },
    {
      id: "draft",
      date: "2026-11-17",
      status: "BORRADOR",
      templateName: "No exportar",
      intervals: [{ start: "08:00", end: "09:00" }],
    },
  ], { generatedAt: new Date("2026-11-14T17:00:00.000Z") }).toString();

  assert.match(calendar, /DTSTART:20261116T210000/);
  assert.match(calendar, /DTEND:20261117T060000/);
  assert.match(calendar, /SUMMARY:Noche\\, soporte/);
  assert.match(calendar, /DESCRIPTION:Noche\\; rotación/);
  assert.equal(calendar.includes("No exportar"), false);
});

test("produce un calendario válido aunque no haya asignaciones", () => {
  const calendar = buildEmployeeCalendar([]).toString();
  assert.match(calendar, /^BEGIN:VCALENDAR/);
  assert.match(calendar, /END:VCALENDAR\r\n$/);
});