import test from "node:test";
import assert from "node:assert/strict";
import {
  formatWeeklyScheduleText,
  buildWeeklyDirectorySheet,
  buildWeeklyDirectoryWorkbook,
  buildWeeklyDirectoryWorkbookForRange,
  buildWeeklyDirectoryFilename,
  buildWeeklyDirectoryTemplateWorkbook,
  buildPublishedWeeklyDirectoryWorkbook,
} from "../../src/legacy/directorioSemanal.js";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { SHIFT_TEMPLATES } from "../../src/legacy/turnos.js";
import { buildIntervals, addDaysISO, getDayOfWeek } from "../../src/legacy/horario.js";

const templateById = (id) => SHIFT_TEMPLATES.find((t) => t.id === id);

const intervalsByDayFromTemplate = (template) => {
  const byDay = {};
  for (const day of [0, 1, 2, 3, 4, 5, 6])
    byDay[day] = (template.days[day] || []).map(([start, end]) => ({
      start,
      end: end.replace("+1", ""),
      overnight: end.includes("+1"),
    }));
  return byDay;
};

const assignmentsForWeek = (employeeId, template, weekStart) => {
  const result = [];
  for (let offset = 0; offset < 7; offset++) {
    const date = addDaysISO(weekStart, offset);
    if (!template.days[getDayOfWeek(date)]) continue;
    result.push({
      employeeId,
      date,
      templateId: template.id,
      group: template.group,
      status: "PUBLICADO",
      intervals: buildIntervals(template, date),
    });
  }
  return result;
};

test("formatWeeklyScheduleText reproduce los horarios de la referencia", () => {
  assert.equal(
    formatWeeklyScheduleText(intervalsByDayFromTemplate(templateById("manana-1"))),
    "Lunes de 6:00 am a 12:00 m y de 1:00 pm a 3:00 pm - Martes a Viernes de 6:00 am a 12:00 m y de 1:00 pm a 2:30 pm - Sábado 6:00 am a 10:00 am",
  );
  assert.equal(
    formatWeeklyScheduleText(intervalsByDayFromTemplate(templateById("manana-2"))),
    "Lunes de 7:30 am a 1:00 pm y de 2:00 pm a 4:30 pm - Martes a Viernes de 7:30 am a 1:00 pm y de 2:00 pm a 4:00 pm - Sábado 7:30 am a 11:30 am",
  );
  assert.equal(
    formatWeeklyScheduleText(intervalsByDayFromTemplate(templateById("tarde"))),
    "Lunes de 1:00 pm a 6:00 pm y de 7:00 pm a 10:00 pm - Martes a Viernes de 1:00 pm a 6:00 pm y de 7:00 pm a 9:30 pm - Sábado 5:00 pm a 9:00 pm",
  );
  assert.equal(
    formatWeeklyScheduleText(intervalsByDayFromTemplate(templateById("sin-sabado"))),
    "Lunes de 7:30 am a 1:00 pm y de 2:00 pm a 4:30 pm - Martes a Viernes de 7:30 am a 1:00 pm y de 2:00 pm a 4:00 pm",
  );
});

test("formatWeeklyScheduleText maneja semana vacía y jornada nocturna", () => {
  assert.equal(formatWeeklyScheduleText({}), "");
  const night = formatWeeklyScheduleText(
    intervalsByDayFromTemplate(templateById("noche")),
  );
  assert.match(night, /9:00 pm a 6:00 am del día siguiente/);
});

const employees = [
  {
    id: "e1",
    name: "Colaborador Uno",
    firstName: "Colaborador",
    lastName: "Uno",
    area: "Soporte General",
    phone: "+1-202-555-0101",
    email: "colaborador.uno@example.com",
    active: true,
  },
  {
    id: "e2",
    name: "Colaborador Dos",
    area: "Soporte General",
    phone: "+1-202-555-0102",
    email: "colaborador.dos@example.com",
    active: true,
  },
  { id: "e3", name: "Inactivo Demo", active: false },
];

const settings = {
  directoryHeader: "PERSONAL DE SISTEMAS SOPORTE TECNICO NACIONAL",
  directoryCompany: "Empresa de prueba",
  directoryContract: "Contrato de prueba",
  directoryAfterHoursEnabled: true,
  directoryAfterHoursLabel: "Línea única de soporte horas no hábiles",
  directoryAfterHoursPhone: "+1-202-555-0100",
  directoryAfterHoursSchedule: "Lunes a viernes de 6:00 pm hasta las 6:00 am del día siguiente - sábado a partir de la 1:00 pm - domingos y festivos",
};

