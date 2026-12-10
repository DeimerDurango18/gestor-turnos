// Exportación de horarios semanales por colaborador con el formato "HORARIOS"
// (directorio verde: Nombres, Apellidos, Área, Celular, Correo, Horario, Observación).
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { buildWorkbook } from "./libroExcel.js";
import { isPublishedLike } from "./estadoAsignacion.js";
import {
  addDaysISO,
  getDayOfWeek,
  getWeekStart,
  isValidISODate,
  toISODateString,
} from "./horario.js";
import { coverageGroup, NOCHE } from "./cobertura.js";

const DAY_NAMES = [
  "Domingo",
  "Lunes",
  "Martes",
  "Miércoles",
  "Jueves",
  "Viernes",
  "Sábado",
];

const MONTH_NAMES = [
  "ENERO",
  "FEBRERO",
  "MARZO",
  "ABRIL",
  "MAYO",
  "JUNIO",
  "JULIO",
  "AGOSTO",
  "SEPTIEMBRE",
  "OCTUBRE",
  "NOVIEMBRE",
  "DICIEMBRE",
];
const TEMPLATE_PATH = fileURLToPath(
  new URL("../../data/weekly_directory_template.xlsx", import.meta.url),
);
const PHONE_ICON_PATH = fileURLToPath(
  new URL("../../data/weekly_phone_icon.png", import.meta.url),
);
const WHATSAPP_ICON_PATH = fileURLToPath(
  new URL("../../data/weekly_whatsapp_icon.jpeg", import.meta.url),
);

// Orden de la semana laboral: lunes a domingo.
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
const DIRECTORY_COLUMN_WIDTHS = [17, 18, 33, 25, 19, 23, 100, 57];
const DIRECTORY_EMPLOYEE_FONT_SIZE = 11;
const DIRECTORY_ROW_HEIGHTS = {
  title: 18,
  header: 30,
  afterHours: 65,
  employee: 33,
};

function formatClock12(timeText) {
  const text = String(timeText || "").replace("+1", "");
  const [hourText, minuteText] = text.split(":");
  const hour = Number(hourText);
  if (!Number.isFinite(hour)) return text;
  const minute = String(minuteText ?? "00").padStart(2, "0");
  if (hour === 12 && minute === "00") return "12:00 m";
  const suffix = hour < 12 ? "am" : "pm";
  let displayHour = hour % 12;
  if (displayHour === 0) displayHour = 12;
  return `${displayHour}:${minute} ${suffix}`;
}

function formatSingleInterval(interval) {
  const start = formatClock12(interval.start);
  const end = formatClock12(interval.end);
  const overnight = interval.overnight || String(interval.end).includes("+1");
  return `${start} a ${end}${overnight ? " del día siguiente" : ""}`;
}

function intervalsBody(intervals) {
  const parts = intervals.map(formatSingleInterval);
  if (parts.length <= 1) return parts[0] || "";
  return `de ${parts.join(" y de ")}`;
}

function intervalSignature(intervals) {
  return JSON.stringify(
    intervals.map((interval) => [
      interval.start,
      String(interval.end).replace("+1", ""),
      Boolean(interval.overnight),
    ]),
  );
}

// Convierte los intervalos por día de la semana en un texto como el del archivo
// de referencia: "Lunes de ... - Martes a Viernes de ... - Sábado ...".
export function formatWeeklyScheduleText(intervalsByDay) {
  const intervalsForDay = (day) => {
    const value =
      intervalsByDay instanceof Map
        ? intervalsByDay.get(day)
        : intervalsByDay?.[day];
    return Array.isArray(value) ? value : [];
  };
  const phrases = [];
  let index = 0;
  while (index < WEEK_ORDER.length) {
    const day = WEEK_ORDER[index];
    const intervals = intervalsForDay(day);
    if (!intervals.length) {
      index += 1;
      continue;
    }
    const body = intervalsBody(intervals);
    const signature = intervalSignature(intervals);
    let end = index + 1;
    while (end < WEEK_ORDER.length) {
      const nextIntervals = intervalsForDay(WEEK_ORDER[end]);
      if (!nextIntervals.length) break;
      if (intervalSignature(nextIntervals) !== signature) break;
      end += 1;
    }
    const firstDay = WEEK_ORDER[index];
    const lastDay = WEEK_ORDER[end - 1];
    const label =
      end - index === 1
        ? DAY_NAMES[firstDay]
        : `${DAY_NAMES[firstDay]} a ${DAY_NAMES[lastDay]}`;
    phrases.push(`${label} ${body}`);
    index = end;
  }
  return phrases.join(" - ");
}

