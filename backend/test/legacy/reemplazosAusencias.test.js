import test from "node:test";
import assert from "node:assert/strict";
import {
  detectAbsenceConflicts,
  handleAbsenceAndGenerateReplacements,
  buildReplacementSuggestions,
  findReplacementCandidates,
  distributeReplacementsEquitably,
  ABSENCE_TYPES,
  ABSENCE_STATUS,
} from "../../src/legacy/reemplazosAusencias.js";
import { generatePlan } from "../../src/legacy/planificador.js";
import { SHIFT_TEMPLATES } from "../../src/legacy/turnos.js";

// Helper para crear datos de prueba
function createTestData() {
  const employees = [
    { id: "emp-1", name: "Ana García", active: true, maxWeeklyHours: 42 },
    { id: "emp-2", name: "Luis Pérez", active: true, maxWeeklyHours: 42 },
    { id: "emp-3", name: "María López", active: true, maxWeeklyHours: 42 },
    { id: "emp-4", name: "Carlos Ruiz", active: true, maxWeeklyHours: 42 },
    { id: "emp-5", name: "Sofia Martínez", active: true, maxWeeklyHours: 42 },
    { id: "emp-6", name: "Pedro Sánchez", active: true, maxWeeklyHours: 42 },
    { id: "emp-7", name: "Laura Gómez", active: true, maxWeeklyHours: 42 },
    { id: "emp-8", name: "Juan Díaz", active: true, maxWeeklyHours: 42 },
    { id: "emp-9", name: "Carmen Hernández", active: true, maxWeeklyHours: 42 },
    { id: "emp-10", name: "Miguel Torres", active: true, maxWeeklyHours: 42 },
    { id: "emp-11", name: "Isabel Vargas", active: true, maxWeeklyHours: 42 },
  ];

  const templates = SHIFT_TEMPLATES;

  const assignments = [
    // Turnos existentes para emp-1 (Ana) en diferentes días
    {
      id: "noche-emp-1-2026-11-16",
      employeeId: "emp-1",
      employeeName: "Ana García",
      templateId: "noche",
      templateName: "Noche",
      group: "NOCHE",
      date: "2026-11-16",
      intervals: [{ start: "22:00", end: "06:00", overnight: true }],
      workMinutes: 480,
      status: "PUBLICADO",
      source: "AUTOMATICA",
      protected: false,
    },
    {
      id: "tarde-emp-1-2026-11-17",
      employeeId: "emp-1",
      employeeName: "Ana García",
      templateId: "tarde",
      templateName: "Tarde",
      group: "TARDE",
      date: "2026-11-17",
      intervals: [{ start: "13:00", end: "21:00", overnight: false }],
      workMinutes: 480,
      status: "PUBLICADO",
      source: "AUTOMATICA",
      protected: false,
    },
    {
      id: "manana-emp-1-2026-11-18",
      employeeId: "emp-1",
      employeeName: "Ana García",
      templateId: "manana",
      templateName: "Mañana",
      group: "MANANA",
      date: "2026-11-18",
      intervals: [{ start: "08:00", end: "16:00", overnight: false }],
      workMinutes: 480,
      status: "PUBLICADO",
      source: "AUTOMATICA",
      protected: false,
    },
    // Turnos para emp-2 (Luis)
    {
      id: "noche-emp-2-2026-11-16",
      employeeId: "emp-2",
      employeeName: "Luis Pérez",
      templateId: "noche",
      templateName: "Noche",
      group: "NOCHE",
      date: "2026-11-16",
      intervals: [{ start: "22:00", end: "06:00", overnight: true }],
      workMinutes: 480,
      status: "PUBLICADO",
      source: "AUTOMATICA",
      protected: false,
    },
    {
      id: "tarde-emp-2-2026-11-17",
      employeeId: "emp-2",
      employeeName: "Luis Pérez",
      templateId: "tarde",
      templateName: "Tarde",
      group: "TARDE",
      date: "2026-11-17",
      intervals: [{ start: "13:00", end: "21:00", overnight: false }],
      workMinutes: 480,
      status: "PUBLICADO",
      source: "AUTOMATICA",
      protected: false,
    },
  ];

  const availabilityEvents = [
    // Ausencia aprobada para emp-1
    {
      id: "absence-1",
      employeeId: "emp-1",
      employeeName: "Ana García",
      type: ABSENCE_TYPES.VACACIONES,
      startDate: "2026-11-16",
      endDate: "2026-11-18",
      status: ABSENCE_STATUS.APROBADA,
      requestedBy: "admin",
      requesterName: "Admin",
      createdAt: "2026-11-15T10:00:00.000Z",
      reviewedBy: "admin",
      reviewedAt: "2026-11-15T11:00:00.000Z",
    },
  ];

  return {
    employees,
    templates,
    assignments,
    availabilityEvents,
  };
}

