import test from "node:test";
import assert from "node:assert/strict";
import {
  addDaysISO,
  calculateWorkMinutes,
  countInclusiveDays,
  findAdjacentOvernightConflict,
  findApprovedAbsence,
  findSameDayAssignment,
  formatTimeRange,
  getDayOfWeek,
  getWeekStart,
  isValidISODate,
  migrateFutureMorningAssignments,
} from "../../src/legacy/horario.js";

test("valida fechas ISO reales y rechaza formatos o días inexistentes", () => {
  assert.equal(isValidISODate("2026-11-10"), true);
  assert.equal(isValidISODate("2024-02-29"), true);
  assert.equal(isValidISODate("2026-02-29"), false);
  assert.equal(isValidISODate("10-11-2026"), false);
  assert.equal(isValidISODate("2026-11-10T00:00:00"), false);
});

test("suma días sin desfases por zona horaria", () => {
  assert.equal(addDaysISO("2026-11-10", 1), "2026-11-11");
  assert.equal(addDaysISO("2026-12-31", 1), "2027-01-01");
  assert.equal(addDaysISO("2026-03-01", -1), "2026-02-28");
});

test("la semana inicia en lunes y el día de la semana es el esperado", () => {
  assert.equal(getWeekStart("2026-11-10"), "2026-11-09");
  assert.equal(getWeekStart("2026-11-15"), "2026-11-09");
  assert.equal(getWeekStart("2026-11-16"), "2026-11-16");
  assert.equal(getDayOfWeek("2026-11-10"), 2);
  assert.equal(getDayOfWeek("2026-11-15"), 0);
});

test("cuenta días inclusivos y calcula minutos de intervalos", () => {
  assert.equal(countInclusiveDays("2026-11-01", "2026-11-01"), 1);
  assert.equal(countInclusiveDays("2026-11-01", "2026-11-10"), 10);
  assert.equal(
    calculateWorkMinutes([
      { start: "08:00", end: "12:00" },
      { start: "13:00", end: "17:30" },
    ]),
    510,
  );
  assert.equal(
    calculateWorkMinutes([{ start: "22:00", end: "06:00", overnight: true }]),
    480,
  );
});

test("actualiza solo los turnos futuros de mañana y recalcula sus minutos", () => {
  const pastAssignment = {
    date: "2026-11-14",
    templateId: "manana-2",
    status: "PUBLICADO",
    intervals: [{ start: "07:00", end: "13:00" }],
    workMinutes: 360,
  };
  const futureAssignment = {
    date: "2027-01-04",
    templateId: "manana-2",
    status: "PUBLICADO",
    intervals: [
      { start: "07:00", end: "13:00" },
      { start: "14:00", end: "16:30" },
    ],
    workMinutes: 510,
  };
  const cancelledAssignment = {
    ...futureAssignment,
    status: "CANCELADO",
  };
  const otherMorningAssignment = {
    ...futureAssignment,
    templateId: "manana-1",
  };
  const futureSundayAssignment = {
    date: "2027-01-03",
    templateId: "domingo-especial",
    status: "PUBLICADO",
    intervals: [
      { start: "07:00", end: "13:00" },
      { start: "14:00", end: "22:00" },
    ],
    workMinutes: 840,
  };
  const futureSaturdayAssignment = {
    date: "2027-01-02",
    templateId: "manana-2",
    status: "PUBLICADO",
    intervals: [{ start: "07:00", end: "11:30" }],
    workMinutes: 270,
  };
  const { assignments, changed } = migrateFutureMorningAssignments(
    [
      pastAssignment,
      futureAssignment,
      cancelledAssignment,
      otherMorningAssignment,
      futureSundayAssignment,
      futureSaturdayAssignment,
    ],
    "2026-11-15",
  );

  assert.equal(changed, true);
  assert.strictEqual(assignments[0], pastAssignment);
  assert.deepEqual(
    assignments[1].intervals.map(({ start, end }) => [start, end]),
    [
      ["07:30", "13:00"],
      ["14:00", "16:30"],
    ],
  );
  assert.equal(assignments[1].workMinutes, 480);
  assert.strictEqual(assignments[2], cancelledAssignment);
  assert.strictEqual(assignments[3], otherMorningAssignment);
  assert.strictEqual(assignments[4], futureSundayAssignment);
  assert.equal(assignments[5].intervals[0].start, "07:30");
  assert.equal(assignments[5].workMinutes, 240);
  assert.equal(
    migrateFutureMorningAssignments(assignments, "2026-11-15").changed,
    false,
  );
});

test("formatea intervalos simples y nocturnos", () => {
  assert.equal(
    formatTimeRange([
      { start: "08:00", end: "12:00" },
      { start: "14:00", end: "18:00" },
    ]),
    "08:00–12:00 / 14:00–18:00",
  );
  assert.equal(
    formatTimeRange([{ start: "22:00", end: "06:00", overnight: true }]),
    "22:00–06:00 (+1 día)",
  );
});

test("detecta ausencias aprobadas que se cruzan con el turno", () => {
  const candidate = { employeeId: "e1", date: "2026-11-10", status: "BORRADOR" };
  const events = [
    {
      employeeId: "e1",
      status: "APROBADA",
      type: "Vacaciones",
      startDate: "2026-11-09",
      endDate: "2026-11-11",
    },
    {
      employeeId: "e1",
      status: "PENDIENTE",
      type: "Permiso",
      startDate: "2026-11-10",
      endDate: "2026-11-10",
    },
    {
      employeeId: "e2",
      status: "APROBADA",
      type: "Licencia",
      startDate: "2026-11-10",
      endDate: "2026-11-10",
    },
  ];
  assert.equal(findApprovedAbsence(events, candidate).type, "Vacaciones");
  assert.equal(findApprovedAbsence([], candidate), undefined);
});

test("detecta turnos duplicados el mismo día ignorando cancelados", () => {
  const candidate = { employeeId: "e1", date: "2026-11-10" };
  const assignments = [
    { id: "a1", employeeId: "e1", date: "2026-11-10", status: "BORRADOR" },
    { id: "a2", employeeId: "e2", date: "2026-11-10", status: "BORRADOR" },
    { id: "a3", employeeId: "e1", date: "2026-11-11", status: "BORRADOR" },
  ];
  assert.equal(findSameDayAssignment(assignments, candidate).id, "a1");
  assert.equal(
    findSameDayAssignment(assignments, candidate, ["a1"]),
    undefined,
  );
  assert.equal(
    findSameDayAssignment(
      [{ ...assignments[0], status: "CANCELADO" }],
      candidate,
    ),
    undefined,
  );
});

test("detecta choques con jornadas nocturnas adyacentes", () => {
  const overnight = {
    employeeId: "e1",
    date: "2026-11-10",
    intervals: [{ start: "22:00", end: "06:00", overnight: true }],
  };
  const nextDay = {
    id: "a1",
    employeeId: "e1",
    date: "2026-11-11",
    intervals: [{ start: "08:00", end: "16:00" }],
  };
  assert.equal(
    findAdjacentOvernightConflict([nextDay], overnight).id,
    "a1",
  );
  assert.equal(
    findAdjacentOvernightConflict([nextDay], {
      ...overnight,
      intervals: [{ start: "08:00", end: "16:00" }],
    }),
    undefined,
  );
});
