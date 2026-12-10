import test from "node:test";
import assert from "node:assert/strict";
import { generatePlan } from "../../src/legacy/planificador.js";
import {
  migrateMorningEntryTimes,
  SHIFT_TEMPLATES,
} from "../../src/legacy/turnos.js";
import { coverageGroup } from "../../src/legacy/cobertura.js";

const employees = Array.from({ length: 10 }, (_, employeeIndex) => ({
  id: `e${employeeIndex + 1}`,
  name: `Empleado ${employeeIndex + 1}`,
  active: true,
}));

const relaxedLimits = {
  maxWeeklyHours: 0,
  minRestHours: 0,
  maxConsecutiveDays: 0,
  minWeeklyRestDays: 0,
};

const templateById = (templateId) =>
  SHIFT_TEMPLATES.find((template) => template.id === templateId);

const groupCount = (assignments, date) => {
  const counts = { NOCHE: 0, TARDE: 0, MANANA: 0 };
  for (const assignment of assignments) {
    if (assignment.date !== date) continue;
    const template = templateById(assignment.templateId);
    counts[coverageGroup(assignment.templateId, template)]++;
  }
  return counts;
};

const assignmentsOn = (assignments, date) =>
  assignments.filter((assignment) => assignment.date === date);

const nightEmployeesForWeek = (assignments, weekStart) => {
  const weekEnd = new Date(`${weekStart}T12:00:00`);
  weekEnd.setDate(weekEnd.getDate() + 4);
  const weekEndKey = weekEnd.toISOString().slice(0, 10);
  return [
    ...new Set(
      assignments
        .filter(
          (assignment) =>
            assignment.date >= weekStart &&
            assignment.date <= weekEndKey &&
            coverageGroup(
              assignment.templateId,
              templateById(assignment.templateId),
            ) === "NOCHE",
        )
        .map((assignment) => assignment.employeeId),
    ),
  ];
};

test("rechaza períodos superiores a 180 días", () => {
  assert.throws(
    () =>
      generatePlan({
        startDate: "2026-01-01",
        endDate: "2026-07-01",
        employees,
      }),
    /180 días/,
  );
});

test("respeta exclusiones de turno en planeaciones de varios meses", () => {
  const employeesWithExclusion = employees.map((employee) =>
    employee.id === "e1"
      ? { ...employee, excludedTemplateIds: ["manana-1"] }
      : employee,
  );
  const result = generatePlan({
    startDate: "2026-01-01",
    endDate: "2026-03-31",
    employees: employeesWithExclusion,
    ...relaxedLimits,
  });

  assert.ok(
    result.assignments.some((assignment) =>
      assignment.date.startsWith("2026-02"),
    ),
  );
  assert.ok(
    result.assignments.some((assignment) =>
      assignment.date.startsWith("2026-03"),
    ),
  );
  assert.equal(
    result.assignments.some(
      (assignment) =>
        assignment.employeeId === "e1" && assignment.templateId === "manana-1",
    ),
    false,
  );
});

test("la cobertura diaria por defecto es 1 noche, 2 tarde y el resto en mañana", () => {
  const result = generatePlan({
    startDate: "2026-11-09",
    endDate: "2026-11-09",
    employees,
    ...relaxedLimits,
  });
  const counts = groupCount(result.assignments, "2026-11-09");
  assert.equal(counts.NOCHE, 1);
  assert.equal(counts.TARDE, 2);
  // 10 colaboradores: 1 noche + 2 tarde y los 7 restantes en mañana.
  assert.equal(counts.MANANA, 7);
  assert.equal(result.criticalIssues.length, 0);
});

test("mantiene la cobertura mínima de lunes a viernes durante toda la semana", () => {
  const result = generatePlan({
    startDate: "2026-11-09",
    endDate: "2026-11-15",
    employees,
    ...relaxedLimits,
  });
  for (const date of [
    "2026-11-09",
    "2026-11-10",
    "2026-11-11",
    "2026-11-12",
    "2026-11-13",
  ]) {
    const counts = groupCount(result.assignments, date);
    assert.equal(counts.NOCHE, 1, `noche del ${date}`);
    assert.equal(counts.TARDE, 2, `tarde del ${date}`);
    assert.ok(counts.MANANA >= 5, `mañana del ${date}`);
  }
  assert.equal(result.criticalIssues.length, 0);
});

