import test from "node:test";
import assert from "node:assert/strict";
import { generatePlan } from "../../src/legacy/planificador.js";
import { SHIFT_TEMPLATES } from "../../src/legacy/turnos.js";
import { validateCoverage, resolveCoverage } from "../../src/legacy/cobertura.js";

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

const plan = (overrides = {}) =>
  generatePlan({
    startDate: "2026-11-09",
    endDate: "2026-11-15",
    employees,
    ...relaxedLimits,
    ...overrides,
  });

const validate = (assignments, options = {}) =>
  validateCoverage({
    assignments,
    employees,
    availabilityEvents: options.availabilityEvents || [],
    templates: SHIFT_TEMPLATES,
    settings: {
      weeklySlots: {},
      maxWeeklyHours: 0,
      minRestHours: 0,
      maxConsecutiveDays: 0,
      minWeeklyRestDays: 0,
      holidays: options.holidays || [],
    },
    coverage: options.coverage,
    from: options.from || "2026-11-09",
    to: options.to || "2026-11-15",
  });

const codes = (validation) => validation.issues.map((issue) => issue.code);

test("la configuración de cobertura admite desactivar puestos", () => {
  const rules = resolveCoverage({
    night: 0,
    afternoon: 0,
    saturdayMorning: 0,
    sunday: 0,
    holiday: 0,
  });
  assert.equal(rules.night, 0);
  assert.equal(rules.afternoon, 0);
  assert.equal(rules.saturdayMorning, 0);
  assert.equal(rules.sunday, 0);
  assert.equal(rules.holiday, 0);
});

test("un plan generado con las reglas por defecto no tiene incidencias", () => {
  const validation = validate(plan().assignments);
  assert.deepEqual(validation.criticalIssues, []);
  assert.equal(validation.ok, true);
  assert.equal(validation.rules.night, 1);
  assert.equal(validation.rules.afternoon, 2);
  assert.equal(validation.rules.sunday, 1);
});

test("detecta la noche incompleta de un día hábil", () => {
  const assignments = plan().assignments.filter(
    (assignment) =>
      !(assignment.date === "2026-11-09" && assignment.templateId === "noche"),
  );
  const validation = validate(assignments);
  assert.ok(codes(validation).includes("NOCHE_INCOMPLETA"));
  assert.ok(
    validation.criticalIssues.some((issue) => issue.code === "NOCHE_INCOMPLETA"),
  );
});

test("detecta la tarde incompleta de un día hábil", () => {
  const afternoonIds = new Set(
    plan()
      .assignments.filter((assignment) => assignment.date === "2026-11-10")
      .filter((assignment) => assignment.templateId === "tarde")
      .slice(0, 1)
      .map((assignment) => assignment.id),
  );
  const assignments = plan().assignments.filter(
    (assignment) => !afternoonIds.has(assignment.id),
  );
  const validation = validate(assignments);
  assert.ok(codes(validation).includes("TARDE_INCOMPLETA"));
});

test("detecta el domingo sin responsable", () => {
  const assignments = plan().assignments.filter(
    (assignment) => assignment.date !== "2026-11-15",
  );
  const validation = validate(assignments);
  assert.ok(
    validation.criticalIssues.some(
      (issue) =>
        issue.code === "ESPECIAL_INCOMPLETO" && issue.date === "2026-11-15",
    ),
  );
});

test("detecta el sábado sin puestos regulares de mañana", () => {
  const assignments = plan().assignments.filter(
    (assignment) =>
      !(
        assignment.date === "2026-11-14" &&
        assignment.templateId.startsWith("manana")
      ),
  );
  const validation = validate(assignments);
  assert.ok(codes(validation).includes("SABADO_MANANA_INCOMPLETA"));
});

test("detecta el sábado sin la franja del responsable del domingo", () => {
  const assignments = plan().assignments.filter(
    (assignment) => !(assignment.date === "2026-11-14" && assignment.templateId === "domingo-especial"),
  );
  const validation = validate(assignments);
  assert.ok(codes(validation).includes("SABADO_ESPECIAL_INCOMPLETO"));
});

test("detecta que falta el acompañamiento de mañana del sábado", () => {
  const assignments = plan().assignments.filter(
    (assignment) =>
      !(assignment.date === "2026-11-14" && assignment.templateId === "manana-3"),
  );
  const validation = validate(assignments);
  assert.ok(
    codes(validation).includes("SABADO_ACOMPANAMIENTO_MANANA_INCOMPLETO"),
  );
});

