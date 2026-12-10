import test from "node:test";
import assert from "node:assert/strict";
import {
  buildGeoVictoriaDailyRows,
  buildGeoVictoriaDailyWorkbook,
  buildGeoVictoriaMonthlyRows,
  buildGeoVictoriaMonthlyWorkbook,
  buildGeoVictoriaReadiness,
  buildGeoVictoriaWeeklyRows,
  buildGeoVictoriaWeeklyWorkbook,
  getGeoVictoriaShiftId,
  normalizeGeoVictoriaId,
} from "../../src/legacy/integracionGeoVictoria.js";

const employees = [
  {
    id: "e1",
    name: "Ana Pérez",
    document: "12.345.678-9",
    active: true,
    costCenterId: "",
  },
  {
    id: "e2",
    name: "Luis Gómez",
    document: "9.876.543-2",
    active: true,
    costCenterId: "CC-2",
  },
];

const templates = [
  {
    id: "t1",
    name: "Mañana",
    group: "Mañana",
    sourceIds: { 0: 100, 1: 101, 2: 102, 3: 103, 4: 104, 5: 105, 6: 106 },
  },
  {
    id: "t2",
    name: "Noche",
    group: "Noche",
    sourceIds: { 0: 200, 1: 201, 2: 202 },
  },
];

const assignments = [
  {
    id: "a1",
    employeeId: "e1",
    employeeName: "Ana Pérez",
    templateId: "t1",
    templateName: "Mañana",
    date: "2026-11-09",
    status: "PUBLICADO",
  },
  {
    id: "a2",
    employeeId: "e1",
    employeeName: "Ana Pérez",
    templateId: "t2",
    templateName: "Noche",
    date: "2026-11-10",
    status: "BORRADOR",
  },
  {
    id: "a3",
    employeeId: "e2",
    employeeName: "Luis Gómez",
    templateId: "t1",
    templateName: "Mañana",
    date: "2026-11-11",
    status: "PUBLICADO",
  },
  {
    id: "a4",
    employeeId: "e2",
    employeeName: "Luis Gómez",
    templateId: "t1",
    templateName: "Mañana",
    date: "2026-11-20",
    status: "CANCELADO",
  },
];

const settings = {
  geovictoriaCostCenterId: "CC-1",
  geovictoriaRestShiftId: "",
};

test("normaliza RUT y toma el ID de turno del día de la semana", () => {
  assert.equal(normalizeGeoVictoriaId("12.345.678-9"), "123456789");
  assert.equal(normalizeGeoVictoriaId(" 12 345 678 k "), "12345678K");
  assert.equal(normalizeGeoVictoriaId(null), "");
  assert.equal(getGeoVictoriaShiftId(templates[0], "2026-11-09"), 101);
  assert.equal(getGeoVictoriaShiftId(templates[1], "2026-11-09"), 201);
  assert.equal(getGeoVictoriaShiftId(templates[1], "2026-11-11"), null);
  assert.equal(getGeoVictoriaShiftId(null, "2026-11-09"), null);
});

test("genera filas diarias filtradas por período y centro de costo", () => {
  const { rows, incidents } = buildGeoVictoriaDailyRows({
    assignments,
    employees,
    templates,
    settings,
    from: "2026-11-09",
    to: "2026-11-11",
  });
  assert.deepEqual(rows, [
    ["123456789", 101, 9, 11, 2026, "CC-1"],
    ["123456789", 202, 10, 11, 2026, "CC-1"],
    ["98765432", 103, 11, 11, 2026, "CC-2"],
  ]);
  assert.deepEqual(incidents, []);
});

test("reporta incidencias por RUT o ID de turno faltante", () => {
  const missingShift = buildGeoVictoriaDailyRows({
    assignments,
    employees: [employees[0]],
    templates: [templates[0], { ...templates[1], sourceIds: {} }],
    settings,
    from: "2026-11-09",
    to: "2026-11-11",
  });
  assert.equal(missingShift.rows.length, 1);
  assert.ok(
    missingShift.incidents.some((incident) =>
      /no tiene ID de GeoVictoria/.test(incident),
    ),
  );

  const missingDocument = buildGeoVictoriaDailyRows({
    assignments,
    employees: [{ ...employees[0], document: "" }],
    templates,
    settings,
    from: "2026-11-09",
    to: "2026-11-11",
  });
  assert.equal(missingDocument.rows.length, 0);
  assert.ok(
    missingDocument.incidents.some((incident) =>
      /no tiene RUT/.test(incident),
    ),
  );
});