test("la noche rota cada semana y quien sale de noche pasa a la tarde", () => {
  const result = generatePlan({
    startDate: "2026-11-09",
    endDate: "2026-11-22",
    employees,
  });
  const firstWeekNight = nightEmployeesForWeek(
    result.assignments,
    "2026-11-09",
  );
  const secondWeekNight = nightEmployeesForWeek(
    result.assignments,
    "2026-11-16",
  );
  assert.equal(firstWeekNight.length, 1);
  assert.equal(secondWeekNight.length, 1);
  assert.notEqual(firstWeekNight[0], secondWeekNight[0]);

  const returning = firstWeekNight[0];
  const secondWeekAfternoons = result.assignments.filter(
    (assignment) =>
      assignment.employeeId === returning &&
      assignment.date >= "2026-11-16" &&
      assignment.date <= "2026-11-20" &&
      coverageGroup(
        assignment.templateId,
        templateById(assignment.templateId),
      ) === "TARDE",
  );
  assert.equal(secondWeekAfternoons.length, 5);
  assert.ok(
    result.assignments.some(
      (assignment) =>
        assignment.employeeId === returning &&
        assignment.date === "2026-11-21" &&
        assignment.templateId === "tarde",
    ),
    "quien vuelve de noche cubre el sábado 17:00-21:00",
  );
  assert.equal(result.criticalIssues.length, 0);
});

test("cada entrante de noche trabaja sin-sábado de lunes a viernes y no el sábado de día", () => {
  const startDate = "2026-11-09";
  const endDate = "2027-01-03";
  const result = generatePlan({ startDate, endDate, employees });
  const shiftDate = (iso, days) => {
    const date = new Date(`${iso}T12:00:00`);
    date.setDate(date.getDate() + days);
    return date.toISOString().slice(0, 10);
  };
  const nightStarts = result.assignments.filter(
    (assignment) =>
      coverageGroup(
        assignment.templateId,
        templateById(assignment.templateId),
      ) === "NOCHE" &&
      new Date(`${assignment.date}T12:00:00`).getDay() === 6,
  );
  assert.ok(nightStarts.length >= 6, "hay varios sábados que abren ciclo");

  for (const start of nightStarts) {
    const entrant = start.employeeId;
    const monday = shiftDate(start.date, -5);
    for (let index = 0; index < 5; index++) {
      const date = shiftDate(monday, index);
      if (date < startDate) continue;
      const assignment = result.assignments.find(
        (item) => item.employeeId === entrant && item.date === date,
      );
      assert.equal(
        assignment?.templateId,
        "sin-sabado",
        `${entrant} debe trabajar sin-sábado el ${date} antes de iniciar la noche del ${start.date}`,
      );
    }
    // El mismo sábado solo tiene la noche: no cubre puestos diurnos.
    const saturdayAssignments = assignmentsOn(
      result.assignments,
      start.date,
    ).filter((item) => item.employeeId === entrant);
    assert.equal(saturdayAssignments.length, 1);
    assert.equal(saturdayAssignments[0].templateId, start.templateId);
  }
  assert.equal(result.criticalIssues.length, 0);
});

test("la rotación nocturna respeta el límite de días consecutivos en todo el período", () => {
  const result = generatePlan({
    startDate: "2026-12-01",
    endDate: "2027-02-28",
    employees,
    maxConsecutiveDays: 6,
  });
  assert.equal(result.criticalIssues.length, 0);
  const weekStarts = [
    "2026-11-30",
    "2026-12-07",
    "2026-12-14",
    "2026-12-21",
    "2026-12-28",
    "2027-01-04",
    "2027-01-11",
    "2027-01-18",
    "2027-01-25",
    "2027-02-01",
    "2027-02-08",
    "2027-02-15",
    "2027-02-22",
  ];
  for (const weekStart of weekStarts) {
    assert.equal(
      nightEmployeesForWeek(result.assignments, weekStart).length,
      1,
      `una sola persona en noche la semana del ${weekStart}`,
    );
    const weekEnd = new Date(`${weekStart}T12:00:00`);
    weekEnd.setDate(weekEnd.getDate() + 4);
    const weekEndKey = weekEnd.toISOString().slice(0, 10);
    const nightAssignments = result.assignments.filter(
      (assignment) =>
        assignment.date >= weekStart &&
        assignment.date <= weekEndKey &&
        coverageGroup(
          assignment.templateId,
          templateById(assignment.templateId),
        ) === "NOCHE",
    );
    const expectedNights = [0, 1, 2, 3, 4].filter((offset) => {
      const date = new Date(`${weekStart}T12:00:00`);
      date.setDate(date.getDate() + offset);
      const key = date.toISOString().slice(0, 10);
      return key >= "2026-12-01" && key <= "2027-02-28";
    }).length;
    assert.equal(
      nightAssignments.length,
      expectedNights,
      `noches cubiertas la semana del ${weekStart}`,
    );
  }
});