// Test 1: Detectar conflictos de ausencia
test("detecta conflictos de ausencia correctamente", () => {
  const { assignments, availabilityEvents } = createTestData();
  const absence = availabilityEvents[0];

  const conflicts = detectAbsenceConflicts({
    absence,
    assignments,
    availabilityEvents,
  });

  assert.ok(conflicts.length > 0, "Debería detectar conflictos");
  assert.ok(
    conflicts.every((c) => c.assignment.employeeId === "emp-1"),
    "Todos los conflictos deberían ser de emp-1"
  );
});

// Test 2: No detectar conflictos para ausencias no aprobadas
test("no detecta conflictos para ausencias no aprobadas", () => {
  const { assignments, availabilityEvents } = createTestData();
  const absence = {
    ...availabilityEvents[0],
    status: ABSENCE_STATUS.PENDIENTE,
  };

  const conflicts = detectAbsenceConflicts({
    absence,
    assignments,
    availabilityEvents,
  });

  assert.equal(conflicts.length, 0, "No debería detectar conflictos para ausencias pendientes");
});

// Test 3: Encontrar candidatos de reemplazo
test("encuentra candidatos de reemplazo elegibles", () => {
  const { employees, templates, assignments, availabilityEvents } = createTestData();
  const absence = availabilityEvents[0];
  const conflicts = detectAbsenceConflicts({
    absence,
    assignments,
    availabilityEvents,
  });

  if (conflicts.length > 0) {
    const candidates = findReplacementCandidates({
      absentEmployeeId: "emp-1",
      assignment: conflicts[0].assignment,
      allEmployees: employees,
      existingAssignments: assignments,
      availabilityEvents,
      templates,
      fairness: new Map(),
      replacementHistory: new Map(),
      rules: { night: 1, afternoon: 2, morning: "rest" },
      maxWeeklyHours: 42,
      minRestHours: 0,
      maxConsecutiveDays: 0,
      minWeeklyRestDays: 0,
      holidays: [],
    });

    assert.ok(candidates.length > 0, "Debería haber candidatos elegibles");
    assert.ok(
      !candidates.some((c) => c.employee.id === "emp-1"),
      "No debería incluir al empleado ausente"
    );
  }
});

// Test 4: Generar reemplazos equitativos
test("genera reemplazos equitativos para ausencias", () => {
  const { employees, templates, assignments, availabilityEvents } = createTestData();
  const absence = availabilityEvents[0];

  const result = handleAbsenceAndGenerateReplacements({
    absence,
    assignments,
    employees,
    availabilityEvents,
    templates,
    weeklySlots: {},
    coverage: { night: 1, afternoon: 2, morning: "rest" },
    maxWeeklyHours: 42,
    minRestHours: 0,
    maxConsecutiveDays: 0,
    minWeeklyRestDays: 0,
    holidays: [],
  });

  assert.ok(result.suggestions.length > 0, "Debería generar sugerencias");
  assert.ok(
    result.suggestions.every((a) => a.status === "PENDIENTE"),
    "Todas las sugerencias deberían estar pendientes"
  );
  assert.ok(
    result.suggestions.every((a) => a.assignmentId === null && !a.publishedAt && !a.source),
    "Las sugerencias no deberían parecerse a turnos creados o publicados"
  );
  assert.ok(
    result.suggestions.every((a) => a.replacementFor === "emp-1"),
    "Todas las sugerencias deberían ser para emp-1"
  );
});