const buildSheet = (overrides = {}) =>
  buildWeeklyDirectorySheet({
    employees,
    assignments: [
      ...assignmentsForWeek("e1", templateById("sin-sabado"), "2026-11-09"),
      ...assignmentsForWeek("e2", templateById("manana-1"), "2026-11-09"),
    ],
    settings,
    from: "2026-11-09",
    ...overrides,
  });

test("buildWeeklyDirectorySheet arma la hoja HORARIOS de lunes a domingo", () => {
  const sheet = buildSheet();
  assert.equal(sheet.name, "HORARIOS");
  assert.equal(sheet.mode, "raw");
  assert.equal(sheet.weekStart, "2026-11-09");
  assert.equal(sheet.weekEnd, "2026-11-15");
  assert.match(sheet.rows[0][0].value, /SEMANA DEL 09 AL 15 DE NOVIEMBRE DEL 2026/);
  assert.match(sheet.rows[0][0].value, /Empresa de prueba - CONTRATO Contrato de prueba/);
  assert.equal(sheet.rows[1][0].value, "Nombres");
  assert.equal(sheet.rows[1][6].value, "Horario De atención");
  assert.ok(sheet.merges.includes("A1:G1"));
  assert.ok(sheet.merges.includes("D2:E2"));
});

test("buildWeeklyDirectorySheet incluye todos los compañeros (activos e inactivos) y usa nombre/apellido", () => {
  const sheet = buildSheet();
  // título + encabezado + horas no hábiles + 3 compañeros = 6 filas
  assert.equal(sheet.rows.length, 6);
  const edison = sheet.rows[3];
  assert.equal(edison[0].value, "Colaborador");
  assert.equal(edison[1].value, "Uno");
  assert.equal(edison[3].value, "+1-202-555-0101");
  assert.equal(edison[5].value, "colaborador.uno@example.com");
  assert.match(edison[6].value, /Lunes de 7:30 am/);
  // Sin firstName/lastName explícitos se divide el nombre completo.
  const julian = sheet.rows[4];
  assert.equal(julian[0].value, "Colaborador");
  assert.equal(julian[1].value, "Dos");
  // Inactivo también se incluye.
  const inactive = sheet.rows[5];
  assert.equal(inactive[0].value, "Inactivo");
  assert.equal(inactive[1].value, "Demo");
});

test("buildWeeklyDirectorySheet respeta la línea de horas no hábiles configurable", () => {
  const enabled = buildSheet();
  assert.equal(
    enabled.rows[2][0].value,
    "Línea única de soporte horas no hábiles",
  );
  assert.equal(enabled.rows[2][3].value, "+1-202-555-0100");
  assert.equal(
    enabled.rows[2][5].value,
    "Lunes a viernes de 6:00 pm hasta las 6:00 am del día siguiente - sábado a partir de la 1:00 pm - domingos y festivos",
  );
  assert.ok(enabled.merges.includes("A3:C3"));
  const disabled = buildSheet({
    settings: { ...settings, directoryAfterHoursEnabled: false },
  });
  assert.equal(disabled.rows.length, 5);
  assert.ok(!disabled.merges.includes("A3:C3"));
});

test("corrige acentos dañados conocidos en el horario de horas no hábiles", () => {
  const sheet = buildSheet({
    settings: {
      ...settings,
      directoryAfterHoursSchedule:
        "Lunes a Viernes hasta las 6:00 am del d?a siguiente - S?bados desde la 1:00 pm",
    },
  });
  assert.equal(
    sheet.rows[2][5].value,
    "Lunes a Viernes hasta las 6:00 am del día siguiente - Sábados desde la 1:00 pm",
  );
});

test("buildWeeklyDirectorySheet normaliza cualquier día a su semana laboral", () => {
  const sheet = buildSheet({ from: "2026-11-12" });
  assert.equal(sheet.weekStart, "2026-11-09");
  assert.equal(sheet.weekEnd, "2026-11-15");
});

test("el reporte semanal no muestra los horarios nocturnos", () => {
  const sheet = buildWeeklyDirectorySheet({
    employees,
    assignments: assignmentsForWeek("e1", templateById("noche"), "2026-11-09"),
    settings,
    from: "2026-11-09",
  });
  const schedule = sheet.rows[3][6].value;
  assert.equal(schedule, "Sin turnos publicados");
  assert.ok(!schedule.includes("9:00 pm"));
});