test("el sábado asigna jornada al equipo sin perder los bloques especiales", () => {
  const result = generatePlan({
    startDate: "2026-11-09",
    endDate: "2026-11-15",
    employees,
    ...relaxedLimits,
  });
  const saturday = assignmentsOn(result.assignments, "2026-11-14");
  const regularMorning = saturday.filter((assignment) =>
    ["manana-1", "manana-2"].includes(assignment.templateId),
  );
  assert.ok(regularMorning.length >= 2);
  const morningCompanion = saturday.filter(
    (assignment) => assignment.templateId === "manana-3",
  );
  assert.equal(morningCompanion.length, 1);
  const afternoonMorningBlock = saturday.find(
    (assignment) => assignment.templateId === "tarde-1",
  );
  assert.ok(afternoonMorningBlock);
  assert.notEqual(
    morningCompanion[0].employeeId,
    afternoonMorningBlock.employeeId,
    "las dos personas de 09:00-13:00 deben ser distintas",
  );
  assert.equal(
    saturday.filter((assignment) => assignment.templateId === "tarde-1").length,
    1,
    "una persona cubre el sábado 09:00-13:00",
  );
  assert.equal(
    saturday.filter((assignment) => assignment.templateId === "tarde").length,
    1,
    "una persona cubre el sábado 17:00-21:00",
  );
  const saturdaySpecial = saturday.find(
    (assignment) => assignment.templateId === "domingo-especial",
  );
  assert.ok(saturdaySpecial, "el responsable del domingo cubre el sábado");
  const sunday = assignmentsOn(result.assignments, "2026-11-15");
  const sundayResponsible = sunday.filter(
    (assignment) => assignment.templateId === "domingo-especial",
  );
  assert.equal(sundayResponsible.length, 1);
  assert.equal(sundayResponsible[0].employeeId, saturdaySpecial.employeeId);
  const sundayMorningPattern = result.assignments.find(
    (assignment) =>
      assignment.employeeId === saturdaySpecial.employeeId &&
      assignment.date >= "2026-11-09" &&
      assignment.date <= "2026-11-13" &&
      ["manana-2", "manana-3"].includes(assignment.templateId),
  );
  assert.ok(
    sundayMorningPattern,
    "el responsable del domingo debe venir del patrón de mañana 07:30",
  );
  assert.equal(sundayMorningPattern.intervals[0].start, "07:30");
  const companionWeekdayPattern = result.assignments.find(
    (assignment) =>
      assignment.employeeId === morningCompanion[0].employeeId &&
      assignment.date >= "2026-11-09" &&
      assignment.date <= "2026-11-13" &&
      ["manana-2", "manana-3"].includes(assignment.templateId),
  );
  assert.ok(companionWeekdayPattern);
  assert.equal(companionWeekdayPattern.intervals[0].start, "07:30");
  const closingNight = result.assignments.find(
    (assignment) =>
      assignment.date === "2026-11-13" &&
      coverageGroup(
        assignment.templateId,
        templateById(assignment.templateId),
      ) === "NOCHE",
  );
  assert.ok(closingNight);
  assert.equal(
    assignmentsOn(result.assignments, "2026-11-14").some(
      (assignment) => assignment.employeeId === closingNight.employeeId,
    ),
    false,
    "quien termina la noche el sábado no recibe otro turno ese día",
  );
  for (const employee of employees) {
    const assignedOnSaturday = saturday.some(
      (assignment) => assignment.employeeId === employee.id,
    );
    const closedNightIntoSaturday = result.assignments.some(
      (assignment) =>
        assignment.employeeId === employee.id &&
        assignment.date === "2026-11-13" &&
        coverageGroup(
          assignment.templateId,
          templateById(assignment.templateId),
        ) === "NOCHE",
    );
    assert.ok(
      assignedOnSaturday || closedNightIntoSaturday,
      `${employee.name} debe trabajar el sábado o terminar su turno nocturno ese día`,
    );
  }
  // El domingo además abre el ciclo nocturno de la semana siguiente.
  const sundayNight = sunday.filter(
    (assignment) =>
      coverageGroup(
        assignment.templateId,
        templateById(assignment.templateId),
      ) === "NOCHE",
  );
  assert.equal(sundayNight.length, 1, "el domingo inicia el ciclo de noche");
});

