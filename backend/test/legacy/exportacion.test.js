import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import {
  buildAbsencesSheet,
  buildAbsencesWorkbook,
  buildAssignmentsSheet,
  buildEmployeesSheet,
  buildEmployeeWorkbook,
  assignmentsForPlanningRun,
  buildMonthlySheets,
  buildMonthlyWorkbook,
  buildMonthlyMatrixSheets,
  buildMonthlyMatrixWorkbook,
  buildWeeklyDetailSheet,
  getMonthKeysInRange,
  getPublishedRunMonths,
  summarizePlanningRun,
  buildPlanningReport,
  buildReportWorkbook,
} from "../../src/legacy/exportacion.js";

const employees = [
  {
    id: "e1",
    name: "Ana Pérez",
    document: "12345678-9",
    email: "ana@demo.local",
    position: "Analista",
    active: true,
  },
  {
    id: "e2",
    name: "Luis Gómez",
    document: "9876543-2",
    email: "luis@demo.local",
    position: "Soporte",
    active: true,
  },
];

test("la exportación de una generación conserva solo sus asignaciones del período", () => {
  const assignments = assignmentsForPlanningRun(
    {
      id: "run-1",
      startDate: "2027-01-01",
      endDate: "2027-03-31",
    },
    [
      {
        id: "new",
        date: "2027-01-02",
        status: "BORRADOR",
        planningRunId: "run-1",
      },
      {
        id: "run1-pub",
        date: "2027-01-05",
        status: "PUBLICADO",
        planningRunId: "run-1",
      },
      {
        id: "other",
        date: "2027-01-03",
        status: "PUBLICADO",
        planningRunId: "run-old",
      },
      {
        id: "outside",
        date: "2026-12-31",
        status: "PUBLICADO",
        planningRunId: "run-1",
      },
      {
        id: "canceled",
        date: "2027-01-04",
        status: "CANCELADO",
        planningRunId: "run-1",
      },
    ],
  );
  assert.deepEqual(
    assignments.map((assignment) => assignment.id),
    ["new", "run1-pub"],
  );
});

const assignments = [
  {
    id: "a1",
    employeeId: "e1",
    employeeName: "Ana Pérez",
    templateId: "t1",
    templateName: "Mañana",
    group: "Mañana",
    date: "2026-11-09",
    intervals: [{ start: "08:00", end: "16:00" }],
    workMinutes: 480,
    status: "PUBLICADO",
    source: "MANUAL",
  },
  {
    id: "a2",
    employeeId: "e1",
    employeeName: "Ana Pérez",
    templateId: "t2",
    templateName: "Noche",
    group: "Noche",
    date: "2026-11-10",
    intervals: [{ start: "22:00", end: "06:00", overnight: true }],
    workMinutes: 480,
    status: "BORRADOR",
    source: "AUTOMATICA",
  },
  {
    id: "a3",
    employeeId: "e2",
    employeeName: "Luis Gómez",
    templateId: "t1",
    templateName: "Mañana",
    group: "Mañana",
    date: "2026-11-11",
    intervals: [{ start: "08:00", end: "16:00" }],
    workMinutes: 480,
    status: "CANCELADO",
    source: "MANUAL",
  },
];

const availabilityEvents = [
  {
    id: "v1",
    employeeId: "e1",
    employeeName: "Ana Pérez",
    type: "Vacaciones",
    startDate: "2026-11-10",
    endDate: "2026-11-11",
    status: "APROBADA",
    description: "Viaje",
  },
  {
    id: "v2",
    employeeId: "e2",
    employeeName: "Luis Gómez",
    type: "Permiso",
    startDate: "2026-11-12",
    endDate: "2026-11-12",
    status: "PENDIENTE",
    description: "",
  },
];

test("la hoja de planeación ordena turnos y traduce estados", () => {
  const sheet = buildAssignmentsSheet(assignments, employees);
  assert.equal(sheet.name, "Planeación");
  assert.equal(sheet.rows.length, 3);
  assert.equal(sheet.rows[0][0], "2026-11-09");
  assert.equal(sheet.rows[0][2], "Ana Pérez");
  assert.equal(sheet.rows[0][3], "12345678-9");
  assert.equal(sheet.rows[1][8], "Borrador");
  assert.equal(sheet.rows[2][8], "Cancelado");
  assert.equal(sheet.rows[0][6], "08:00–16:00");
});