test("el directorio publicado omite a quien solo tiene turno nocturno", async () => {
  const { buffer } = await buildPublishedWeeklyDirectoryWorkbook({
    employees: employees.slice(0, 2),
    assignments: [
      ...assignmentsForWeek("e1", templateById("noche"), "2026-11-09"),
      ...assignmentsForWeek("e2", templateById("manana-2"), "2026-11-09"),
    ],
    settings,
    from: "2026-11-09",
  });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const worksheet = workbook.getWorksheet("HORARIOS");

  assert.equal(worksheet.getCell("A4").value, "Colaborador");
  assert.equal(worksheet.getCell("B4").value, "Dos");
  assert.match(worksheet.getCell("G4").value, /7:30 am/);
  assert.ok(!worksheet.getCell("G4").value.includes("9:00 pm"));
});

test("conserva los turnos diurnos y omite la noche del mismo colaborador", async () => {
  const { buffer } = await buildPublishedWeeklyDirectoryWorkbook({
    employees: [employees[0]],
    assignments: [
      ...assignmentsForWeek("e1", templateById("noche"), "2026-11-09"),
      ...assignmentsForWeek("e1", templateById("manana-2"), "2026-11-09"),
    ],
    settings,
    from: "2026-11-09",
  });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const worksheet = workbook.getWorksheet("HORARIOS");

  assert.equal(worksheet.getCell("A4").value, "Colaborador");
  assert.match(worksheet.getCell("G4").value, /7:30 am/);
  assert.ok(!worksheet.getCell("G4").value.includes("9:00 pm"));
});

test("buildWeeklyDirectoryWorkbook genera un ZIP XLSX válido con datos a 11 pt", async () => {
  const { buffer, weekStart, weekEnd } = buildWeeklyDirectoryWorkbook({
    employees,
    assignments: assignmentsForWeek("e1", templateById("manana-2"), "2026-11-09"),
    settings,
    from: "2026-11-09",
  });
  assert.ok(Buffer.isBuffer(buffer));
  assert.equal(buffer[0], 0x50);
  assert.equal(buffer[1], 0x4b);
  assert.equal(weekStart, "2026-11-09");
  assert.equal(weekEnd, "2026-11-15");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const worksheet = workbook.getWorksheet("HORARIOS");
  assert.deepEqual(
    ["A4", "B4", "C4", "D4", "F4", "G4", "H4"].map(
      (address) => worksheet.getCell(address).font.size,
    ),
    Array(7).fill(11),
  );
});

test("la exportación conserva la plantilla y usa el nombre solicitado", async () => {
  const { buffer, weekStart, weekEnd } =
    await buildWeeklyDirectoryTemplateWorkbook({
      employees: employees.slice(0, 1),
      settings,
      from: "2026-11-09",
    });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const worksheet = workbook.getWorksheet("HORARIOS");

  assert.deepEqual(workbook.worksheets.map((sheet) => sheet.name), ["HORARIOS"]);
  assert.equal(worksheet.getImages().length, 4);
  assert.deepEqual(
    worksheet.columns.map((column) => column.width),
    [17, 18, 33, 25, 19, 23, 100, 57],
  );
  assert.deepEqual(
    [1, 2, 3, 4].map((rowNumber) => worksheet.getRow(rowNumber).height),
    [18, 30, 65, 33],
  );
  assert.deepEqual(
    worksheet.getImages().map(({ range }) => Math.floor(range.tl.row)),
    [2, 2, 3, 3],
  );
  assert.deepEqual(
    worksheet.getImages().map(({ range }) => [
      range.tl.nativeCol,
      range.tl.nativeColOff,
      range.tl.nativeRow,
      range.tl.nativeRowOff,
    ]),
    [
      [4, 142875, 2, 238125],
      [4, 609599, 2, 285750],
      [4, 133351, 3, 38099],
      [4, 628650, 3, 57150],
    ],
  );
  const zip = await JSZip.loadAsync(buffer);
  const themeXml = await zip.file("xl/theme/theme1.xml")?.async("string");
  assert.ok(themeXml);
  assert.match(themeXml, /<a:theme\b/);
  const workbookRels = await zip
    .file("xl/_rels/workbook.xml.rels")
    .async("string");
  assert.match(workbookRels, /Target="theme\/theme1\.xml"/);
  const drawingXml = await zip.file("xl/drawings/drawing1.xml").async("string");
  assert.match(drawingXml, /<xdr:pic>/);
  assert.doesNotMatch(
    drawingXml,
    /a16:creationId|<a:extLst|<a:ext cx="0" cy="0"|<xdr:oneCellAnchor[^>]*editAs/,
  );
  assert.equal(
    (drawingXml.match(/<a:ext cx="314325" cy="314325"\/>/g) || []).length,
    2,
  );
  assert.equal(
    (drawingXml.match(/<a:ext cx="425223" cy="238125"\/>/g) || []).length,
    2,
  );
  assert.match(worksheet.getCell("A1").value, /SEMANA DEL 09 AL 15 DE NOVIEMBRE DEL 2026/);
  assert.equal(worksheet.getCell("A2").value, "Nombres");
  assert.equal(worksheet.getCell("A3").value, settings.directoryAfterHoursLabel);
  assert.equal(worksheet.getCell("D3").value, settings.directoryAfterHoursPhone);
  assert.equal(
    worksheet.getCell("F3").value,
    settings.directoryAfterHoursSchedule,
  );
  assert.equal(worksheet.getCell("A4").value, "Colaborador");
  assert.deepEqual(
    ["A4", "B4", "C4", "D4", "E4", "F4", "G4", "H4"].map(
      (address) => worksheet.getCell(address).font.size,
    ),
    Array(8).fill(11),
  );
  assert.equal(worksheet.getCell("A5").value, null);
  assert.equal(worksheet.getRow(5).hidden, true);
  assert.equal(worksheet.getCell("A14").value, null);
  assert.deepEqual(worksheet.getCell("F4").value, {
    text: "colaborador.uno@example.com",
    hyperlink: "mailto:colaborador.uno@example.com",
  });
  assert.equal(
    buildWeeklyDirectoryFilename({ weekStart, weekEnd, company: "Empresa de prueba" }),
    "Lineas de Atencion Soporte Técnico semana del 09 al 15 de noviembre del 2026 Empresa de prueba.xlsx",
  );
});