test("asigna a todo el equipo disponible el sábado aunque haya más puestos de mañana que personas", () => {
  const result = generatePlan({
    startDate: "2026-11-09",
    endDate: "2026-11-15",
    employees,
    coverage: { saturdayMorning: 7 },
    ...relaxedLimits,
  });
  const saturday = assignmentsOn(result.assignments, "2026-11-14");
  const closingNight = result.assignments.find(
    (assignment) =>
      assignment.date === "2026-11-13" &&
      coverageGroup(
        assignment.templateId,
        templateById(assignment.templateId),
      ) === "NOCHE",
  );
  assert.ok(closingNight);
  for (const employee of employees) {
    if (employee.id === closingNight.employeeId) {
      assert.equal(
        saturday.some((assignment) => assignment.employeeId === employee.id),
        false,
        "quien termina la noche el sábado ya cuenta ese turno como trabajado",
      );
      continue;
    }
    assert.ok(
      saturday.some((assignment) => assignment.employeeId === employee.id),
      `${employee.name} debe tener una asignación con fecha de sábado`,
    );
  }
});

test("reubica el segundo turno de tarde si su candidato ya tiene mañana el sábado", () => {
  const weekdays = [
    "2026-11-09",
    "2026-11-10",
    "2026-11-11",
    "2026-11-12",
    "2026-11-13",
  ];
  const existing = ["e1", "e2"].flatMap((employeeId) =>
    weekdays.map((date) => ({
      employeeId,
      templateId: "tarde",
      date,
      status: "PUBLICADO",
      intervals: [
        { start: "13:00", end: "18:00" },
        { start: "19:00", end: "21:30" },
      ],
    })),
  );
  existing.push({
    employeeId: "e2",
    templateId: "manana-1",
    date: "2026-11-14",
    status: "PUBLICADO",
    intervals: [{ start: "06:00", end: "10:00" }],
  });
  const result = generatePlan({
    startDate: "2026-11-09",
    endDate: "2026-11-15",
    employees,
    existing,
    ...relaxedLimits,
  });
  const secondAfternoon = result.assignments.find(
    (assignment) =>
      assignment.date === "2026-11-14" &&
      assignment.templateId === "tarde-1",
  );
  assert.ok(secondAfternoon);
  assert.notEqual(secondAfternoon.employeeId, "e1");
  assert.notEqual(secondAfternoon.employeeId, "e2");
});

test("el domingo tiene exactamente un responsable especial", () => {
  const result = generatePlan({
    startDate: "2026-11-09",
    endDate: "2026-11-15",
    employees,
    ...relaxedLimits,
  });
  const sunday = assignmentsOn(result.assignments, "2026-11-15");
  const special = sunday.filter(
    (assignment) => assignment.templateId === "domingo-especial",
  );
  const night = sunday.filter(
    (assignment) =>
      coverageGroup(
        assignment.templateId,
        templateById(assignment.templateId),
      ) === "NOCHE",
  );
  assert.equal(special.length, 1, "un solo responsable especial");
  assert.equal(special[0].intervals[0].start, "07:00");
  assert.equal(night.length, 1, "una sola persona abre la noche dominical");
  assert.equal(sunday.length, 2);
  assert.equal(result.criticalIssues.length, 0);
});

test("quien cubre el domingo también recibe turno todos los días de la semana", () => {
  const result = generatePlan({
    startDate: "2026-11-09",
    endDate: "2026-11-15",
    employees,
    ...relaxedLimits,
  });
  const sundaySpecial = result.assignments.find(
    (assignment) =>
      assignment.date === "2026-11-15" &&
      assignment.templateId === "domingo-especial",
  );
  assert.ok(sundaySpecial, "hay un responsable del domingo");
  const workedDates = new Set(
    result.assignments
      .filter(
        (assignment) => assignment.employeeId === sundaySpecial.employeeId,
      )
      .map((assignment) => assignment.date),
  );
  for (let offset = 0; offset < 7; offset++) {
    const date = new Date("2026-11-09T12:00:00");
    date.setDate(date.getDate() + offset);
    const key = date.toISOString().slice(0, 10);
    assert.ok(
      workedDates.has(key),
      `${sundaySpecial.employeeName} debe tener turno el ${key}`,
    );
  }
  assert.equal(result.criticalIssues.length, 0);
});

test("quien cubre el sábado a las 09:00 también puede cubrir la tarde del viernes", () => {
  const result = generatePlan({
    startDate: "2026-11-09",
    endDate: "2026-11-15",
    employees,
    ...relaxedLimits,
  });
  const saturdayMid = result.assignments.find(
    (assignment) =>
      assignment.date === "2026-11-14" &&
      assignment.templateId === "tarde-1",
  );
  assert.ok(saturdayMid, "hay una persona en el sábado de 09:00 a 13:00");
  const fridayAfternoon = result.assignments.find(
    (assignment) =>
      assignment.date === "2026-11-13" &&
      assignment.employeeId === saturdayMid.employeeId &&
      coverageGroup(
        assignment.templateId,
        templateById(assignment.templateId),
      ) === "TARDE",
  );
  assert.ok(
    fridayAfternoon,
    "la misma persona cubre la tarde del viernes sin bloqueo por descanso",
  );
});