test("la hoja de ausencias incluye tipo, período y estado", () => {
  const sheet = buildAbsencesSheet(availabilityEvents, employees);
  assert.equal(sheet.rows.length, 2);
  assert.deepEqual(sheet.rows[0].slice(0, 5), [
    "Ana Pérez",
    "12345678-9",
    "Vacaciones",
    "2026-11-10",
    "2026-11-11",
  ]);
  assert.equal(sheet.rows[0][5], 2);
  assert.equal(sheet.rows[0][7], "APROBADA");
});

test("la hoja de colaboradores refleja estado y datos de contacto", () => {
  const sheet = buildEmployeesSheet(employees);
  assert.equal(sheet.rows.length, 2);
  assert.equal(sheet.rows[0][0], "Ana Pérez");
  assert.equal(sheet.rows[0][1], "12345678-9");
  assert.equal(sheet.rows[0][4], "Activo");
});

test("el reporte excluye turnos en conflicto con ausencias y los reporta", () => {
  const report = buildPlanningReport({
    employees,
    assignments,
    availabilityEvents,
    templates: [],
    settings: { maxWeeklyHours: 42 },
    from: "2026-11-09",
    to: "2026-11-15",
  });
  assert.equal(report.days, 7);
  // El turno nocturno de Ana del 11-10 cae en vacaciones aprobadas: no cuenta.
  assert.equal(report.totals.assignments, 1);
  assert.equal(report.totals.hours, 8);
  assert.equal(report.totals.nights, 0);
  assert.equal(report.totals.conflicts, 1);
  assert.equal(report.totals.absences, 2);
  assert.equal(report.totals.approvedAbsences, 1);
  assert.equal(report.totals.pendingAbsences, 1);
  assert.equal(report.totals.employees, 2);
  const ana = report.perEmployee.find((employee) => employee.employeeId === "e1");
  assert.equal(ana.assignments, 1);
  assert.equal(ana.hours, 8);
  assert.equal(ana.nights, 0);
  assert.equal(ana.absenceDays, 2);
  assert.equal(report.daily.length, 7);
  assert.equal(report.daily[1].date, "2026-11-10");
  assert.equal(report.daily[1].night, 0);
  assert.equal(report.conflicts.length, 1);
  assert.equal(report.conflicts[0].assignmentId, "a2");
  assert.ok(
    report.warnings.some((warning) => /Vacaciones aprobada/.test(warning)),
  );
});

test("el reporte detecta exceso semanal aunque el período no inicie en lunes", () => {
  const longShift = (date) => ({
    id: `long-${date}`,
    employeeId: "e1",
    employeeName: "Ana Pérez",
    templateId: "t1",
    templateName: "Mañana",
    group: "Mañana",
    date,
    intervals: [{ start: "08:00", end: "18:00" }],
    workMinutes: 600,
    status: "PUBLICADO",
    source: "MANUAL",
  });
  const weekAssignments = [
    "2026-11-16",
    "2026-11-17",
    "2026-11-18",
    "2026-11-19",
    "2026-11-20",
  ].map(longShift);
  const report = buildPlanningReport({
    employees: [employees[0]],
    assignments: weekAssignments,
    availabilityEvents: [],
    settings: { maxWeeklyHours: 42 },
    from: "2026-11-18",
    to: "2026-11-20",
  });
  // Las horas del período siguen siendo solo las de miércoles a viernes.
  assert.equal(report.totals.hours, 30);
  // Pero el exceso semanal se calcula con la semana completa (50 h > 42 h).
  const ana = report.perEmployee.find((employee) => employee.employeeId === "e1");
  assert.deepEqual(ana.overtimeWeeks, [
    { weekStart: "2026-11-16", hours: 50 },
  ]);
  assert.ok(report.warnings.some((warning) => /50 h/.test(warning)));
});