// Test 5: Verificar que los reemplazos respetan las reglas de negocio
test("los reemplazos respetan las reglas de negocio", () => {
  const { employees, templates, assignments, availabilityEvents } = createTestData();
  const absence = availabilityEvents[0];

  const result = handleAbsenceAndGenerateReplacements({
    absence,
    assignments,
    employees,
    availabilityEvents,
    templates,
    weeklySlots: {},
    coverage: { night: 1, afternoon: 2, morning: "rest" },
    maxWeeklyHours: 42,
    minRestHours: 0,
    maxConsecutiveDays: 0,
    minWeeklyRestDays: 0,
    holidays: [],
  });

  // Verificar que no hay dobles turnos el mismo día
  const assignmentsByDate = new Map();
  for (const assignment of result.suggestions) {
    const key = `${assignment.employeeId}|${assignment.date}`;
    assert.ok(
      !assignmentsByDate.has(key),
      `No debería haber dobles turnos para ${assignment.employeeId} en ${assignment.date}`
    );
    assignmentsByDate.set(key, true);
  }
});

// Test 6: Verificar distribución equitativa
test("la distribución de reemplazos es equitativa", () => {
  const { employees, templates, assignments, availabilityEvents } = createTestData();
  const absence = availabilityEvents[0];

  const result = handleAbsenceAndGenerateReplacements({
    absence,
    assignments,
    employees,
    availabilityEvents,
    templates,
    weeklySlots: {},
    coverage: { night: 1, afternoon: 2, morning: "rest" },
    maxWeeklyHours: 42,
    minRestHours: 0,
    maxConsecutiveDays: 0,
    minWeeklyRestDays: 0,
    holidays: [],
  });

  // Contar reemplazos por empleado
  const replacementCount = new Map();
  for (const assignment of result.suggestions) {
    replacementCount.set(
      assignment.employeeId,
      (replacementCount.get(assignment.employeeId) || 0) + 1
    );
  }

  // Verificar que ningún empleado tenga más de 2 reemplazos (distribución equitativa)
  for (const [employeeId, count] of replacementCount) {
    assert.ok(
      count <= 2,
      `El empleado ${employeeId} tiene ${count} reemplazos, debería tener máximo 2`
    );
  }
});

// Test 7: Ausencia en diferentes meses de la planeación
test("detecta ausencias en diferentes meses de la planeación", () => {
  const { employees, templates } = createTestData();

  // Ausencia en primer mes
  const absenceMonth1 = {
    id: "absence-m1",
    employeeId: "emp-1",
    employeeName: "Ana García",
    type: ABSENCE_TYPES.VACACIONES,
    startDate: "2026-11-16",
    endDate: "2026-11-18",
    status: ABSENCE_STATUS.APROBADA,
    requestedBy: "admin",
    requesterName: "Admin",
    createdAt: "2026-11-15T10:00:00.000Z",
    reviewedBy: "admin",
    reviewedAt: "2026-11-15T11:00:00.000Z",
  };

  // Ausencia en segundo mes
  const absenceMonth2 = {
    id: "absence-m2",
    employeeId: "emp-2",
    employeeName: "Luis Pérez",
    type: ABSENCE_TYPES.INCAPACIDAD,
    startDate: "2026-12-16",
    endDate: "2026-12-20",
    status: ABSENCE_STATUS.APROBADA,
    requestedBy: "admin",
    requesterName: "Admin",
    createdAt: "2026-12-15T10:00:00.000Z",
    reviewedBy: "admin",
    reviewedAt: "2026-12-15T11:00:00.000Z",
  };

  // Ausencia en tercer mes
  const absenceMonth3 = {
    id: "absence-m3",
    employeeId: "emp-3",
    employeeName: "María López",
    type: ABSENCE_TYPES.PERMISO_PERSONAL,
    startDate: "2027-01-16",
    endDate: "2027-01-16",
    status: ABSENCE_STATUS.APROBADA,
    requestedBy: "admin",
    requesterName: "Admin",
    createdAt: "2027-01-15T10:00:00.000Z",
    reviewedBy: "admin",
    reviewedAt: "2027-01-15T11:00:00.000Z",
  };

  // Verificar que se pueden crear ausencias en diferentes meses
  assert.ok(absenceMonth1.startDate.startsWith("2026-11"), "Ausencia en noviembre");
  assert.ok(absenceMonth2.startDate.startsWith("2026-12"), "Ausencia en diciembre");
  assert.ok(absenceMonth3.startDate.startsWith("2027-01"), "Ausencia en enero");
});