test("el generador asigna horarios aunque se configuren límites laborales", () => {
  const result = generatePlan({
    startDate: "2026-11-09",
    endDate: "2026-11-15",
    employees,
    maxWeeklyHours: 10,
    minRestHours: 24,
    maxConsecutiveDays: 1,
    minWeeklyRestDays: 3,
  });
  const sundaySpecial = result.assignments.find(
    (assignment) =>
      assignment.date === "2026-11-15" &&
      assignment.templateId === "domingo-especial",
  );
  assert.ok(sundaySpecial);
  const workedDates = new Set(
    result.assignments
      .filter(
        (assignment) => assignment.employeeId === sundaySpecial.employeeId,
      )
      .map((assignment) => assignment.date),
  );
  assert.equal(workedDates.size, 7, "trabaja los 7 días sin bloqueo por descanso");
  const blockingIssues = result.criticalIssues.filter((issue) =>
    [
      "DESCANSO_INSUFICIENTE",
      "MAX_CONSECUTIVOS",
      "DESCANSO_SEMANAL_INSUFICIENTE",
      "SIN_DESCANSO",
      "EXCESO_HORAS",
    ].includes(issue.code),
  );
  assert.equal(
    blockingIssues.length,
    0,
    "los límites laborales no bloquean la generación",
  );
});

test("un festivo operativo tiene un solo responsable y no exige noche ni tarde", () => {
  const result = generatePlan({
    startDate: "2026-11-09",
    endDate: "2026-11-22",
    employees,
    holidays: [
      { date: "2026-11-16", name: "Festivo de prueba", operates: true },
    ],
    ...relaxedLimits,
  });
  const holiday = assignmentsOn(result.assignments, "2026-11-16");
  assert.equal(holiday.length, 1);
  assert.equal(holiday[0].templateId, "lunes-festivo");
  assert.equal(holiday[0].workMinutes, 840);
  assert.deepEqual(
    holiday[0].intervals.map(({ start, end }) => [start, end]),
    [
      ["07:00", "13:00"],
      ["14:00", "22:00"],
    ],
  );
  const sunday = assignmentsOn(result.assignments, "2026-11-15").find(
    (assignment) => assignment.templateId === "domingo-especial",
  );
  assert.ok(sunday, "hay responsable especial el domingo anterior");
  assert.equal(holiday[0].employeeId, sunday.employeeId);
  assert.equal(groupCount(result.assignments, "2026-11-16").NOCHE, 0);
  assert.equal(groupCount(result.assignments, "2026-11-16").TARDE, 0);
  assert.equal(result.criticalIssues.length, 0);
});

test("no rota el lunes festivo a otra persona si el responsable del domingo no está disponible", () => {
  const base = generatePlan({
    startDate: "2026-11-09",
    endDate: "2026-11-22",
    employees,
    holidays: [
      { date: "2026-11-16", name: "Festivo de prueba", operates: true },
    ],
    ...relaxedLimits,
  });
  const sunday = base.assignments.find(
    (assignment) =>
      assignment.date === "2026-11-15" &&
      assignment.templateId === "domingo-especial",
  );
  assert.ok(sunday);

  const result = generatePlan({
    startDate: "2026-11-09",
    endDate: "2026-11-22",
    employees,
    holidays: [
      { date: "2026-11-16", name: "Festivo de prueba", operates: true },
    ],
    availabilityEvents: [
      {
        employeeId: sunday.employeeId,
        name: sunday.employeeName,
        startDate: "2026-11-16",
        endDate: "2026-11-16",
        status: "APROBADA",
      },
    ],
    ...relaxedLimits,
  });
  assert.equal(assignmentsOn(result.assignments, "2026-11-16").length, 0);
  assert.ok(
    result.warnings.some(
      (warning) =>
        warning.includes("Festivo 2026-11-16") &&
        warning.includes(sunday.employeeName),
    ),
  );
});