test("genera la planificación semanal desde el lunes", () => {
  const { rows, incidents } = buildGeoVictoriaWeeklyRows({
    assignments,
    employees,
    templates,
    settings,
    from: "2026-11-09",
    to: "2026-11-15",
  });
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], [
    "123456789",
    "2026-11-09",
    101,
    202,
    "",
    "",
    "",
    "",
    "",
  ]);
  assert.deepEqual(rows[1], [
    "98765432",
    "2026-11-09",
    "",
    "",
    103,
    "",
    "",
    "",
    "",
  ]);
  assert.deepEqual(incidents, []);
});

test("usa el turno de descanso en los días sin asignación", () => {
  const { rows } = buildGeoVictoriaWeeklyRows({
    assignments,
    employees,
    templates,
    settings: { ...settings, geovictoriaRestShiftId: "99" },
    from: "2026-11-09",
    to: "2026-11-15",
  });
  assert.deepEqual(rows[0].slice(4), ["99", "99", "99", "99", "99"]);
});

test("genera la planificación mensual con 31 columnas de día", () => {
  const { rows } = buildGeoVictoriaMonthlyRows({
    assignments,
    employees,
    templates,
    settings,
    from: "2026-11-01",
    to: "2026-11-30",
  });
  assert.equal(rows.length, 2);
  assert.equal(rows[0][0], "123456789");
  assert.equal(rows[0].length, 32);
  assert.equal(rows[0][9], 101);
  assert.equal(rows[0][10], 202);
  assert.equal(rows[0][1], "");
  assert.equal(rows[1][11], 103);
  assert.equal(rows[1][31], "");
});

test("el diagnóstico de preparación cuenta filas exportables e incidencias", () => {
  const readiness = buildGeoVictoriaReadiness({
    assignments,
    employees,
    templates,
    settings,
    from: "2026-11-09",
    to: "2026-11-11",
  });
  assert.equal(readiness.totalAssignments, 3);
  assert.equal(readiness.exportable, 3);
  assert.equal(readiness.missingShiftId, 0);
  assert.equal(readiness.employees, 2);
  assert.equal(readiness.costCenterConfigured, true);
  assert.deepEqual(readiness.employeesWithoutDocument, []);
  assert.deepEqual(readiness.incidents, []);
  assert.equal(readiness.approvedAbsences, 0);
  assert.equal(readiness.pendingAbsences, 0);

  const withAbsences = buildGeoVictoriaReadiness({
    assignments,
    employees,
    templates,
    settings,
    availabilityEvents: [
      {
        employeeId: "e1",
        status: "APROBADA",
        startDate: "2026-11-10",
        endDate: "2026-11-11",
      },
      {
        employeeId: "e2",
        status: "PENDIENTE",
        startDate: "2026-11-11",
        endDate: "2026-11-11",
      },
    ],
    from: "2026-11-09",
    to: "2026-11-11",
  });
  assert.equal(withAbsences.approvedAbsences, 1);
  assert.equal(withAbsences.pendingAbsences, 1);

  const withGap = buildGeoVictoriaReadiness({
    assignments,
    employees,
    templates,
    settings,
    from: "2026-11-09",
    to: "2026-11-30",
  });
  assert.equal(withGap.totalAssignments, 3);
  assert.equal(withGap.exportable, 3);
  assert.equal(withGap.missingShiftId, 0);

  const missingTemplate = buildGeoVictoriaReadiness({
    assignments: [assignments[1]],
    employees,
    templates: [templates[0]],
    settings,
    from: "2026-11-10",
    to: "2026-11-10",
  });
  assert.equal(missingTemplate.exportable, 0);
  assert.equal(missingTemplate.missingShiftId, 1);
});

test("los libros de GeoVictoria son XLSX con encabezado en la fila 1", () => {
  const workbooks = [
    [
      buildGeoVictoriaDailyWorkbook({
        assignments,
        employees,
        templates,
        settings,
        from: "2026-11-09",
        to: "2026-11-11",
      }),
      /Rut/,
    ],
    [
      buildGeoVictoriaWeeklyWorkbook({
        assignments,
        employees,
        templates,
        settings,
        from: "2026-11-09",
        to: "2026-11-15",
      }),
      /Fecha de inicio/,
    ],
    [
      buildGeoVictoriaMonthlyWorkbook({
        assignments,
        employees,
        templates,
        settings,
        from: "2026-11-01",
        to: "2026-11-30",
      }),
      /DNI/,
    ],
  ];
  for (const [workbook, header] of workbooks) {
    assert.ok(Buffer.isBuffer(workbook));
    assert.equal(workbook.subarray(0, 2).toString("utf8"), "PK");
    assert.match(workbook.toString("utf8"), header);
  }
});