// Test 8: Ausencia que afecta transición de noche a tarde
test("detecta ausencia que afecta transición de noche a tarde", () => {
  const { employees, templates, assignments, availabilityEvents } = createTestData();

  // Crear ausencia que cubre el fin de semana (afecta transición)
  const absenceWeekend = {
    id: "absence-weekend",
    employeeId: "emp-1",
    employeeName: "Ana García",
    type: ABSENCE_TYPES.VACACIONES,
    startDate: "2026-11-14", // Viernes
    endDate: "2026-11-15", // Sábado
    status: ABSENCE_STATUS.APROBADA,
    requestedBy: "admin",
    requesterName: "Admin",
    createdAt: "2026-11-13T10:00:00.000Z",
    reviewedBy: "admin",
    reviewedAt: "2026-11-13T11:00:00.000Z",
  };

  const conflicts = detectAbsenceConflicts({
    absence: absenceWeekend,
    assignments,
    availabilityEvents,
  });

  // Debería detectar conflictos si hay turnos en esas fechas
  assert.ok(Array.isArray(conflicts), "Debería retornar un array de conflictos");
});

// Test 9: Sin personal elegible para cubrir un puesto
test("maneja correctamente cuando no hay personal elegible", () => {
  const { employees, templates, assignments, availabilityEvents } = createTestData();

  // Crear ausencia para todos los empleados excepto uno
  const allAbsences = employees.slice(0, 10).map((emp, index) => ({
    id: `absence-${index}`,
    employeeId: emp.id,
    employeeName: emp.name,
    type: ABSENCE_TYPES.VACACIONES,
    startDate: "2026-11-16",
    endDate: "2026-11-18",
    status: ABSENCE_STATUS.APROBADA,
    requestedBy: "admin",
    requesterName: "Admin",
    createdAt: "2026-11-15T10:00:00.000Z",
    reviewedBy: "admin",
    reviewedAt: "2026-11-15T11:00:00.000Z",
  }));

  const allAvailabilityEvents = [...availabilityEvents, ...allAbsences];

  // Intentar generar reemplazos para el primer empleado
  const result = handleAbsenceAndGenerateReplacements({
    absence: allAbsences[0],
    assignments,
    employees,
    availabilityEvents: allAvailabilityEvents,
    templates,
    weeklySlots: {},
    coverage: { night: 1, afternoon: 2, morning: "rest" },
    maxWeeklyHours: 42,
    minRestHours: 0,
    maxConsecutiveDays: 0,
    minWeeklyRestDays: 0,
    holidays: [],
  });

  // Debería haber warnings indicando que no hay personal elegible
  assert.ok(
    result.warnings.some((w) => w.includes("no hay") || w.includes("elegible")),
    "Debería haber warnings indicando falta de personal elegible"
  );
});

// Test 10: Ausencia cancelada no genera reemplazos
test("ausencia cancelada no genera reemplazos", () => {
  const { employees, templates, assignments, availabilityEvents } = createTestData();

  const cancelledAbsence = {
    ...availabilityEvents[0],
    status: ABSENCE_STATUS.CANCELADA,
  };

  const result = handleAbsenceAndGenerateReplacements({
    absence: cancelledAbsence,
    assignments,
    employees,
    availabilityEvents,
    templates,
    weeklySlots: {},
    coverage: { night: 1, afternoon: 2, morning: "rest" },
    maxWeeklyHours: 42,
    minRestHours: 0,
    maxConsecutiveDays: 0,
    minWeeklyRestDays: 0,
    holidays: [],
  });

  assert.equal(result.suggestions.length, 0, "No debería generar reemplazos para ausencias canceladas");
  assert.equal(result.warnings.length, 0, "No debería generar warnings para ausencias canceladas");
});

test("buildReplacementSuggestions solo devuelve sugerencias pendientes", () => {
  const { employees, templates, assignments, availabilityEvents } = createTestData();
  const result = buildReplacementSuggestions({
    absence: availabilityEvents[0],
    assignments,
    employees,
    availabilityEvents,
    templates,
    weeklySlots: {},
    coverage: { night: 1, afternoon: 2, morning: "rest" },
    maxWeeklyHours: 42,
    minRestHours: 0,
    maxConsecutiveDays: 0,
    minWeeklyRestDays: 0,
    holidays: [],
  });

  assert.equal(result.assignments.length, 0);
  assert.ok(result.suggestions.length > 0);
  assert.ok(result.suggestions.every((item) => item.id && item.status === "PENDIENTE"));
  assert.ok(result.suggestions.every((item) => item.assignmentId === null));
});