function isNightAssignment(assignment) {
  return coverageGroup(assignment.templateId, { group: assignment.group }) === NOCHE;
}

function buildIntervalsByDay(assignments, employeeId, weekStart, weekEnd) {
  const byDay = new Map();
  for (const assignment of assignments || []) {
    if (assignment.employeeId !== employeeId) continue;
    // Incluir tanto turnos publicados como borradores para que el horario
    // de atención muestre la asignación a que pertenece cada usuario.
    if (
      !isPublishedLike(assignment.status) &&
      !["BLOQUEADO", "BORRADOR"].includes(assignment.status)
    )
      continue;
    if (assignment.date < weekStart || assignment.date > weekEnd) continue;
    if (!Array.isArray(assignment.intervals) || !assignment.intervals.length)
      continue;
    if (isNightAssignment(assignment)) continue;
    const day = getDayOfWeek(assignment.date);
    byDay.set(day, (byDay.get(day) || []).concat(assignment.intervals));
  }
  return byDay;
}

function splitName(employee) {
  const first = String(employee.firstName || "").trim();
  const last = String(employee.lastName || "").trim();
  if (first || last) return { first, last };
  const full = String(employee.name || "").trim();
  const parts = full.split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { first: full, last: "" };
  return { first: parts[0], last: parts.slice(1).join(" ") };
}

function absenceObservation(availabilityEvents, employeeId, weekStart, weekEnd) {
  const events = (availabilityEvents || []).filter(
    (event) =>
      event.employeeId === employeeId &&
      event.status === "APROBADA" &&
      event.startDate <= weekEnd &&
      event.endDate >= weekStart,
  );
  if (!events.length) return "";
  return events
    .map((event) => `${event.type} (${event.startDate} a ${event.endDate})`)
    .join("; ");
}

function repairKnownDirectoryAccents(text) {
  return String(text)
    .replace(/d\?a(\s+siguiente)/gi, (match) =>
      `${match[0] === "D" ? "Día" : "día"}${match.slice(3)}`,
    )
    .replace(/s\?bados/gi, (match) =>
      `${match[0] === "S" ? "S" : "s"}ábados`,
    );
}

function buildTitle(settings, weekStart, weekEnd) {
  const header = String(
    settings.directoryHeader ?? "DIRECTORIO DE COLABORADORES",
  ).trim();
  const company = String(settings.directoryCompany ?? "").trim();
  const contract = String(settings.directoryContract ?? "").trim();
  const [startYear, startMonth, startDay] = weekStart.split("-");
  const [endYear, endMonth, endDay] = weekEnd.split("-");
  const endMonthName = MONTH_NAMES[Number(endMonth) - 1] || "";
  const weekText =
    startMonth === endMonth && startYear === endYear
      ? `SEMANA DEL ${startDay} AL ${endDay} DE ${endMonthName} DEL ${endYear}`
      : `SEMANA DEL ${startDay} DE ${MONTH_NAMES[Number(startMonth) - 1] || ""} AL ${endDay} DE ${endMonthName} DEL ${endYear}`;
  let title = `${header} ${weekText}`.trim();
  if (company) title += ` ${company}`;
  if (contract) title += ` - CONTRATO ${contract}`;
  return title;
}