test("continúa con el responsable dominical existente aunque el domingo esté fuera del período", () => {
  const result = generatePlan({
    startDate: "2026-11-16",
    endDate: "2026-11-22",
    employees,
    existing: [
      {
        id: "published-sunday",
        employeeId: "e1",
        employeeName: "Empleado 1",
        templateId: "domingo-especial",
        templateName: "Jornada completa con domingo",
        group: "Mañana / Domingo",
        date: "2026-11-15",
        intervals: [
          { start: "07:00", end: "13:00" },
          { start: "14:00", end: "22:00" },
        ],
        workMinutes: 840,
        status: "PUBLICADO",
      },
    ],
    holidays: [
      { date: "2026-11-16", name: "Festivo de prueba", operates: true },
    ],
    ...relaxedLimits,
  });
  const holiday = assignmentsOn(result.assignments, "2026-11-16");
  assert.equal(holiday.length, 1);
  assert.equal(holiday[0].employeeId, "e1");
  assert.equal(holiday[0].templateId, "lunes-festivo");
});

test("un festivo cerrado no genera turnos", () => {
  const result = generatePlan({
    startDate: "2026-11-09",
    endDate: "2026-11-15",
    employees,
    holidays: [{ date: "2026-11-11", name: "Cierre", operates: false }],
    ...relaxedLimits,
  });
  assert.equal(assignmentsOn(result.assignments, "2026-11-11").length, 0);
  assert.equal(result.criticalIssues.length, 0);
});

test("genera borradores con intervalos de jornada partida", () => {
  const result = generatePlan({
    startDate: "2026-11-10",
    endDate: "2026-11-16",
    employees,
    ...relaxedLimits,
  });
  assert.ok(result.assignments.length > 0);
  assert.ok(
    result.assignments.every((assignment) => assignment.status === "BORRADOR"),
  );
  const morningAssignment = result.assignments.find(
    (assignment) =>
      assignment.templateId.startsWith("manana") &&
      assignment.date === "2026-11-10",
  );
  assert.ok(morningAssignment);
  assert.equal(morningAssignment.intervals.length, 2);
  assert.equal(morningAssignment.workMinutes, 450);
});

test("conserva las asignaciones existentes y completa la cobertura con otras personas", () => {
  const existing = [
    {
      id: "fixed-night",
      employeeId: "e1",
      employeeName: "Empleado 1",
      templateId: "noche",
      templateName: "Noche",
      group: "Noche",
      date: "2026-11-09",
      intervals: [{ start: "21:00", end: "06:00", overnight: true }],
      workMinutes: 540,
      status: "PUBLICADO",
      protected: true,
    },
  ];
  const result = generatePlan({
    startDate: "2026-11-09",
    endDate: "2026-11-09",
    employees,
    existing,
    ...relaxedLimits,
  });
  const counts = groupCount([...existing, ...result.assignments], "2026-11-09");
  assert.equal(counts.NOCHE, 1);
  assert.equal(counts.TARDE, 2);
  assert.equal(counts.MANANA, 7);
  assert.equal(
    result.assignments.some((assignment) => assignment.id === "fixed-night"),
    false,
  );
  assert.equal(
    result.assignments.some(
      (assignment) =>
        assignment.employeeId === "e1" && assignment.templateId === "noche",
    ),
    false,
  );
});

test("no muta las asignaciones existentes", () => {
  const existing = [
    {
      id: "fixed",
      employeeId: "e1",
      date: "2026-11-10",
      status: "PUBLICADO",
      workMinutes: 480,
      group: "Mañana",
    },
  ];
  const snapshot = structuredClone(existing);
  generatePlan({
    startDate: "2026-11-10",
    endDate: "2026-11-16",
    employees,
    existing,
  });
  assert.deepEqual(existing, snapshot);
});

test("un turno publicado en conflicto con una ausencia se reporta y se reemplaza", () => {
  const existing = [
    {
      id: "conflict-afternoon",
      employeeId: "e1",
      employeeName: "Empleado 1",
      templateId: "tarde",
      templateName: "Tarde",
      group: "Tarde",
      date: "2026-11-09",
      intervals: [
        { start: "13:00", end: "18:00" },
        { start: "19:00", end: "22:00" },
      ],
      workMinutes: 480,
      status: "PUBLICADO",
    },
  ];
  const result = generatePlan({
    startDate: "2026-11-09",
    endDate: "2026-11-09",
    employees,
    existing,
    availabilityEvents: [
      {
        employeeId: "e1",
        employeeName: "Empleado 1",
        type: "Vacaciones",
        startDate: "2026-11-09",
        endDate: "2026-11-09",
        status: "APROBADA",
      },
    ],
    ...relaxedLimits,
  });
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].assignmentId, "conflict-afternoon");
  const counts = groupCount(result.assignments, "2026-11-09");
  assert.equal(counts.NOCHE, 1);
  assert.equal(counts.TARDE, 2);
  assert.equal(counts.MANANA, 6);
  assert.equal(
    result.assignments.some((assignment) => assignment.employeeId === "e1"),
    false,
  );
  assert.ok(
    result.warnings.some((warning) => /ausencia aprobada/.test(warning)),
  );
  assert.ok(
    result.criticalIssues.some((issue) => issue.code === "AUSENCIA_IGNORADA"),
  );
});