test("el reporte semanal usa la plantilla, filtra borradores y completa celdas vacías", async () => {
  const { buffer } = await buildPublishedWeeklyDirectoryWorkbook({
    employees: [
      employees[0],
      { ...employees[1], area: "", phone: "", email: "" },
      employees[2],
    ],
    assignments: [
      ...assignmentsForWeek("e1", templateById("manana-2"), "2026-11-09"),
      {
        employeeId: "e2",
        date: "2026-11-09",
        status: "BORRADOR",
        intervals: [{ start: "09:00", end: "17:00", overnight: false }],
      },
    ],
    settings,
    from: "2026-11-09",
  });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const worksheet = workbook.getWorksheet("HORARIOS");

  assert.equal(worksheet.getImages().length, 6);
  assert.equal(worksheet.getCell("A4").value, "Colaborador");
  assert.match(worksheet.getCell("G4").value, /Lunes de 7:30 am/);
  assert.equal(worksheet.getCell("G5").value, "Sin turnos publicados");
  assert.equal(worksheet.getCell("C5").value, "Sin área registrada");
  assert.equal(worksheet.getCell("D5").value, "Sin teléfono registrado");
  assert.equal(worksheet.getCell("F5").value, "Sin correo registrado");
  assert.equal(worksheet.getCell("H5").value, "Sin novedades");
  assert.equal(worksheet.getCell("A6").value, null);
  for (const rowNumber of [4, 5])
    for (const column of [1, 2, 3, 4, 6, 7, 8])
      assert.notEqual(worksheet.getRow(rowNumber).getCell(column).value, null);
});

test("extiende el formato de la plantilla a todos los colaboradores", async () => {
  const manyEmployees = Array.from({ length: 13 }, (_, index) => ({
    id: `employee-${index + 1}`,
    name: `Colaborador ${index + 1}`,
    active: true,
    email: `colaborador${index + 1}@example.com`,
  }));
  const { buffer } = await buildPublishedWeeklyDirectoryWorkbook({
    employees: manyEmployees,
    assignments: [],
    settings,
    from: "2026-11-09",
  });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const worksheet = workbook.getWorksheet("HORARIOS");

  assert.equal(worksheet.getCell("A16").value, "Colaborador");
  assert.equal(worksheet.getCell("B16").value, "13");
  assert.equal(worksheet.getCell("G16").value, "Sin turnos publicados");
  assert.equal(worksheet.getRow(16).hidden, false);
  assert.equal(worksheet.getImages().length, 28);
  assert.equal(
    worksheet.getCell("A16").styleId,
    worksheet.getCell("A14").styleId,
  );
});
test("buildWeeklyDirectoryWorkbookForRange crea una hoja por semana", async () => {
  const { buffer, weeks, weekStart, weekEnd } =
    buildWeeklyDirectoryWorkbookForRange({
      employees,
      assignments: [],
      settings,
      from: "2026-11-09",
      to: "2026-11-22",
    });
  assert.equal(weeks, 2);
  assert.equal(weekStart, "2026-11-09");
  assert.equal(weekEnd, "2026-11-22");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  assert.deepEqual(
    workbook.worksheets.map((worksheet) => worksheet.name),
    ["HORARIOS 1", "HORARIOS 2"],
  );
});