// Estilos verdes que replican la plantilla de referencia.
const DIRECTORY_STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="8"><font><sz val="11"/><color rgb="FF000000"/><name val="Calibri"/></font><font><b/><sz val="12"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="16"/><color rgb="FF000000"/><name val="Calibri"/></font><font><b/><sz val="20"/><color rgb="FF000000"/><name val="Calibri"/></font><font><b/><u/><sz val="14"/><color rgb="FF000000"/><name val="Calibri"/></font><font><sz val="11"/><color rgb="FF000000"/><name val="Calibri"/></font><font><u/><sz val="11"/><color rgb="FF0563C1"/><name val="Calibri"/></font><font><sz val="11"/><color rgb="FF000000"/><name val="Calibri"/></font></fonts><fills count="6"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF548235"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FF70AD47"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE2F0D9"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFC6E0B4"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="medium"><color rgb="FF000000"/></left><right style="medium"><color rgb="FF000000"/></right><top style="medium"><color rgb="FF000000"/></top><bottom style="medium"><color rgb="FF000000"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="11"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="1" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="2" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="3" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="0" fontId="4" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="5" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="5" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="6" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="7" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="7" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf></cellXfs></styleSheet>`;

const STYLE = {
  title: 1,
  header: 2,
  afterHoursLabel: 3,
  afterHoursPhone: 4,
  afterHoursSchedule: 5,
  name: 6,
  centered: 7,
  email: 8,
  schedule: 9,
  observation: 10,
};

async function normalizeWeeklyWorkbookXml(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const xmlFiles = Object.keys(zip.files).filter((filePath) =>
    /^(xl\/styles\.xml|xl\/workbook\.xml|xl\/worksheets\/sheet\d+\.xml|xl\/drawings\/drawing\d+\.xml)$/.test(filePath),
  );
  for (const filePath of xmlFiles) {
    const file = zip.file(filePath);
    if (!file) continue;
    const xml = await file.async("string");
    const normalizedXml = xml
      .replace(/<(?:[\w.-]+:)?extLst\b[^>]*>[\s\S]*?<\/(?:[\w.-]+:)?extLst>/g, "")
      .replace(/\s+mc:Ignorable="[^"]*"/g, "")
      .replace(/\s+xmlns:mc="[^"]*"/g, "")
      .replace(/\s+xmlns:x14ac="[^"]*"/g, "")
      .replace(/\s+xmlns:x16r2="[^"]*"/g, "")
      .replace(/\s+xmlns:x15="[^"]*"/g, "")
      .replace(/\s+x14ac:[\w.-]+="[^"]*"/g, "");
    const compatibleXml = filePath.startsWith("xl/drawings/")
      ? normalizedXml.replace(
          /<xdr:oneCellAnchor\b[^>]*>[\s\S]*?<\/xdr:oneCellAnchor>/g,
          (anchorXml) => {
            const extent = anchorXml.match(
              /<xdr:ext cx="(\d+)" cy="(\d+)"\s*\/>/,
            );
            if (!extent) return anchorXml;
            return anchorXml
              .replace(
                /(<xdr:oneCellAnchor\b[^>]*)\s+editAs="oneCell"/,
                "$1",
              )
              .replace(
                /<a:ext cx="0" cy="0"\s*\/>/,
                `<a:ext cx="${extent[1]}" cy="${extent[2]}"/>`,
              );
          },
        )
      : normalizedXml;
    zip.file(filePath, compatibleXml);
  }
  return zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
}

export function buildWeeklyDirectorySheet({
  employees = [],
  assignments = [],
  availabilityEvents = [],
  settings = {},
  from,
  to,
} = {}) {
  const anchor = isValidISODate(from)
    ? from
    : isValidISODate(to)
      ? to
      : toISODateString(new Date());
  const weekStart = getWeekStart(anchor);
  const weekEnd = addDaysISO(weekStart, 6);

  const directoryEmployees = (employees || []).filter((employee) => employee);

  const rows = [];
  const merges = [];
  const rowHeights = [];

  // Fila 1: título.
  rows.push([
    { value: buildTitle(settings, weekStart, weekEnd), style: STYLE.title },
    ...Array.from({ length: 6 }, () => ({ value: "", style: STYLE.title })),
    { value: "", style: 0 },
  ]);
  merges.push("A1:G1");
  rowHeights.push(DIRECTORY_ROW_HEIGHTS.title);

  // Fila 2: encabezados.
  rows.push([
    { value: "Nombres", style: STYLE.header },
    { value: "Apellidos", style: STYLE.header },
    { value: "Area de especialidad", style: STYLE.header },
    { value: "Linea Celular y WhatsApp", style: STYLE.header },
    { value: "", style: STYLE.header },
    { value: "Correo", style: STYLE.header },
    { value: "Horario De atención", style: STYLE.header },
    { value: "OBSERVACION", style: STYLE.header },
  ]);
  merges.push("D2:E2");
  rowHeights.push(DIRECTORY_ROW_HEIGHTS.header);

  // Fila 3: línea de horas no hábiles (opcional).
  const afterHoursEnabled = settings.directoryAfterHoursEnabled !== false;
  if (afterHoursEnabled) {
    const label =
      String(settings.directoryAfterHoursLabel || "").trim() ||
      "Linea única de soporte técnico horas no hábiles";
    const phone =
      String(settings.directoryAfterHoursPhone || "").trim() ||
      "Sin teléfono registrado";
    const schedule = repairKnownDirectoryAccents(
      String(settings.directoryAfterHoursSchedule || "").trim() ||
        "Horario no especificado",
    );
    rows.push([
      { value: label, style: STYLE.afterHoursLabel },
      { value: "", style: STYLE.afterHoursLabel },
      { value: "", style: STYLE.afterHoursLabel },
      { value: phone, style: STYLE.afterHoursPhone },
      { value: "", style: STYLE.afterHoursPhone },
      { value: schedule, style: STYLE.afterHoursSchedule },
      { value: "", style: STYLE.afterHoursSchedule },
      { value: "", style: 0 },
    ]);
    merges.push("A3:C3", "F3:G3");
    rowHeights.push(DIRECTORY_ROW_HEIGHTS.afterHours);
  }

  // Filas de colaboradores.
  for (const employee of directoryEmployees) {
    const { first, last } = splitName(employee);
    const intervalsByDay = buildIntervalsByDay(
      assignments,
      employee.id,
      weekStart,
      weekEnd,
    );
    const scheduleText = formatWeeklyScheduleText(intervalsByDay);
    const hasPublishedAssignment = (assignments || []).some(
      (assignment) =>
        assignment.employeeId === employee.id &&
        assignment.date >= weekStart &&
        assignment.date <= weekEnd &&
        (isPublishedLike(assignment.status) || assignment.status === "BLOQUEADO") &&
        !isNightAssignment(assignment),
    );
    const scheduleDescription = scheduleText ||
      (hasPublishedAssignment
        ? "Horario no configurado"
        : "Sin turnos publicados");
    const observation = absenceObservation(
      availabilityEvents,
      employee.id,
      weekStart,
      weekEnd,
    );
    rows.push([
      { value: first || "Sin nombre", style: STYLE.name },
      { value: last || "Sin apellido", style: STYLE.name },
      {
        value:
          String(employee.area || employee.position || "").trim() ||
          "Sin área registrada",
        style: STYLE.centered,
      },
      {
        value: String(employee.phone || "").trim() || "Sin teléfono registrado",
        style: STYLE.centered,
      },
      { value: "", style: STYLE.centered },
      {
        value: String(employee.email || "").trim() || "Sin correo registrado",
        style: STYLE.email,
      },
      { value: scheduleDescription, style: STYLE.schedule },
      { value: observation || "Sin novedades", style: STYLE.observation },
    ]);
    rowHeights.push(DIRECTORY_ROW_HEIGHTS.employee);
  }

  return {
    name: "HORARIOS",
    mode: "raw",
    rows,
    merges,
    rowHeights,
    widths: [...DIRECTORY_COLUMN_WIDTHS],
    autoFilter: false,
    freezeRows: 0,
    weekStart,
    weekEnd,
  };
}

export function buildWeeklyDirectoryWorkbook(options = {}) {
  const sheet = buildWeeklyDirectorySheet(options);
  return {
    buffer: buildWorkbook({
      sheets: [sheet],
      stylesXml: DIRECTORY_STYLES_XML,
    }),
    weekStart: sheet.weekStart,
    weekEnd: sheet.weekEnd,
  };
}

export function buildWeeklyDirectoryWorkbookForRange(options = {}) {
  const anchor = isValidISODate(options.from)
    ? options.from
    : isValidISODate(options.to)
      ? options.to
      : toISODateString(new Date());
  const lastDate =
    isValidISODate(options.to) && options.to >= anchor
      ? options.to
      : addDaysISO(anchor, 6);
  const weekStarts = [];
  for (
    let weekStart = getWeekStart(anchor);
    weekStart <= lastDate;
    weekStart = addDaysISO(weekStart, 7)
  )
    weekStarts.push(weekStart);
  const sheets = weekStarts.map((weekStart, index) => {
    try {
      const sheet = buildWeeklyDirectorySheet({
        ...options,
        from: weekStart,
        to: addDaysISO(weekStart, 6),
      });
      if (weekStarts.length > 1) sheet.name = `HORARIOS ${index + 1}`;
      return sheet;
    } catch (error) {
      console.error(`Error construyendo hoja para la semana ${weekStart}:`, error);
      throw new Error(`Error al construir el reporte: ${error.message}`);
    }
  });
  return {
    buffer: buildWorkbook({ sheets, stylesXml: DIRECTORY_STYLES_XML }),
    weekStart: weekStarts[0],
    weekEnd: addDaysISO(weekStarts[weekStarts.length - 1], 6),
    weeks: sheets.length,
  };
}

export async function buildWeeklyDirectoryTemplateWorkbook(options = {}) {
  const settings = options.settings || {};
  const generated = buildWeeklyDirectorySheet({
    ...options,
    settings: { ...settings, directoryAfterHoursEnabled: true },
  });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(TEMPLATE_PATH);
  // The template references a missing theme part; clear it so ExcelJS writes
  // its valid default theme instead of preserving the broken reference.
  workbook.clearThemes();
  const worksheet = workbook.getWorksheet("HORARIOS");
  if (!worksheet) throw new Error("La plantilla no contiene la hoja HORARIOS.");
  const phoneIconId = workbook.addImage({
    buffer: await readFile(PHONE_ICON_PATH),
    extension: "png",
  });
  const whatsappIconId = workbook.addImage({
    buffer: await readFile(WHATSAPP_ICON_PATH),
    extension: "jpeg",
  });
  DIRECTORY_COLUMN_WIDTHS.forEach((width, index) => {
    worksheet.getColumn(index + 1).width = width;
  });
  worksheet.getRow(1).height = DIRECTORY_ROW_HEIGHTS.title;
  worksheet.getRow(2).height = DIRECTORY_ROW_HEIGHTS.header;
  worksheet.getRow(3).height = DIRECTORY_ROW_HEIGHTS.afterHours;
  for (let rowNumber = 4; rowNumber <= worksheet.rowCount; rowNumber++)
    worksheet.getRow(rowNumber).height = DIRECTORY_ROW_HEIGHTS.employee;

  const addContactIcons = (rowNumber) => {
    const row = rowNumber - 1;
    const afterHoursRow = rowNumber === 3;
    const phoneOffset = afterHoursRow
      ? { column: 142875, row: 238125 }
      : { column: 133351, row: 38099 };
    const whatsappOffset = afterHoursRow
      ? { column: 609599, row: 285750 }
      : { column: 628650, row: 57150 };
    worksheet.addImage(phoneIconId, {
      tl: {
        nativeCol: 4,
        nativeColOff: phoneOffset.column,
        nativeRow: row,
        nativeRowOff: phoneOffset.row,
      },
      ext: { width: 33, height: 33 },
    });
    worksheet.addImage(whatsappIconId, {
      tl: {
        nativeCol: 4,
        nativeColOff: whatsappOffset.column,
        nativeRow: row,
        nativeRowOff: whatsappOffset.row,
      },
      ext: { width: 44.64283464566929, height: 25 },
    });
  };

  worksheet.getCell("A1").value = generated.rows[0][0].value;
  const includeAfterHours = settings.directoryAfterHoursEnabled !== false;
  if (includeAfterHours) addContactIcons(3);
  // Solo se escriben las celdas maestras de las combinaciones (A3:C3 y F3:G3).
  // Escribir en las celdas combinadas hijas sobrescribe el valor de la maestra
  // y borraba el rótulo y el horario de la línea de atención.
  for (const column of [1, 4, 6])
    worksheet.getRow(3).getCell(column).value = includeAfterHours
      ? generated.rows[2][column - 1]?.value ?? null
      : null;

  const firstEmployeeRow = 4;
  const employeeRows = generated.rows.slice(3);
  const templateLastRow = worksheet.rowCount;
  const finalEmployeeRow = firstEmployeeRow + employeeRows.length - 1;
  for (
    let rowNumber = templateLastRow + 1;
    rowNumber <= finalEmployeeRow;
    rowNumber++
  ) {
    const targetRow = worksheet.getRow(rowNumber);
    const sourceRow = worksheet.getRow(templateLastRow);
    targetRow.height = DIRECTORY_ROW_HEIGHTS.employee;
    for (let column = 1; column <= worksheet.columnCount; column++)
      targetRow.getCell(column).style = structuredClone(
        sourceRow.getCell(column).style,
      );
  }

  const lastEmployeeRow = Math.max(templateLastRow, finalEmployeeRow);
  for (let rowNumber = firstEmployeeRow; rowNumber <= lastEmployeeRow; rowNumber++) {
    const row = worksheet.getRow(rowNumber);
    row.height = DIRECTORY_ROW_HEIGHTS.employee;
    row.hidden = rowNumber > finalEmployeeRow;
    for (let column = 1; column <= 8; column++)
      row.getCell(column).value = null;
  }

  employeeRows.forEach((cells, index) => {
    const rowNumber = firstEmployeeRow + index;
    const row = worksheet.getRow(rowNumber);
    addContactIcons(rowNumber);
    cells.forEach((cell, column) => {
      const targetCell = row.getCell(column + 1);
      const value = cell?.value ?? null;
      // Conserva el correo como enlace mailto, igual que la plantilla.
      targetCell.value =
        column === 5 &&
        typeof value === "string" &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
          ? { text: value, hyperlink: `mailto:${value}` }
          : value;
      targetCell.font = {
        ...targetCell.font,
        size: DIRECTORY_EMPLOYEE_FONT_SIZE,
      };
    });
  });
  return {
    buffer: await normalizeWeeklyWorkbookXml(
      Buffer.from(await workbook.xlsx.writeBuffer()),
    ),
    weekStart: generated.weekStart,
    weekEnd: generated.weekEnd,
  };
}

export async function buildPublishedWeeklyDirectoryWorkbook(options = {}) {
  const assignments = (options.assignments || []).filter(
    (assignment) =>
      isPublishedLike(assignment.status) || assignment.status === "BLOQUEADO",
  );
  const anchor = isValidISODate(options.from)
    ? options.from
    : isValidISODate(options.to)
      ? options.to
      : toISODateString(new Date());
  const weekStart = getWeekStart(anchor);
  const weekEnd = addDaysISO(weekStart, 6);
  const weekAssignments = assignments.filter(
    (assignment) => assignment.date >= weekStart && assignment.date <= weekEnd,
  );
  const employees = (options.employees || []).filter((employee) => {
    if (!employee || employee.active === false) return false;
    const employeeAssignments = weekAssignments.filter(
      (assignment) => assignment.employeeId === employee.id,
    );
    return (
      !employeeAssignments.some(isNightAssignment) ||
      employeeAssignments.some((assignment) => !isNightAssignment(assignment))
    );
  });
  return buildWeeklyDirectoryTemplateWorkbook({
    ...options,
    employees,
    assignments,
  });
}

export function buildWeeklyDirectoryFilename({
  weekStart,
  weekEnd,
  company = "",
}) {
  const [startYear, startMonth, startDay] = weekStart.split("-");
  const [endYear, endMonth, endDay] = weekEnd.split("-");
  const startMonthName = MONTH_NAMES[Number(startMonth) - 1].toLowerCase();
  const endMonthName = MONTH_NAMES[Number(endMonth) - 1].toLowerCase();
  let period;
  if (startYear === endYear && startMonth === endMonth)
    period = `${startDay} al ${endDay} de ${endMonthName} del ${endYear}`;
  else if (startYear === endYear)
    period = `${startDay} de ${startMonthName} al ${endDay} de ${endMonthName} del ${endYear}`;
  else
    period = `${startDay} de ${startMonthName} del ${startYear} al ${endDay} de ${endMonthName} del ${endYear}`;
  const companySuffix = String(company).trim();
  return `Directorio semanal del ${period}${companySuffix ? ` ${companySuffix}` : ""}.xlsx`;
}