test("no asigna a un colaborador durante una ausencia aprobada", () => {
  const result = generatePlan({
    startDate: "2026-11-10",
    endDate: "2026-11-16",
    employees,
    availabilityEvents: [
      {
        employeeId: "e1",
        name: "Empleado 1",
        startDate: "2026-11-10",
        endDate: "2026-11-16",
        status: "APROBADA",
      },
    ],
  });
  assert.ok(result.assignments.length > 0);
  assert.equal(
    result.assignments.some((assignment) => assignment.employeeId === "e1"),
    false,
  );
});

test("no fuerza un turno sabatino durante una ausencia aprobada", () => {
  const result = generatePlan({
    startDate: "2026-11-09",
    endDate: "2026-11-15",
    employees,
    availabilityEvents: [
      {
        employeeId: "e1",
        name: "Empleado 1",
        startDate: "2026-11-14",
        endDate: "2026-11-14",
        status: "APROBADA",
      },
    ],
  });
  assert.equal(
    result.assignments.some(
      (assignment) =>
        assignment.employeeId === "e1" && assignment.date === "2026-11-14",
    ),
    false,
  );
});

test("una solicitud de ausencia pendiente todavía no bloquea la planeación", () => {
  const result = generatePlan({
    startDate: "2026-11-10",
    endDate: "2026-11-16",
    employees,
    availabilityEvents: [
      {
        employeeId: "e1",
        name: "Empleado 1",
        startDate: "2026-11-10",
        endDate: "2026-11-16",
        status: "PENDIENTE",
      },
    ],
  });
  assert.ok(
    result.assignments.some((assignment) => assignment.employeeId === "e1"),
  );
});

test("una ausencia evita el turno nocturno que se extiende a su fecha", () => {
  const result = generatePlan({
    startDate: "2026-11-14",
    endDate: "2026-11-20",
    employees,
    availabilityEvents: [
      {
        employeeId: "e1",
        name: "Empleado 1",
        startDate: "2026-11-15",
        endDate: "2026-11-15",
        status: "APROBADA",
      },
    ],
  });
  assert.ok(result.assignments.length > 0);
  assert.equal(
    result.assignments.some(
      (assignment) =>
        assignment.date === "2026-11-14" &&
        assignment.templateId === "noche" &&
        assignment.employeeId === "e1",
    ),
    false,
  );
  assert.equal(
    result.assignments.some(
      (assignment) =>
        assignment.date === "2026-11-15" && assignment.employeeId === "e1",
    ),
    false,
  );
});

test("la generación es idempotente al repetir el mismo período", () => {
  const first = generatePlan({
    startDate: "2026-11-09",
    endDate: "2026-11-22",
    employees,
  });
  assert.ok(first.assignments.length > 0);
  const second = generatePlan({
    startDate: "2026-11-09",
    endDate: "2026-11-22",
    employees,
    existing: first.assignments.map((assignment) => ({
      ...assignment,
      status: "PUBLICADO",
    })),
  });
  assert.equal(second.assignments.length, 0);
  assert.equal(second.criticalIssues.length, 0);
});

test("los domingos rotan y todo el equipo trabaja los sábados", () => {
  const result = generatePlan({
    startDate: "2026-11-09",
    endDate: "2027-01-03",
    employees,
  });
  const sundayResponsibles = new Set(
    result.assignments
      .filter((assignment) => assignment.templateId === "domingo-especial")
      .filter((assignment) => {
        const day = new Date(`${assignment.date}T12:00:00`).getDay();
        return day === 0;
      })
      .map((assignment) => assignment.employeeId),
  );
  assert.equal(sundayResponsibles.size, 8);

  const saturdays = [
    ...new Set(
      result.assignments
        .map((assignment) => assignment.date)
        .filter((date) => new Date(`${date}T12:00:00`).getDay() === 6),
    ),
  ];
  assert.equal(saturdays.length, 8);
  for (const saturday of saturdays) {
    const friday = new Date(`${saturday}T12:00:00`);
    friday.setDate(friday.getDate() - 1);
    const fridayKey = friday.toISOString().slice(0, 10);
    for (const employee of employees) {
      const worksSaturday = result.assignments.some(
        (assignment) =>
          assignment.employeeId === employee.id &&
          (assignment.date === saturday ||
            (assignment.date === fridayKey &&
              coverageGroup(
                assignment.templateId,
                templateById(assignment.templateId),
              ) === "NOCHE")),
      );
      assert.ok(
        worksSaturday,
        `${employee.name} no tiene turno el sábado ${saturday}`,
      );
    }
  }

  const companionAssignments = result.assignments.filter(
    (assignment) =>
      assignment.templateId === "manana-3" &&
      new Date(`${assignment.date}T12:00:00`).getDay() === 6,
  );
  const companionCounts = new Map();
  for (const assignment of companionAssignments) {
    companionCounts.set(
      assignment.employeeId,
      (companionCounts.get(assignment.employeeId) || 0) + 1,
    );
  }
  assert.ok(companionAssignments.length >= 7);
  assert.ok(Math.max(...companionCounts.values()) <= 2);
});