test("el reporte mensual usa la plantilla y conserva la matriz semanal", async () => {
  const db = {
    planningRuns: [{
      status: "PUBLICADO",
      startDate: "2026-11-01",
      endDate: "2026-11-30",
    }],
    employees,
    assignments: [
      {
        id: "m1",
        employeeId: "e1",
        employeeName: "Ana Pérez",
        templateId: "t1",
        templateName: "Mañana",
        group: "Mañana",
        date: "2026-11-02",
        intervals: [{ start: "08:00", end: "16:00" }],
        workMinutes: 480,
        status: "PUBLICADO",
        source: "MANUAL",
      },
      {
        id: "m2",
        employeeId: "e2",
        employeeName: "Luis Gómez",
        templateId: "t2",
        templateName: "Tarde",
        group: "Tarde",
        date: "2026-11-04",
        intervals: [{ start: "14:00", end: "22:00" }],
        workMinutes: 480,
        status: "PUBLICADO",
        source: "AUTOMATICA",
      },
    ],
    templates: [
      { id: "t1", name: "Mañana", group: "Mañana", sourceIds: { 1: 197 } },
      { id: "t2", name: "Tarde", group: "Tarde", sourceIds: { 3: 573 } },
    ],
    settings: {},
  };

  const monthly = buildMonthlySheets(db, 1);
  assert.equal(monthly.sheets.length, 1);
  const sheet = monthly.sheets[0];
  assert.match(sheet.name, /Programacion noviembre 2026/i);
  const anaRow = sheet.rows.find(
    (row) => Array.isArray(row) && row[0]?.value === "Ana Pérez" && ["08:00-16:00", "8:00-16:00"].includes(row[2]?.value),
  );
  assert.ok(anaRow);
  assert.equal(anaRow.length, 16);
  assert.equal(anaRow[1]?.value, "12345678-9");
  assert.equal(anaRow[3]?.value, 197);
  const workbook = await buildMonthlyWorkbook(monthly.sheets, db);
  assert.ok(Buffer.isBuffer(workbook));
  assert.equal(workbook.subarray(0, 2).toString("utf8"), "PK");
  const zip = await JSZip.loadAsync(workbook);
  const worksheetXml = await zip.file("xl/worksheets/sheet1.xml").async("string");
  const sheetProperties = worksheetXml.match(
    /<sheetPr\b[^>]*>([\s\S]*?)<\/sheetPr>/,
  )?.[1];
  assert.ok(sheetProperties);
  assert.ok(
    sheetProperties.indexOf("<outlinePr") <
      sheetProperties.indexOf("<pageSetUpPr"),
  );
  assert.doesNotMatch(worksheetXml, /4294967295/);
  const exported = new ExcelJS.Workbook();
  await exported.xlsx.load(workbook);
  assert.deepEqual(
    exported.worksheets.map((sheet) => sheet.name),
    ["Programación noviembre 2026", "Notas"],
  );
  const monthlySheet = exported.getWorksheet("Programación noviembre 2026");
  const expectedRows = monthly.sheets[0].rows.filter((row) => row.length).length - 2;
  assert.equal(monthlySheet.rowCount, expectedRows);
  assert.equal(monthlySheet.getCell("A1").value, "SEMANA 1: 26/10/2026 - 01/11/2026");
  assert.equal(monthlySheet.getCell("G6").value, "Miércoles\n04/11");
  assert.equal(monthlySheet.getCell("B3").value, "12345678-9");
  assert.equal(monthlySheet.getCell("C3").value, "");
  assert.equal(monthlySheet.getCell("C7").value, "8:00-16:00");
  assert.equal(monthlySheet.getCell("D7").value, 197);
  const morningColor = monthlySheet.getCell("C7").fill.fgColor.argb;
  const afternoonColor = monthlySheet.getCell("G8").fill.fgColor.argb;
  assert.equal(monthlySheet.getCell("D7").fill.fgColor.argb, morningColor);
  assert.equal(monthlySheet.getCell("H8").fill.fgColor.argb, afternoonColor);
  assert.notEqual(morningColor, afternoonColor);
  assert.ok(monthlySheet.model.merges.includes("A1:P1"));
  assert.equal(exported.getWorksheet("Notas").getCell("B5").value, "2 colaboradores");
});