test("detecta si una persona cubre las dos franjas de 09:00-13:00", () => {
  const assignments = plan().assignments;
  const companion = assignments.find(
    (assignment) =>
      assignment.date === "2026-11-14" && assignment.templateId === "manana-3",
  );
  const afternoonSecond = assignments.find(
    (assignment) =>
      assignment.date === "2026-11-14" && assignment.templateId === "tarde-1",
  );
  assert.ok(companion);
  assert.ok(afternoonSecond);
  const validation = validate(
    assignments.map((assignment) =>
      assignment.id === companion.id
        ? { ...assignment, employeeId: afternoonSecond.employeeId }
        : assignment,
    ),
  );
  assert.ok(codes(validation).includes("SABADO_DOBLE_0900"));
});

test("detecta dos turnos para la misma persona el mismo día", () => {
  const base = plan().assignments;
  const duplicate = base.find((assignment) => assignment.date === "2026-11-10");
  const validation = validate([
    ...base,
    { ...duplicate, id: "duplicated-assignment" },
  ]);
  assert.ok(
    validation.criticalIssues.some((issue) => issue.code === "DOBLE_TURNO"),
  );
});

test("detecta asignación adicional el sábado para quien cierra el ciclo nocturno", () => {
  const assignments = plan().assignments;
  const closingNight = assignments.find(
    (assignment) =>
      assignment.date === "2026-11-13" && assignment.templateId === "noche",
  );
  const saturdayShift = assignments.find(
    (assignment) =>
      assignment.date === "2026-11-14" &&
      ["manana-1", "manana-2"].includes(assignment.templateId),
  );
  assert.ok(closingNight);
  assert.ok(saturdayShift);
  const validation = validate([
    ...assignments,
    {
      ...saturdayShift,
      id: "night-closer-extra-saturday",
      employeeId: closingNight.employeeId,
    },
  ]);
  assert.ok(
    codes(validation).includes("CIERRE_NOCHE_SABADO_ASIGNADO"),
  );
});

test("detecta un turno asignado durante una ausencia aprobada", () => {
  const validation = validate(plan().assignments, {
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
  });
  assert.ok(
    validation.criticalIssues.some(
      (issue) => issue.code === "AUSENCIA_IGNORADA",
    ),
  );
});

test("un festivo cerrado con turnos es una incidencia crítica", () => {
  const validation = validate(plan().assignments, {
    holidays: [{ date: "2026-11-11", name: "Cierre", operates: false }],
  });
  assert.ok(
    validation.criticalIssues.some(
      (issue) => issue.code === "ASIGNACION_EN_DIA_CERRADO",
    ),
  );
});

test("un festivo operativo sin responsable es una incidencia crítica", () => {
  const validation = validate(plan().assignments, {
    holidays: [{ date: "2026-11-11", name: "Festivo", operates: true }],
  });
  assert.ok(
    validation.criticalIssues.some(
      (issue) =>
        issue.code === "ESPECIAL_INCOMPLETO" && issue.date === "2026-11-11",
    ),
  );
});

test("las incidencias no críticas no bloquean la publicación", () => {
  const twoWeeks = generatePlan({
    startDate: "2026-11-09",
    endDate: "2026-11-22",
    employees,
  });
  // Sin límite global de horas (0 = sin límite). Solo la persona que cubre
  // la noche de la primera semana tiene un tope personal de 42 h para
  // provocar el exceso no crítico: 45 h de noche superan sus 42 h.
  const firstWeekNight = twoWeeks.assignments.find(
    (assignment) =>
      assignment.templateId === "noche" &&
      assignment.date >= "2026-11-09" &&
      assignment.date <= "2026-11-15",
  );
  assert.ok(firstWeekNight);
  const employeesWithCap = employees.map((employee) =>
    employee.id === firstWeekNight.employeeId
      ? { ...employee, maxWeeklyHours: 42 }
      : employee,
  );
  const validation = validateCoverage({
    assignments: twoWeeks.assignments,
    employees: employeesWithCap,
    availabilityEvents: [],
    templates: SHIFT_TEMPLATES,
    settings: {
      weeklySlots: {},
      maxWeeklyHours: 0,
      minRestHours: 0,
      maxConsecutiveDays: 0,
      minWeeklyRestDays: 0,
      holidays: [],
    },
    from: "2026-11-09",
    to: "2026-11-22",
  });
  assert.ok(codes(validation).includes("EXCESO_HORAS_NOCHE"));
  assert.equal(
    validation.criticalIssues.some(
      (issue) => issue.code === "EXCESO_HORAS_NOCHE",
    ),
    false,
  );
  assert.deepEqual(validation.criticalIssues, []);
});