test("la equidad sabatina considera el historial del acompañamiento", () => {
  const pastSaturday = "2026-11-07";
  const result = generatePlan({
    startDate: "2026-11-09",
    endDate: "2026-11-15",
    employees,
    existing: [
      {
        employeeId: "e1",
        employeeName: "Empleado 1",
        templateId: "manana-3",
        date: pastSaturday,
        status: "PUBLICADO",
        intervals: [{ start: "09:00", end: "13:00" }],
      },
    ],
    ...relaxedLimits,
  });
  const companion = result.assignments.find(
    (assignment) =>
      assignment.templateId === "manana-3" &&
      assignment.date === "2026-11-14",
  );
  assert.ok(companion);
  assert.notEqual(companion.employeeId, "e1");
});

test("la generación automática usa los horarios editados del turno", () => {
  const editedTemplate = structuredClone(
    SHIFT_TEMPLATES.find((template) => template.id === "manana-2"),
  );
  editedTemplate.days = {
    1: [
      ["07:30", "13:00"],
      ["14:00", "16:00"],
    ],
  };
  const result = generatePlan({
    startDate: "2026-11-09",
    endDate: "2026-11-09",
    employees,
    templates: [editedTemplate],
    coverage: { night: 0, afternoon: 0, morning: "rest" },
  });
  const generatedAssignment = result.assignments.find(
    (assignment) => assignment.templateId === "manana-2",
  );
  assert.ok(generatedAssignment);
  assert.deepEqual(
    generatedAssignment.intervals.map(({ start, end }) => [start, end]),
    [
      ["07:30", "13:00"],
      ["14:00", "16:00"],
    ],
  );
});

test("el catálogo precarga las nueve jornadas del archivo de referencia", () => {
  assert.equal(SHIFT_TEMPLATES.length, 9);
  assert.ok(
    SHIFT_TEMPLATES.some((template) => template.id === "domingo-especial"),
  );
  assert.ok(SHIFT_TEMPLATES.some((template) => template.id === "noche"));
  assert.equal(
    SHIFT_TEMPLATES.find((template) => template.id === "manana-1").sourceIds[1],
    197,
  );
  assert.equal(
    SHIFT_TEMPLATES.find((template) => template.id === "noche").sourceIds[6],
    1539,
  );
});

test("migra el ingreso de 07:00 a 07:30 en jornadas de mañana y conserva las salidas", () => {
  const legacyTemplates = structuredClone(SHIFT_TEMPLATES);
  const morningTemplateIds = [
    "manana-2",
    "manana-3",
    "sin-sabado",
    "domingo-especial",
    "lunes-festivo",
  ];
  for (const templateId of morningTemplateIds) {
    const template = legacyTemplates.find(({ id }) => id === templateId);
    for (const intervals of Object.values(template.days)) {
      if (intervals[0]?.[0] === "07:30") intervals[0][0] = "07:00";
    }
  }

  const { templates, changed } = migrateMorningEntryTimes(legacyTemplates);
  assert.equal(changed, true);
  for (const templateId of morningTemplateIds) {
    const migrated = templates.find(({ id }) => id === templateId);
    const original = SHIFT_TEMPLATES.find(({ id }) => id === templateId);
    for (const [day, intervals] of Object.entries(migrated.days)) {
      assert.equal(
        intervals[0][0],
        original.days[day][0][0] === "07:30" ? "07:30" : original.days[day][0][0],
      );
      assert.equal(
        intervals[0][1],
        original.days[day][0][1],
        "conserva la hora de salida",
      );
    }
  }
  assert.equal(migrateMorningEntryTimes(templates).changed, false);
});