test("el reporte mensual omite semanas completamente fuera del rango del borrador", () => {
  const monthly = buildMonthlySheets({
    planningRuns: [{
      status: "BORRADOR",
      startDate: "2027-01-11",
      endDate: "2027-01-17",
    }],
    employees: [employees[0]],
    assignments: [],
    templates: [],
    settings: {},
  }, 1);
  const weekTitles = monthly.sheets[0].rows
    .map((row) => row[0]?.value)
    .filter((value) => typeof value === "string" && value.startsWith("Semana "));

  assert.deepEqual(weekTitles, ["Semana 1: 11/01/2027 - 17/01/2027"]);
});

test("el reporte de tres meses incluye todo el personal en hojas de plantilla separadas", async () => {
  const manyEmployees = Array.from({ length: 12 }, (_, index) => ({
    ...employees[0],
    id: `e${index + 1}`,
    name: `Colaborador ${index + 1}`,
    document: `DOC-${index + 1}`,
  }));
  const db = {
    planningRuns: [{
      status: "BORRADOR",
      startDate: "2026-11-01",
      endDate: "2027-01-31",
    }],
    employees: manyEmployees,
    assignments: [{
      id: "last-employee-shift",
      employeeId: "e12",
      employeeName: "Colaborador 12",
      templateId: "turno-12",
      templateName: "Mañana",
      date: "2026-11-02",
      intervals: [{ start: "08:00", end: "16:00" }],
      workMinutes: 480,
      status: "BORRADOR",
    }],
    templates: [{ id: "turno-12", sourceIds: { 1: 552 } }],
    settings: {},
  };
  const monthly = buildMonthlySheets(db, 3);
  const buffer = await buildMonthlyWorkbook(monthly.sheets, db);
  const exported = new ExcelJS.Workbook();
  await exported.xlsx.load(buffer);

  assert.equal(monthly.sheets.length, 3);
  assert.deepEqual(
    exported.worksheets.map((sheet) => sheet.name),
    [
      "Programación noviembre 2026",
      "Programación diciembre 2026",
      "Programación enero 2027",
      "Notas",
    ],
  );
  const november = exported.getWorksheet("Programación noviembre 2026");
  assert.equal(november.getCell("A14").value, "Colaborador 12");
  assert.equal(november.getCell("B14").value, "DOC-12");
  assert.equal(november.getCell("C28").value, "8:00-16:00");
  assert.equal(november.getCell("D28").value, 552);
  assert.equal(november.getCell("P2").value, "ID");
  assert.equal(november.pageSetup.fitToWidth, 1);
});

test("los libros de exportación conservan los acentos en XLSX", async () => {
  const report = buildPlanningReport({
    employees,
    assignments,
    availabilityEvents,
    settings: { maxWeeklyHours: 42 },
    from: "2026-11-09",
    to: "2026-11-15",
  });
  const workbooks = [
    buildAbsencesWorkbook({ availabilityEvents, employees }),
    buildEmployeeWorkbook({
      employee: employees[0],
      assignments: assignments.filter((assignment) => assignment.employeeId === "e1"),
      availabilityEvents,
    }),
    buildReportWorkbook({
      report,
      employees,
      assignments,
      availabilityEvents,
      templates: [],
      from: report.from,
      to: report.to,
    }),
  ];
  for (const workbook of workbooks) {
    assert.ok(Buffer.isBuffer(workbook));
    assert.equal(workbook.subarray(0, 2).toString("utf8"), "PK");
  }
  const exportedReport = new ExcelJS.Workbook();
  await exportedReport.xlsx.load(workbooks[2]);
  const reportLabels = exportedReport.worksheets.flatMap((sheet) => {
    const values = [];
    sheet.eachRow((row) =>
      row.eachCell((cell) => values.push(cell.value)),
    );
    return values;
  });
  assert.ok(reportLabels.includes("Distribución por colaborador"));
  assert.ok(reportLabels.includes("Días ausencia"));
  assert.ok(reportLabels.includes("Período"));
  assert.match(
    workbooks[1].toString("utf8"),
    /Turnos de Ana Pérez|Turnos de Ana P/,
  );
});

test("la matriz mensual usa CC, IDs por día y -1 en descansos y ausencias aprobadas", async () => {
  const inactiveEmployee = {
    ...employees[1],
    id: "e3",
    name: "Colaborador inactivo",
    document: "DOC-3",
    active: false,
  };
  const matrixDb = {
    employees: [...employees, inactiveEmployee],
    assignments: [
      {
        ...assignments[0],
        id: "matrix-1",
        employeeId: "e1",
        date: "2026-11-02",
        templateId: "t1",
        templateName: "Mañana",
        status: "PUBLICADO",
      },
      {
        ...assignments[1],
        id: "matrix-2",
        employeeId: "e2",
        date: "2026-11-03",
        templateId: "t2",
        templateName: "Tarde",
        status: "PUBLICADO",
      },
      {
        ...assignments[0],
        id: "matrix-3",
        employeeId: "e1",
        date: "2026-11-04",
        templateId: "t1",
        templateName: "Mañana",
        status: "PUBLICADO",
      },
      {
        ...assignments[0],
        id: "matrix-4",
        employeeId: "e2",
        date: "2026-11-06",
        templateId: "t2",
        templateName: "Tarde",
        status: "PUBLICADO",
      },
    ],
    availabilityEvents: [
      {
        id: "matrix-absence",
        employeeId: "e1",
        type: "Vacaciones",
        startDate: "2026-11-04",
        endDate: "2026-11-05",
        status: "APROBADA",
      },
      {
        id: "matrix-pending",
        employeeId: "e2",
        type: "Permiso",
        startDate: "2026-11-06",
        endDate: "2026-11-06",
        status: "PENDIENTE",
      },
    ],
    templates: [
      { id: "t1", name: "Mañana", sourceIds: { 1: 197 } },
      { id: "t2", name: "Tarde", sourceIds: { 0: 620, 2: 620, 5: 620 } },
    ],
    from: "2026-11-01",
    to: "2026-11-30",
  };

  const { sheets } = buildMonthlyMatrixSheets(matrixDb);
  assert.equal(sheets.length, 1);
  const sheet = sheets[0];
  assert.equal(sheet.rows[1][0].value, "CC");
  assert.equal(sheet.rows[1][1].value, 1);
  assert.equal(sheet.rows[1][31].value, 31);
  assert.equal(sheet.rows[2][0].value, "12345678-9");
  assert.equal(sheet.rows[2][1].value, -1);
  assert.equal(sheet.rows[2][2].value, 197);
  assert.equal(sheet.rows[2][4].value, -1);
  assert.equal(sheet.rows[2][5].value, -1);
  assert.equal(sheet.rows[2][31].value, "");
  assert.equal(sheet.rows[3][3].value, 620);
  assert.equal(sheet.rows[3][6].value, 620);
  assert.equal(sheet.rows[4][0].value, "DOC-3");
  assert.equal(sheet.rows[4].length, 32);

  const workbook = buildMonthlyMatrixWorkbook(matrixDb);
  const exported = new ExcelJS.Workbook();
  await exported.xlsx.load(workbook);
  const matrixSheet = exported.getWorksheet("Matriz noviembre 2026");
  assert.equal(matrixSheet.getCell("B2").value, 1);
  assert.equal(matrixSheet.getCell("AF2").value, 31);
  assert.equal(matrixSheet.getCell("A3").value, "12345678-9");
  assert.equal(matrixSheet.getCell("B3").value, -1);
  assert.equal(matrixSheet.getCell("C3").value, 197);
  assert.equal(matrixSheet.getCell("E3").value, -1);
  assert.equal(matrixSheet.getCell("D4").value, 620);
  assert.equal(matrixSheet.getCell("A5").value, "DOC-3");
});

test("el detalle semanal muestra -1 y conserva la etiqueta en ausencias aprobadas", () => {
  const sheet = buildWeeklyDetailSheet({
    employees: [employees[0]],
    assignments: [
      {
        ...assignments[0],
        id: "weekly-1",
        employeeId: "e1",
        date: "2026-11-10",
        templateId: "t1",
        templateName: "Mañana",
        status: "PUBLICADO",
      },
    ],
    availabilityEvents: [
      {
        id: "weekly-absence",
        employeeId: "e1",
        type: "Vacaciones",
        startDate: "2026-11-09",
        endDate: "2026-11-10",
        status: "APROBADA",
      },
    ],
    templates: [{ id: "t1", name: "Mañana", sourceIds: { 1: 197, 2: 620 } }],
    from: "2026-11-09",
    to: "2026-11-15",
  });
  const anaRow = sheet.rows.find(
    (row) => Array.isArray(row) && row[0]?.value === "Ana Pérez",
  );
  assert.equal(anaRow[1].value, -1);
  assert.equal(anaRow[2].value, "Vacaciones");
  assert.equal(anaRow[3].value, -1);
  assert.equal(anaRow[4].value, "Vacaciones");
});

test("el detalle semanal de ausencia completa usa -1 en la columna ID", () => {
  const sheet = buildWeeklyDetailSheet({
    employees: [employees[0]],
    assignments: [],
    availabilityEvents: [
      {
        id: "weekly-full",
        employeeId: "e1",
        type: "Vacaciones",
        startDate: "2026-11-09",
        endDate: "2026-11-15",
        status: "APROBADA",
      },
    ],
    templates: [],
    from: "2026-11-09",
    to: "2026-11-15",
  });
  const anaRow = sheet.rows.find(
    (row) => Array.isArray(row) && row[0]?.value === "Ana Pérez",
  );
  assert.equal(anaRow[1].value, -1);
  assert.equal(anaRow[2].value, "VACACIONES");
  assert.ok(sheet.merges.some((merge) => /^C\d+:O\d+$/.test(merge)));
});

test("el reporte mensual marca con -1 las ausencias aprobadas", () => {
  const monthly = buildMonthlySheets({
    planningRuns: [{
      status: "PUBLICADO",
      startDate: "2026-11-01",
      endDate: "2026-11-30",
    }],
    employees: [employees[0]],
    assignments: [
      {
        ...assignments[0],
        id: "monthly-absence",
        employeeId: "e1",
        date: "2026-11-10",
        templateId: "t1",
        templateName: "Mañana",
        status: "PUBLICADO",
      },
    ],
    availabilityEvents: [
      {
        id: "monthly-absence-event",
        employeeId: "e1",
        type: "Vacaciones",
        startDate: "2026-11-10",
        endDate: "2026-11-11",
        status: "APROBADA",
      },
    ],
    templates: [{ id: "t1", name: "Mañana", sourceIds: { 1: 197 } }],
    settings: {},
  }, 1);
  const rows = monthly.sheets[0].rows;
  const absenceRow = rows.find(
    (row) =>
      Array.isArray(row) &&
      row[0]?.value === "Ana Pérez" &&
      row.some((cell) => cell?.value === "VACACIONES"),
  );
  assert.ok(absenceRow);
  const absenceIndex = absenceRow.findIndex(
    (cell) => cell?.value === "VACACIONES",
  );
  assert.equal(absenceRow[absenceIndex + 1].value, -1);
});

test("el reporte mensual acepta una generación en estado MIXTO", () => {
  const monthly = buildMonthlySheets({
    planningRuns: [{
      id: "run-mix",
      status: "MIXTO",
      startDate: "2027-06-01",
      endDate: "2027-06-30",
    }],
    employees: [employees[0]],
    assignments: [{
      id: "mix-1",
      employeeId: "e1",
      date: "2027-06-02",
      status: "PUBLICADO",
      planningRunId: "run-mix",
      intervals: [{ start: "08:00", end: "16:00" }],
    }],
    templates: [{ id: "t1", name: "Mañana", sourceIds: { 1: 197 } }],
    settings: {},
  }, 1);
  assert.equal(monthly.error, undefined);
  assert.equal(monthly.sheets.length, 1);
});

test("los meses disponibles salen de la última generación publicada", () => {
  const result = getPublishedRunMonths({
    planningRuns: [
      {
        id: "old",
        status: "PUBLICADO",
        startDate: "2026-10-01",
        endDate: "2026-10-31",
      },
      {
        id: "new-draft",
        status: "BORRADOR",
        startDate: "2026-06-01",
        endDate: "2026-06-30",
      },
      {
        id: "published",
        status: "PUBLICADO",
        startDate: "2027-01-01",
        endDate: "2027-03-31",
      },
      {
        id: "mixed",
        status: "MIXTO",
        startDate: "2027-04-01",
        endDate: "2027-04-30",
      },
    ],
    assignments: [
      { id: "a1", planningRunId: "old", status: "PUBLICADO" },
      { id: "a2", planningRunId: "new-draft", status: "BORRADOR" },
      { id: "a3", planningRunId: "published", status: "PUBLICADO" },
      { id: "a4", planningRunId: "mixed", status: "PUBLICADO" },
      { id: "a5", planningRunId: "mixed", status: "BORRADOR" },
    ],
  });

  assert.equal(result.run.id, "mixed");
  assert.deepEqual(
    result.months.map((month) => month.key),
    ["2027-04"],
  );
  assert.deepEqual(
    result.months.map((month) => month.label),
    ["Abril 2027"],
  );
  assert.deepEqual(result.months[0], {
    key: "2027-04",
    label: "Abril 2027",
    from: "2027-04-01",
    to: "2027-04-30",
  });
  assert.deepEqual(result.all, { from: "2027-04-01", to: "2027-04-30" });
});

test("los meses de una generación pueden cruzar año", () => {
  assert.deepEqual(getMonthKeysInRange("2026-11-15", "2027-01-10"), [
    "2026-11",
    "2026-12",
    "2027-01",
  ]);
  const result = getPublishedRunMonths({
    planningRuns: [
      {
        id: "cross-year",
        status: "PUBLICADA",
        startDate: "2026-11-15",
        endDate: "2027-01-10",
      },
    ],
    assignments: [
      { id: "a1", planningRunId: "cross-year", status: "PUBLICADO" },
    ],
  });
  assert.deepEqual(
    result.months.map((month) => month.label),
    ["Noviembre 2026", "Diciembre 2026", "Enero 2027"],
  );
  assert.deepEqual(result.all, { from: "2026-11-01", to: "2027-01-31" });
});

test("sin generación publicada no hay meses para elegir", () => {
  assert.deepEqual(
    getPublishedRunMonths({
      planningRuns: [
        {
          id: "draft",
          status: "BORRADOR",
          startDate: "2027-01-01",
          endDate: "2027-03-31",
        },
      ],
      assignments: [{ id: "a1", planningRunId: "draft", status: "BORRADOR" }],
    }),
    { run: null, months: [], all: null },
  );
});

test("los meses usan el estado derivado aunque el status guardado esté desactualizado", () => {
  const result = getPublishedRunMonths({
    planningRuns: [
      {
        id: "stale",
        status: "BORRADOR",
        startDate: "2027-05-01",
        endDate: "2027-05-31",
      },
      {
        id: "partial",
        status: "PUBLICADO",
        startDate: "2027-06-01",
        endDate: "2027-06-30",
      },
    ],
    assignments: [
      { id: "a1", planningRunId: "stale", status: "PUBLICADO" },
      { id: "a2", planningRunId: "partial", status: "PUBLICADO" },
      { id: "a3", planningRunId: "partial", status: "BORRADOR" },
    ],
  });

  assert.equal(result.run.id, "partial");
  assert.deepEqual(
    result.months.map((month) => month.key),
    ["2027-06"],
  );
});

test("summarizePlanningRun marca MIXTO solo con publicados y borradores de la corrida", () => {
  const summary = summarizePlanningRun({ id: "r" }, [
    { id: "a", planningRunId: "r", status: "PUBLICADO" },
    { id: "b", planningRunId: "r", status: "BORRADOR" },
  ]);
  assert.equal(summary.status, "MIXTO");
  assert.deepEqual([summary.counts.published, summary.counts.drafts], [1, 1]);
});

test("summarizePlanningRun ignora asignaciones de otras corridas", () => {
  const summary = summarizePlanningRun({ id: "r" }, [
    { id: "a", planningRunId: "r", status: "PUBLICADO" },
    { id: "x", planningRunId: "otra", status: "BORRADOR" },
  ]);
  assert.equal(summary.status, "PUBLICADO");
  assert.equal(summary.counts.drafts, 0);
});
