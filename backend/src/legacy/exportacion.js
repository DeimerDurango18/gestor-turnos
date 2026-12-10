// Construcción de reportes y libros Excel reutilizables por la API.
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { fileURLToPath } from "node:url";
import { buildWorkbook } from "./libroExcel.js";
import { isPublishedLike } from "./estadoAsignacion.js";
import {
  addDaysISO,
  assignmentOverlapsAvailability,
  countInclusiveDays,
  formatTimeRange,
  getDayOfWeek,
  getWeekStart,
  hasOvernightInterval,
  isValidISODate,
  toISODateString,
  parseDateAtNoon,
} from "./horario.js";
import {
  MANANA,
  NOCHE,
  TARDE,
  coverageGroup,
  validateCoverage,
} from "./cobertura.js";

const MONTHLY_TEMPLATE_PATH = fileURLToPath(
  new URL("../../data/monthly_report_template.xlsx", import.meta.url),
);
const DAY_NAMES = [
  "Domingo",
  "Lunes",
  "Martes",
  "Miércoles",
  "Jueves",
  "Viernes",
  "Sábado",
];

const STATUS_LABELS = {
  BORRADOR: "Borrador",
  PUBLICADO: "Publicado",
  CONFIRMADO: "Confirmado",
  BLOQUEADO: "Bloqueado",
  CANCELADO: "Cancelado",
};

const SOURCE_LABELS = {
  AUTOMATICA: "Automática",
  IMPORTADA: "Importada",
  MANUAL: "Manual",
};

const roundHours = (minutes) => Math.round((minutes / 60) * 100) / 100;

function employeeIndex(employees = []) {
  return new Map(employees.map((employee) => [employee.id, employee]));
}

function sortAssignments(assignments = []) {
  return [...assignments].sort(
    (first, second) =>
      first.date.localeCompare(second.date) ||
      String(first.employeeName || "").localeCompare(
        String(second.employeeName || ""),
      ),
  );
}

function hslColor(hue, saturation, lightness) {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const hueSegment = hue / 60;
  const secondary = chroma * (1 - Math.abs((hueSegment % 2) - 1));
  const [red, green, blue] =
    hueSegment < 1
      ? [chroma, secondary, 0]
      : hueSegment < 2
        ? [secondary, chroma, 0]
        : hueSegment < 3
          ? [0, chroma, secondary]
          : hueSegment < 4
            ? [0, secondary, chroma]
            : hueSegment < 5
              ? [secondary, 0, chroma]
              : [chroma, 0, secondary];
  const offset = lightness - chroma / 2;
  return [red, green, blue]
    .map((channel) =>
      Math.round((channel + offset) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase();
}

function monthlyShiftColors(templates, assignments) {
  const templateIds = new Set([
    ...templates.map((template) => template.id),
    ...assignments.map((assignment) => assignment.templateId),
  ]);
  return new Map(
    [...templateIds]
      .filter(Boolean)
      .sort()
      .map((templateId, index) => [
        templateId,
        `FF${hslColor((index * 137.508) % 360, 0.55, 0.88)}`,
      ]),
  );
}

// Determina el número de meses completos o parciales cubiertos por un rango de fechas.
// Devuelve un número entre 1 y 3.
function getMonthCountFromRange(startDate, endDate) {
  const start = new Date(startDate);
  const end = new Date(endDate);
  // Calculamos la diferencia en meses
  let months = (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
  // Si el día final es menor que el inicial, restamos un mes (p.ej., del 31 de un mes al 1 del siguiente)
  if (end.getDate() < start.getDate()) months--;
  // Aseguramos un mínimo de 1 y un máximo de 3
  return Math.max(1, Math.min(3, months + 1));
}

const ACTIVE_RUN_STATUSES = new Set(["BORRADOR", "PUBLICADO", "MIXTO"]);

// Obtiene las fechas de inicio y fin de la generación activa más reciente
function getActiveRange(db) {
  const runs = db.planningRuns || [];
  const activeRuns = runs.filter((r) => ACTIVE_RUN_STATUSES.has(r.status));
  if (!activeRuns.length) return null;
  // Tomamos la generación más reciente (últimas en la lista, ya que se añaden al final)
  const latest = activeRuns[activeRuns.length - 1];
  const start = latest.startDate || latest.from;
  const end = latest.endDate || latest.to;
  return { start, end, monthCount: getMonthCountFromRange(start, end) };
}

export function assignmentsForPlanningRun(run, assignments = []) {
  const start = run?.startDate || run?.from;
  const end = run?.endDate || run?.to;
  if (!run?.id || !start || !end) return [];
  return assignments.filter(
    (assignment) =>
      assignment?.planningRunId === run.id &&
      assignment.status !== "CANCELADO" &&
      assignment.date >= start &&
      assignment.date <= end,
  );
}

export function summarizePlanningRun(run, assignments = []) {
  const runAssignments = (assignments || []).filter(
    (assignment) =>
      assignment && run?.id != null && assignment.planningRunId === run.id,
  );
  const counts = {
    total: runAssignments.length,
    drafts: runAssignments.filter(
      (assignment) => assignment.status === "BORRADOR",
    ).length,
    published: runAssignments.filter((assignment) =>
      isPublishedLike(assignment.status),
    ).length,
    blocked: runAssignments.filter(
      (assignment) => assignment.status === "BLOQUEADO" || assignment.protected,
    ).length,
    canceled: runAssignments.filter(
      (assignment) => assignment.status === "CANCELADO",
    ).length,
  };
  return {
    ...run,
    counts,
    status: counts.published
      ? counts.drafts
        ? "MIXTO"
        : "PUBLICADO"
      : counts.drafts
        ? "BORRADOR"
        : "VACIO",
  };
}

function approvedAbsenceForDate(availabilityEvents = [], employeeId, dateString) {
  return (availabilityEvents || []).find(
    (event) =>
      event &&
      event.employeeId === employeeId &&
      event.status === "APROBADA" &&
      event.startDate <= dateString &&
      event.endDate >= dateString,
  );
}

const padMonthDay = (value) => String(value).padStart(2, "0");

export function getMonthKeysInRange(startDate, endDate) {
  if (
    !isValidISODate(startDate) ||
    !isValidISODate(endDate) ||
    endDate < startDate
  )
    return [];
  const start = new Date(`${startDate}T12:00:00`);
  const end = new Date(`${endDate}T12:00:00`);
  const endMonth = new Date(end.getFullYear(), end.getMonth(), 1);
  let cursor = new Date(start.getFullYear(), start.getMonth(), 1);
  const keys = [];
  while (cursor <= endMonth && keys.length < 12) {
    keys.push(`${cursor.getFullYear()}-${padMonthDay(cursor.getMonth() + 1)}`);
    cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
  }
  return keys;
}

export function getPublishedRunMonths(db = {}) {
  const runs = Array.isArray(db.planningRuns) ? db.planningRuns : [];
  const publishedRuns = runs
    .filter(Boolean)
    .map((run) => summarizePlanningRun(run, db.assignments))
    .filter((run) => run.status === "PUBLICADO" || run.status === "MIXTO");
  const run = publishedRuns[publishedRuns.length - 1];
  if (!run) return { run: null, months: [], all: null };

  const start = run.startDate || run.from;
  const end = run.endDate || run.to;
  const months = getMonthKeysInRange(start, end).map((key) => {
    const [year, month] = key.split("-").map(Number);
    const monthName = new Date(year, month - 1, 1).toLocaleDateString(
      "es-MX",
      { month: "long" },
    );
    return {
      key,
      label: `${monthName.charAt(0).toUpperCase()}${monthName.slice(1)} ${year}`,
      from: `${key}-01`,
      to: toISODateString(new Date(year, month, 0)),
    };
  });

  return {
    run: { id: run.id, name: run.name, startDate: start, endDate: end },
    months,
    all: months.length
      ? { from: months[0].from, to: months[months.length - 1].to }
      : null,
  };
}

// Genera una hoja de programación mensual con la estructura solicitada.
// monthsCount indica cuántos meses incluir (1, 2 o 3).
// db es la base de datos completa con empleados, asignaciones, etc.
function buildMonthlySheetsLegacy(db, monthsCount) {
  const employees = db.employees || [];
  const assignments = db.assignments || [];
  const settings = db.settings || {};
  const coverage = settings.coverage || {};
  const employeesById = employeeIndex(employees);

  // Determinamos el rango de fechas basándonos en la generación activa
  const activeRange = getActiveRange(db);
  if (!activeRange) {
    return { sheets: [], error: "No hay generación activa." };
  }

  const { start, end, monthCount } = activeRange;

  // Calculamos las fechas de cada mes dentro del rango
  const monthStartDates = [];
  const monthEndDates = [];
  let currentDate = new Date(start);
  for (let i = 0; i < monthCount; i++) {
    const monthStart = new Date(currentDate);
    // Avanzamos un mes
    const nextMonth = currentDate.getMonth() + 1;
    const nextYear = currentDate.getFullYear() + Math.floor(nextMonth / 12);
    const nextMonthIdx = nextMonth % 12 || 12;
    monthStartDates.push(new Date(currentDate.setDate(1)));
    // Último día del mes: último día del mes actual
    monthEndDates.push(new Date(currentDate.setMonth(currentDate.getMonth() + 1, 0)));
    // Avanzamos al siguiente mes empezando por el día 1
    currentDate = new Date(currentDate.setMonth(currentDate.getMonth() + 1));
  }

  // Si el usuario solicitó más meses de los que hay en el rango, ajustamos
  const actualMonthCount = monthStartDates.length;

  // Obtenemos los asignaciones relevantes para todo el período
  const relevantAssignments = assignments.filter(
    (a) =>
      a.status !== "CANCELADO" &&
      a.date >= start &&
      a.date <= end,
  );

  // Organizamos las asignaciones por colaborador y fecha
  const employeeAssignments = {};
  employees.forEach((emp) => {
    employeeAssignments[emp.id] = relevantAssignments
      .filter((a) => a.employeeId === emp.id)
      .sort((a, b) => a.date.localeCompare(b.date));
  });

  // Construimos las hojas
  const sheets = [];

  for (let m = 0; m < actualMonthCount; m++) {
    const monthStart = monthStartDates[m];
    const monthEnd = monthEndDates[m];
    const monthName = monthStart.toLocaleString("es-MX", { month: "long" });
    const monthYear = monthStart.getFullYear();

    // Título de la hoja
    const sheetName = `Programacion ${monthName} ${monthYear}`;
    const sheetTitle = `PROGRAMACIÓN DE TURNOS -- ${monthName.toUpperCase()} ${monthYear}`;

    // Determinamos las semanas que caen en este mes
    // Una semana comienza el lunes (día 1) y termina el domingo (día 7)
    const weekStart = getWeekStart(monthStart);
    const weekEnd = addDaysISO(getWeekStart(monthEnd), 6);

    // Calculamos las semanas completas dentro del mes
    const weeks = [];
    let currentWeekStart = weekStart;
    while (weekStart <= monthEnd) {
      const weekEndCurrent = addDaysISO(currentWeekStart, 6);
      const weekAssignments = relevantAssignments.filter(
        (a) => a.date >= currentWeekStart && a.date <= weekEndCurrent,
      );
      weeks.push({
        start: currentWeekStart,
        end: weekEndCurrent,
        assignments: weekAssignments,
      });
      currentWeekStart = addDaysISO(currentWeekStart, 7);
    }

    // Encabezado de la hoja
    const headers = [
      "Persona",
      "ID",
      "Lunes",
      "ID Lunes",
      "Martes",
      "ID Martes",
      "Miércoles",
      "ID Miércoles",
      "Jueves",
      "ID Jueves",
      "Viernes",
      "ID Viernes",
      "Sábado",
      "ID Sábado",
      "Domingo",
      "ID Domingo",
    ];

    // Filtramos los colaboradores que tienen al menos un turno en este mes
    const participatingEmployees = employees.filter((emp) =>
      employeeAssignments[emp.id].some((a) => a.date >= monthStart && a.date <= monthEnd),
    );

    // Si no hay participantes en este mes, aún incluimos todos para mantener el orden
    const employeesToShow = participatingEmployees.length > 0 ? participatingEmployees : employees;

    // Construimos las filas
    const rows = [];
    employeesToShow.forEach((emp) => {
      const empAssignments = employeeAssignments[emp.id] || [];
      const row = { persona: emp.name, id: emp.id || "" };

      // Para cada día del mes, construimos el horario
      // Simplificamos: mostramos solo los días que tienen asignaciones en este mes
      // y días de descanso si corresponde.

      // Obtenemos todas las fechas únicas en este mes que tienen asignaciones
      const datesInMonth = [];
      const monthAssignments = employeeAssignments[emp.id] || [];
      monthAssignments.forEach((a) => {
        const d = new Date(a.date);
        if (d >= monthStart && d <= monthEnd) {
          datesInMonth.push(a.date);
        }
      });
      // Ordenamos y quitamos duplicados
      datesInMonth.sort();
      const uniqueDates = [...new Set(datesInMonth)];

      // Para cada día de la semana (L a V + S + Dom), buscamos la asignación
      const dayOfWeekMap = {};
      uniqueDates.forEach((d) => {
        const dayIdx = getDayOfWeek(d);
        dayOfWeekMap[dayIdx] = d;
      });

      // Lunes (1), Martes (2), Miércoles (3), Jueves (4), Viernes (5), Sábado (6), Domingo (0)
      const dayOrder = [0, 1, 2, 3, 4, 5, 6]; // Domingo a Sábado
      // Pero en el reporte queremos Lunes a Domingo, así que reordenamos
      const orderedDays = [1, 2, 3, 4, 5, 6, 0]; // Lunes a Domingo

      orderedDays.forEach((dayIdx) => {
        const dayDate = dayOfWeekMap[dayIdx];
        if (!dayDate) {
          // Si no hay asignación para este día en este mes, ponemos Descanso
          row[headers.findIndex((h) => h === "Lunes") + (dayIdx - 1)] = "Descanso";
          row[headers.findIndex((h) => h === "ID Lunes") + (dayIdx - 1)] = "-1";
          return;
        }

        const assignment = empAssignments.find((a) => a.date === dayDate);
        if (!assignment) {
          row[headers.findIndex((h) => h === "Lunes") + (dayIdx - 1)] = "Descanso";
          row[headers.findIndex((h) => h === "ID Lunes") + (dayIdx - 1)] = "-1";
          return;
        }

        const template = db.templates?.find((t) => t.id === assignment.templateId);
        const intervals = assignment.intervals || [];
        const horarioStr = intervals
          .map(([start, end]) => `${start}-${end}`)
          .join(", ");
        const idStr = assignment.templateId || "-1";

        const colBase = headers.findIndex((h) => h === "Lunes") + (dayIdx - 1);
        row[colBase] = horarioStr;
        row[colBase + 1] = idStr;
      });
    });

    // Añadimos la fila vacía al final para completar el recuento (todos los colaboradores tienen la misma cantidad de filas)
    // Calculamos cuántas filas necesita este mes (máximo de asignaciones de un solo empleado)
    let maxRows = 0;
    participatingEmployees.forEach((emp) => {
      maxRows = Math.max(maxRows, employeeAssignments[emp.id]?.length || 0);
    });

    // Aseguramos que todas las filas tengan la misma cantidad de celdas
    // Llenamos filas vacías si es necesario (esto se hará en la presentación)

    sheets.push({
      name: sheetName,
      title: sheetTitle,
      headers,
      rows,
      monthStart,
      monthEnd,
      monthCount: actualMonthCount,
    });
  }

  return { sheets, start, end, actualMonthCount };
}

export function buildMonthlySheets(db, monthsCount = 1) {
  const employees = Array.isArray(db.employees) ? db.employees : [];
  const assignments = Array.isArray(db.assignments) ? db.assignments : [];
  const templates = Array.isArray(db.templates) ? db.templates : [];
  const templatesById = new Map(
    templates.map((template) => [template.id, template]),
  );
  const shiftColors = monthlyShiftColors(templates, assignments);
  const activeRange = getActiveRange(db);
  if (!activeRange) {
    return { sheets: [], error: "No hay generación activa." };
  }

  const monthLimit = Math.max(1, Number(monthsCount) || activeRange.monthCount || 1);
  const monthStarts = [];
  const monthEnds = [];
  let cursor = new Date(`${activeRange.start}T12:00:00`);
  const rangeEnd = new Date(`${activeRange.end}T12:00:00`);

  while (cursor <= rangeEnd && monthStarts.length < monthLimit) {
    const monthStart = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    const monthEnd = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0);
    monthStarts.push(toISODateString(monthStart));
    monthEnds.push(toISODateString(monthEnd));
    cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
  }

  if (!monthStarts.length) {
    return { sheets: [], error: "No hay meses válidos en el rango activo." };
  }

  const periodAssignments = assignments.filter(
    (assignment) =>
      assignment.status !== "CANCELADO" &&
      assignment.date >= activeRange.start &&
      assignment.date <= activeRange.end,
  );

  const employeeAssignmentsById = new Map(
    employees.map((employee) => [
      employee.id,
      periodAssignments
        .filter((assignment) => assignment.employeeId === employee.id)
        .sort((first, second) => first.date.localeCompare(second.date)),
    ]),
  );

  const sheets = monthStarts.map((monthStart, monthIndex) => {
    const monthEnd = monthEnds[monthIndex];
    const periodStart =
      activeRange.start > monthStart ? activeRange.start : monthStart;
    const periodEnd =
      activeRange.end < monthEnd ? activeRange.end : monthEnd;
    const monthDate = new Date(`${monthStart}T12:00:00`);
    const monthName = monthDate.toLocaleString("es-MX", { month: "long" });
    const monthYear = monthDate.getFullYear();
    const rows = [];
    const merges = [];

    rows.push([
      { value: `PROGRAMACIÓN DE TURNOS -- ${monthName.toUpperCase()} ${monthYear}`, style: 3 },
      ...Array.from({ length: 15 }, () => ({ value: "", style: 3 })),
    ]);
    merges.push(`A1:P1`);
    rows.push([
      { value: `Período: ${formatDateDMY(monthStart)} - ${formatDateDMY(monthEnd)}`, style: 4 },
      ...Array.from({ length: 15 }, () => ({ value: "", style: 4 })),
    ]);
    merges.push(`A2:P2`);

    let weekNumber = 0;
    let cursorWeekStart = getWeekStart(monthStart);
    while (cursorWeekStart <= monthEnd) {
      const weekEnd = addDaysISO(cursorWeekStart, 6);
      if (weekEnd < periodStart || cursorWeekStart > periodEnd) {
        cursorWeekStart = addDaysISO(cursorWeekStart, 7);
        continue;
      }
      const displayStart = cursorWeekStart;
      const displayEnd = weekEnd;
      weekNumber += 1;
      const titleRowIndex = rows.length + 1;
      rows.push([
        { value: `Semana ${weekNumber}: ${formatDateDMY(displayStart)} - ${formatDateDMY(displayEnd)}`, style: 4 },
        ...Array.from({ length: 15 }, () => ({ value: "", style: 4 })),
      ]);
      merges.push(`A${titleRowIndex}:P${titleRowIndex}`);

      const headerRow = ["Persona", "ID"];
      for (let dayOffset = 0; dayOffset < 7; dayOffset++) {
        const dayDate = addDaysISO(cursorWeekStart, dayOffset);
        const dayName = DAY_NAMES[(dayOffset + 1) % 7];
        const dayLabel = `${dayName} ${formatDateDM(dayDate)}`;
        headerRow.push({ value: dayLabel, style: 3 });
        headerRow.push({ value: "ID", style: 3 });
      }
      rows.push(headerRow);

      employees.forEach((employee) => {
        const row = [
          { value: employee.name, style: 0 },
          { value: employee.document || "", style: 0 },
        ];
        const employeeAssignments = employeeAssignmentsById.get(employee.id) || [];

        for (let dayOffset = 0; dayOffset < 7; dayOffset++) {
          const date = addDaysISO(cursorWeekStart, dayOffset);
          if (date < periodStart || date > periodEnd) {
            row.push(
              { value: "", style: 0 },
              { value: "", style: 0 },
            );
            continue;
          }

          const absence = approvedAbsenceForDate(
            db.availabilityEvents,
            employee.id,
            date,
          );
          if (absence) {
            row.push(
              { value: String(absence.type || "AUSENCIA").toUpperCase(), style: 16 },
              { value: -1, style: 16 },
            );
            continue;
          }
          const assignment = employeeAssignments.find((item) => item.date === date);
          if (!assignment) {
            row.push({ value: "Descanso", style: 7 }, { value: -1, style: 7 });
            continue;
          }

          row.push(
            {
              value: formatAssignmentSchedule(assignment),
              style: 5,
              fillColor: shiftColors.get(assignment.templateId),
            },
            {
              value: resolveSourceId(
                assignment,
                templatesById.get(assignment.templateId),
                date,
              ),
              style: 5,
              fillColor: shiftColors.get(assignment.templateId),
            },
          );
        }
        rows.push(row);
      });
      rows.push([]);
      cursorWeekStart = addDaysISO(cursorWeekStart, 7);
    }

    return {
      name: `Programacion ${monthName} ${monthYear}`,
      mode: "raw",
      rows,
      merges,
      widths: [22, 10, 18, 8, 18, 8, 18, 8, 18, 8, 18, 8, 18, 8, 18, 8],
      rowHeights: Array(rows.length).fill(24),
      autoFilter: false,
      freezeRows: 2,
      monthStart,
      monthEnd,
      monthCount: monthStarts.length,
    };
  });

  return {
    sheets,
    start: activeRange.start,
    end: activeRange.end,
    actualMonthCount: sheets.length,
  };
}

function monthlyCellValue(cell) {
  return cell && typeof cell === "object" && "value" in cell
    ? cell.value
    : cell;
}

function monthlyWeeks(sheetData) {
  const rows = Array.isArray(sheetData.rows) ? sheetData.rows : [];
  const weeks = [];
  for (let index = 0; index < rows.length; index++) {
    const title = monthlyCellValue(rows[index]?.[0]);
    if (typeof title !== "string" || !/^Semana\s+\d+\s*:/i.test(title))
      continue;
    const headers = rows[index + 1] || [];
    const employees = [];
    for (let rowIndex = index + 2; rowIndex < rows.length; rowIndex++) {
      const row = rows[rowIndex];
      if (!Array.isArray(row) || !row.length) break;
      employees.push(row);
    }
    weeks.push({ title, headers: headers.map(monthlyCellValue), employees });
    index += employees.length + 1;
  }
  return weeks;
}

function copyMonthlyWorksheetTemplate(source, target) {
  target.properties = structuredClone(source.properties);
  target.pageSetup = structuredClone(source.pageSetup);
  target.pageMargins = structuredClone(source.pageMargins);
  target.headerFooter = structuredClone(source.headerFooter);
  target.views = structuredClone(source.views);
  source.columns.forEach((column, index) => {
    target.getColumn(index + 1).width = column.width;
    target.getColumn(index + 1).hidden = column.hidden;
  });
  source.eachRow({ includeEmpty: true }, (sourceRow) => {
    const targetRow = target.getRow(sourceRow.number);
    targetRow.height = sourceRow.height;
    for (let column = 1; column <= source.columnCount; column++) {
      const sourceCell = sourceRow.getCell(column);
      const targetCell = targetRow.getCell(column);
      targetCell.value = sourceCell.value;
      targetCell.style = structuredClone(sourceCell.style);
    }
  });
  for (const merge of source.model.merges || []) target.mergeCells(merge);
}

async function normalizeMonthlyWorkbookXml(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const sheetPaths = Object.keys(zip.files).filter((filePath) =>
    /^xl\/worksheets\/sheet\d+\.xml$/.test(filePath),
  );
  for (const filePath of sheetPaths) {
    const file = zip.file(filePath);
    if (!file) continue;
    const xml = await file.async("string");
    const normalizedXml = xml.replace(
      /(<sheetPr\b[^>]*>)([\s\S]*?)(<\/sheetPr>)/g,
      (match, openTag, body, closeTag) => {
        const outline = body.match(/<outlinePr\b[^>]*\/>/)?.[0] || "";
        const pageSetup = body.match(/<pageSetUpPr\b[^>]*\/>/)?.[0] || "";
        if (!outline || !pageSetup) return match;
        const remainder = body
          .replace(/<outlinePr\b[^>]*\/>/, "")
          .replace(/<pageSetUpPr\b[^>]*\/>/, "");
        return `${openTag}${outline}${pageSetup}${remainder}${closeTag}`;
      },
    );
    zip.file(filePath, normalizedXml);
  }
  return zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
}

export async function buildMonthlyWorkbook(sheetsData = [], db = {}) {
  const sheetList = Array.isArray(sheetsData) ? sheetsData : [];
  const employees = Array.isArray(db.employees) ? db.employees : [];
  if (!sheetList.length)
    throw new Error("No hay meses para generar el reporte mensual.");

  const templateWorkbook = new ExcelJS.Workbook();
  await templateWorkbook.xlsx.readFile(MONTHLY_TEMPLATE_PATH);
  const templateSheet = templateWorkbook.getWorksheet("Detalle Semanal");
  const templateNotesSheet = templateWorkbook.getWorksheet("Notas");
  if (!templateSheet || !templateNotesSheet)
    throw new Error("La plantilla mensual debe contener Detalle Semanal y Notas.");
  const workbook = templateWorkbook;

  const titleStyles = Array.from({ length: 16 }, (_, index) =>
    structuredClone(templateSheet.getRow(1).getCell(index + 1).style),
  );
  const headerStyles = Array.from({ length: 16 }, (_, index) =>
    structuredClone(templateSheet.getRow(2).getCell(index + 1).style),
  );
  const employeeStyles = Array.from({ length: 16 }, (_, index) =>
    structuredClone(templateSheet.getRow(3).getCell(index + 1).style),
  );
  const titleHeight = templateSheet.getRow(1).height || 24;
  const headerHeight = templateSheet.getRow(2).height || 32;
  const employeeHeight = templateSheet.getRow(3).height || 34;
  const worksheetSettings = {
    properties: structuredClone(templateSheet.properties),
    pageSetup: {
      orientation: templateSheet.pageSetup.orientation,
      paperSize: templateSheet.pageSetup.paperSize,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
    pageMargins: structuredClone(templateSheet.pageMargins),
    headerFooter: structuredClone(templateSheet.headerFooter),
    views: structuredClone(templateSheet.views),
    columns: templateSheet.columns.map((column) => ({
      width: column.width,
      hidden: column.hidden,
    })),
  };
  workbook.removeWorksheet(templateSheet.id);
  workbook.removeWorksheet(templateNotesSheet.id);

  sheetList.forEach((sheetData, index) => {
    const weeks = monthlyWeeks(sheetData);
    if (weeks.length > 6)
      throw new Error("La plantilla mensual admite hasta seis bloques semanales.");
    const suffix = String(sheetData.name || `Mes ${index + 1}`)
      .replace(/^Programacion\s+/i, "")
      .replace(/^Programación\s+/i, "");
    const sheetName = `Programación ${suffix}`.slice(0, 31);
    const worksheet = workbook.addWorksheet(sheetName, {
      properties: structuredClone(worksheetSettings.properties),
      pageSetup: structuredClone(worksheetSettings.pageSetup),
      views: structuredClone(worksheetSettings.views),
    });
    worksheet.pageSetup = structuredClone(worksheetSettings.pageSetup);
    worksheet.pageMargins = structuredClone(worksheetSettings.pageMargins);
    worksheet.headerFooter = structuredClone(worksheetSettings.headerFooter);
    worksheetSettings.columns.forEach((column, columnIndex) => {
      worksheet.getColumn(columnIndex + 1).width = column.width;
      worksheet.getColumn(columnIndex + 1).hidden = column.hidden;
    });
    let rowNumber = 1;
    weeks.forEach((week, weekIndex) => {
      const titleRow = worksheet.getRow(rowNumber++);
      titleRow.values = Array(16).fill(null);
      titleRow.height = titleHeight;
      titleStyles.forEach((style, styleIndex) => {
        titleRow.getCell(styleIndex + 1).style = structuredClone(style);
      });
      titleRow.getCell(1).value = week.title
        .replace(/^Semana\s+\d+/i, `SEMANA ${weekIndex + 1}`);
      worksheet.mergeCells(titleRow.number, 1, titleRow.number, 16);

      const headerRow = worksheet.getRow(rowNumber++);
      headerRow.values = Array(16).fill(null);
      headerRow.height = headerHeight;
      headerStyles.forEach((style, styleIndex) => {
        headerRow.getCell(styleIndex + 1).style = structuredClone(style);
      });
      week.headers.slice(0, 16).forEach((value, cellIndex) => {
        const label =
          cellIndex >= 2 && cellIndex % 2 === 0 && typeof value === "string"
            ? value.replace(/^(\S+)\s+(\d{2}\/\d{2})$/, "$1\n$2")
            : value;
        headerRow.getCell(cellIndex + 1).value = label ?? "";
      });

      week.employees.forEach((employee) => {
        const employeeRow = worksheet.getRow(rowNumber++);
        employeeRow.values = Array(16).fill(null);
        employeeRow.height = employeeHeight;
        employeeStyles.forEach((style, styleIndex) => {
          employeeRow.getCell(styleIndex + 1).style = structuredClone(style);
        });
        employee.slice(0, 16).forEach((value, cellIndex) => {
          const cell = employeeRow.getCell(cellIndex + 1);
          cell.value = monthlyCellValue(value) ?? "";
          if (value && typeof value === "object" && value.fillColor) {
            cell.fill = {
              type: "pattern",
              pattern: "solid",
              fgColor: { argb: value.fillColor },
            };
          }
        });
      });
    });

    worksheet.views = [
      {
        state: "frozen",
        xSplit: 2,
        ySplit: 2,
        topLeftCell: "C3",
      },
    ];
    worksheet.pageSetup.printArea = `A1:P${rowNumber - 1}`;
    worksheet.pageSetup.fitToPage = true;
    worksheet.pageSetup.fitToWidth = 1;
    worksheet.pageSetup.fitToHeight = 0;
  });

  const notesSheet = workbook.addWorksheet("Notas");
  copyMonthlyWorksheetTemplate(templateNotesSheet, notesSheet);
  const firstSheet = sheetList[0];
  const lastSheet = sheetList[sheetList.length - 1];
  notesSheet.getCell("B3").value =
    firstSheet.monthStart && lastSheet.monthEnd
      ? `${formatDateDMY(firstSheet.monthStart)} - ${formatDateDMY(lastSheet.monthEnd)}`
      : "No disponible";
  notesSheet.getCell("B5").value = `${employees.length} colaboradores`;

  const buffer = await workbook.xlsx.writeBuffer();
  return normalizeMonthlyWorkbookXml(buffer);
}

export function buildMonthlyMatrixSheets({
  employees = [],
  assignments = [],
  availabilityEvents = [],
  templates = [],
  from,
  to,
}) {
  if (!isValidISODate(from) || !isValidISODate(to) || to < from) {
    return { sheets: [], error: "Indica un período válido." };
  }

  const templatesById = new Map(
    (templates || []).map((template) => [template.id, template]),
  );
  const assignmentByKey = new Map();
  for (const assignment of assignments || []) {
    if (assignment.status === "CANCELADO") continue;
    const key = `${assignment.employeeId}|${assignment.date}`;
    if (!assignmentByKey.has(key)) assignmentByKey.set(key, assignment);
  }

  const allEmployees = (employees || []).filter(Boolean);
  const sheets = [];
  let cursor = new Date(`${from}T12:00:00`);
  const rangeEnd = new Date(`${to}T12:00:00`);

  while (cursor <= rangeEnd && sheets.length < 3) {
    const year = cursor.getFullYear();
    const month = cursor.getMonth();
    const monthPrefix = `${year}-${padMonthDay(month + 1)}`;
    const monthStart = `${monthPrefix}-01`;
    const monthEnd = `${monthPrefix}-${padMonthDay(new Date(year, month + 1, 0).getDate())}`;
    const numberOfDays = Number(monthEnd.slice(-2));
    const monthName = cursor.toLocaleString("es-MX", { month: "long" });
    const rows = [
      [
        {
          value: `MATRIZ DE TURNOS -- ${monthName.toUpperCase()} ${year}`,
          style: 3,
        },
        ...Array.from({ length: 31 }, () => ({ value: "", style: 3 })),
      ],
      [
        { value: "CC", style: 3 },
        ...Array.from({ length: 31 }, (_, index) => ({
          value: index + 1,
          style: 3,
        })),
      ],
    ];

    for (const employee of allEmployees) {
      const row = [{ value: employee.document || "", style: 0 }];
      for (let day = 1; day <= 31; day++) {
        if (day > numberOfDays) {
          row.push({ value: "", style: 0 });
          continue;
        }
        const date = `${monthPrefix}-${padMonthDay(day)}`;
        if (date < from || date > to) {
          row.push({ value: "", style: 0 });
          continue;
        }
        const absence = approvedAbsenceForDate(
          availabilityEvents,
          employee.id,
          date,
        );
        if (absence) {
          row.push({ value: -1, style: 16 });
          continue;
        }
        const assignment = assignmentByKey.get(`${employee.id}|${date}`);
        if (!assignment) {
          row.push({ value: -1, style: 7 });
          continue;
        }
        const template = templatesById.get(assignment.templateId);
        row.push({
          value: resolveSourceId(assignment, template, date),
          style: styleForShift(assignment.templateId, template, assignment.group),
        });
      }
      rows.push(row);
    }

    sheets.push({
      name: `Matriz ${monthName} ${year}`,
      mode: "raw",
      rows,
      merges: ["A1:AF1"],
      widths: [16, ...Array.from({ length: 31 }, () => 5)],
      rowHeights: [24, 20, ...allEmployees.map(() => 20)],
      freezeRows: 2,
      autoFilter: false,
      monthStart,
      monthEnd,
    });
    cursor = new Date(year, month + 1, 1);
  }

  return { sheets };
}

export function buildMonthlyMatrixWorkbook(options) {
  const { sheets, error } = buildMonthlyMatrixSheets(options);
  if (error) throw new Error(error);
  return buildWorkbook({ sheets });
}

export function buildAssignmentsSheet(assignments, employees = []) {
  const employeesById = employeeIndex(employees);
  return {
    name: "Planeación",
    title: "Planeación de turnos",
    headers: [
      "Fecha",
      "Día",
      "Colaborador",
      "Documento",
      "Jornada",
      "Grupo",
      "Horario",
      "Horas",
      "Estado",
      "Origen",
      "Bloqueado",
    ],
    widths: [12, 11, 26, 16, 22, 18, 34, 8, 13, 12, 10],
    rows: sortAssignments(assignments).map((assignment) => [
      assignment.date,
      DAY_NAMES[getDayOfWeek(assignment.date)],
      assignment.employeeName || employeesById.get(assignment.employeeId)?.name,
      employeesById.get(assignment.employeeId)?.document || "",
      assignment.templateName,
      assignment.group,
      formatTimeRange(assignment.intervals),
      roundHours(assignment.workMinutes || 0),
      STATUS_LABELS[assignment.status] || assignment.status,
      SOURCE_LABELS[assignment.source] || assignment.source || "",
      assignment.protected ? "Sí" : "No",
    ]),
  };
}

export function buildAbsencesSheet(availabilityEvents, employees = []) {
  const employeesById = employeeIndex(employees);
  return {
    name: "Ausencias",
    title: "Vacaciones, incapacidades y permisos",
    headers: [
      "Colaborador",
      "Documento",
      "Tipo",
      "Desde",
      "Hasta",
      "Días",
      "Detalle",
      "Estado",
      "Solicitado por",
      "Fecha solicitud",
      "Revisado por",
      "Fecha revisión",
    ],
    widths: [26, 16, 22, 12, 12, 7, 40, 12, 22, 18, 22, 18],
    rows: [...availabilityEvents]
      .sort((first, second) =>
        first.startDate.localeCompare(second.startDate),
      )
      .map((event) => [
        event.employeeName || employeesById.get(event.employeeId)?.name,
        employeesById.get(event.employeeId)?.document || "",
        event.type,
        event.startDate,
        event.endDate,
        countInclusiveDays(event.startDate, event.endDate),
        event.description || "",
        event.status,
        event.requesterName || "",
        event.createdAt ? event.createdAt.slice(0, 10) : "",
        event.reviewerName || "",
        event.reviewedAt ? event.reviewedAt.slice(0, 10) : "",
      ]),
  };
}

export function buildEmployeesSheet(employees) {
  return {
    name: "Colaboradores",
    title: "Colaboradores registrados",
    headers: [
      "Nombre",
      "Documento",
      "Correo",
      "Cargo",
      "Estado",
      "Fecha de alta",
    ],
    widths: [30, 18, 32, 22, 12, 18],
    rows: [...employees]
      .sort((first, second) => first.name.localeCompare(second.name))
      .map((employee) => [
        employee.name,
        employee.document || "",
        employee.email || "",
        employee.position || "",
        employee.active ? "Activo" : "Inactivo",
        employee.createdAt ? employee.createdAt.slice(0, 10) : "",
      ]),
  };
}

export function buildPlanningReport({
  employees = [],
  assignments = [],
  availabilityEvents = [],
  templates = [],
  settings = {},
  from,
  to,
}) {
  const activeEmployees = employees.filter(
    (employee) => employee && employee.active !== false,
  );
  const templateById = new Map(
    (templates || []).map((template) => [template.id, template]),
  );
  const groupForAssignment = (assignment) =>
    coverageGroup(
      assignment.templateId,
      templateById.get(assignment.templateId) || {
        group: assignment.group,
      },
    );
  const approvedAbsenceForAssignment = (assignment) =>
    availabilityEvents.find(
      (event) =>
        event.status === "APROBADA" &&
        assignmentOverlapsAvailability(assignment, event),
    );
  const inRangeAssignments = assignments.filter(
    (assignment) =>
      assignment.status !== "CANCELADO" &&
      assignment.date >= from &&
      assignment.date <= to,
  );
  const absenceConflicts = inRangeAssignments
    .map((assignment) => ({
      assignment,
      absence: approvedAbsenceForAssignment(assignment),
    }))
    .filter((conflict) => Boolean(conflict.absence));
  // Un turno que se cruza con una ausencia aprobada no cuenta como cobertura
  // ni como carga efectiva: la persona no puede cumplirlo.
  const relevantAssignments = inRangeAssignments.filter(
    (assignment) => !approvedAbsenceForAssignment(assignment),
  );
  const relevantAbsences = availabilityEvents.filter(
    (event) =>
      !["RECHAZADA", "CANCELADA"].includes(event.status) &&
      event.startDate <= to &&
      event.endDate >= from,
  );
  const maxWeeklyHours = Number(settings.maxWeeklyHours || 0);
  // Para detectar excesos semanales se consideran las semanas completas que
  // cubren el período; de lo contrario un reporte que inicia en miércoles
  // ocultaría las horas trabajadas el lunes y martes de esa misma semana.
  const weeklyRangeFrom = getWeekStart(from);
  const weeklyRangeTo = addDaysISO(getWeekStart(to), 6);
  const weeklyAssignments = assignments.filter(
    (assignment) =>
      assignment.status !== "CANCELADO" &&
      assignment.date >= weeklyRangeFrom &&
      assignment.date <= weeklyRangeTo &&
      !approvedAbsenceForAssignment(assignment),
  );

  const perEmployee = activeEmployees.map((employee) => {
    const ownAssignments = relevantAssignments.filter(
      (assignment) => assignment.employeeId === employee.id,
    );
    const ownWeeklyAssignments = weeklyAssignments.filter(
      (assignment) => assignment.employeeId === employee.id,
    );
    const ownAbsences = relevantAbsences.filter(
      (event) => event.employeeId === employee.id,
    );
    const minutes = ownAssignments.reduce(
      (total, assignment) => total + (assignment.workMinutes || 0),
      0,
    );
    const weeklyMinutes = new Map();
    for (const assignment of ownWeeklyAssignments) {
      const weekKey = getWeekStart(assignment.date);
      weeklyMinutes.set(
        weekKey,
        (weeklyMinutes.get(weekKey) || 0) + (assignment.workMinutes || 0),
      );
    }
    const overtimeWeeks = [...weeklyMinutes.entries()]
      .filter(([, weekMinutes]) => weekMinutes > maxWeeklyHours * 60)
      .map(([weekStart, weekMinutes]) => ({
        weekStart,
        hours: roundHours(weekMinutes),
      }));

    return {
      employeeId: employee.id,
      name: employee.name,
      document: employee.document || "",
      position: employee.position || "",
      assignments: ownAssignments.length,
      hours: roundHours(minutes),
      nights: ownAssignments.filter(
        (assignment) => groupForAssignment(assignment) === NOCHE,
      ).length,
      sundays: ownAssignments.filter(
        (assignment) => getDayOfWeek(assignment.date) === 0,
      ).length,
      weekendDays: ownAssignments.filter((assignment) =>
        [0, 6].includes(getDayOfWeek(assignment.date)),
      ).length,
      absences: ownAbsences.length,
      absenceDays: ownAbsences.reduce(
        (total, event) =>
          total +
          countInclusiveDays(
            event.startDate < from ? from : event.startDate,
            event.endDate > to ? to : event.endDate,
          ),
        0,
      ),
      pendingAbsences: ownAbsences.filter(
        (event) => event.status === "PENDIENTE",
      ).length,
      overtimeWeeks,
    };
  });

  const daily = [];
  for (
    let currentDate = from;
    currentDate <= to;
    currentDate = addDaysISO(currentDate, 1)
  ) {
    const dayAssignments = relevantAssignments.filter(
      (assignment) => assignment.date === currentDate,
    );
    daily.push({
      date: currentDate,
      day: DAY_NAMES[getDayOfWeek(currentDate)],
      total: dayAssignments.length,
      morning: dayAssignments.filter(
        (assignment) => groupForAssignment(assignment) === MANANA,
      ).length,
      afternoon: dayAssignments.filter(
        (assignment) => groupForAssignment(assignment) === TARDE,
      ).length,
      night: dayAssignments.filter(
        (assignment) => groupForAssignment(assignment) === NOCHE,
      ).length,
      absences: relevantAbsences.filter(
        (event) =>
          event.status === "APROBADA" &&
          currentDate >= event.startDate &&
          currentDate <= event.endDate,
      ).length,
    });
  }

  const totals = {
    assignments: relevantAssignments.length,
    hours: roundHours(
      relevantAssignments.reduce(
        (total, assignment) => total + (assignment.workMinutes || 0),
        0,
      ),
    ),
    nights: relevantAssignments.filter(
      (assignment) => groupForAssignment(assignment) === NOCHE,
    ).length,
    sundays: relevantAssignments.filter(
      (assignment) => getDayOfWeek(assignment.date) === 0,
    ).length,
    absences: relevantAbsences.length,
    approvedAbsences: relevantAbsences.filter(
      (event) => event.status === "APROBADA",
    ).length,
    pendingAbsences: relevantAbsences.filter(
      (event) => event.status === "PENDIENTE",
    ).length,
    employees: activeEmployees.length,
    conflicts: absenceConflicts.length,
  };

  const warnings = [];
  for (const conflict of absenceConflicts)
    warnings.push(
      `${conflict.assignment.employeeName || conflict.assignment.employeeId}: turno ${conflict.assignment.templateName || conflict.assignment.templateId} del ${conflict.assignment.date} durante ${conflict.absence.type} aprobada (${conflict.absence.startDate} a ${conflict.absence.endDate}); no cuenta para la cobertura.`,
    );
  for (const employee of perEmployee) {
    for (const overtimeWeek of employee.overtimeWeeks)
      warnings.push(
        `${employee.name}: ${overtimeWeek.hours} h en la semana del ${overtimeWeek.weekStart} (límite ${maxWeeklyHours} h).`,
      );
  }
  const employeesWithoutAssignments = perEmployee.filter(
    (employee) => employee.assignments === 0,
  );
  if (employeesWithoutAssignments.length)
    warnings.push(
      `${employeesWithoutAssignments.length} colaborador(es) sin turnos en el período: ${employeesWithoutAssignments
        .map((employee) => employee.name)
        .join(", ")}.`,
    );
  const uncoveredDays = daily.filter((day) => day.total === 0);
  if (uncoveredDays.length)
    warnings.push(
      `${uncoveredDays.length} día(s) sin ninguna asignación en el período (${uncoveredDays
        .slice(0, 5)
        .map((day) => day.date)
        .join(", ")}${uncoveredDays.length > 5 ? "…" : ""}).`,
    );

  const coverageValidation = validateCoverage({
    assignments: relevantAssignments,
    employees,
    availabilityEvents,
    templates,
    settings,
    coverage: settings.coverage,
    from,
    to,
  });
  const warningSet = new Set(warnings);
  for (const issue of coverageValidation.issues) {
    if (warningSet.has(issue.message)) continue;
    warningSet.add(issue.message);
    warnings.push(issue.message);
  }

  return {
    from,
    to,
    days: daily.length,
    maxWeeklyHours,
    coverage: coverageValidation.rules,
    coverageIssues: coverageValidation.issues,
    conflicts: absenceConflicts.map(({ assignment, absence }) => ({
      assignmentId: assignment.id,
      employeeId: assignment.employeeId,
      employeeName: assignment.employeeName,
      date: assignment.date,
      templateName: assignment.templateName,
      status: assignment.status,
      absenceType: absence.type,
      absenceFrom: absence.startDate,
      absenceTo: absence.endDate,
    })),
    totals,
    perEmployee,
    daily,
    warnings,
  };
}

function formatDateDMY(dateString) {
  const [year, month, day] = dateString.split("-");
  return `${day}/${month}/${year}`;
}

function formatDateDM(dateString) {
  const [, month, day] = dateString.split("-");
  return `${day}/${month}`;
}

function normalizeHourMinute(value) {
  const text = String(value || "");
  const match = text.match(/^0?(\d{1,2}):(\d{2})$/);
  if (!match) return text;
  return `${String(Number(match[1]))}:${match[2]}`;
}

function formatIntervalForReport(interval) {
  if (!interval) return "Descanso";
  const end = normalizeHourMinute(String(interval.end || "").replace("+1", ""));
  const start = normalizeHourMinute(interval.start);
  return `${start}-${end}${interval.overnight ? " (sig.)" : ""}`;
}

function formatAssignmentSchedule(assignment) {
  if (!assignment || !Array.isArray(assignment.intervals)) return "Descanso";
  if (!assignment.intervals.length) return "Descanso";
  return assignment.intervals.map(formatIntervalForReport).join(", ");
}


const SHIFT_STYLE_BY_TEMPLATE_ID = {
  "manana-1": 8,
  "manana-2": 9,
  "manana-3": 10,
  "domingo-especial": 11,
  "sin-sabado": 12,
  "tarde": 13,
  "tarde-1": 14,
  "noche": 15,
};

function styleForShift(templateId, template, group) {
  if (templateId && SHIFT_STYLE_BY_TEMPLATE_ID[templateId]) return SHIFT_STYLE_BY_TEMPLATE_ID[templateId];
  const name = String(template?.name || templateId || "").toLowerCase();
  if (name.includes("noche")) return 15;
  if (name.includes("domingo")) return 11;
  if (name.includes("sin s")) return 12;
  if (name.includes("tarde 1") || templateId === "tarde-1") return 14;
  if (name.includes("tarde")) return 13;
  if (name.includes("mañana 3") || name.includes("manana 3")) return 10;
  if (name.includes("mañana 2") || name.includes("manana 2")) return 9;
  if (name.includes("mañana 1") || name.includes("manana 1")) return 8;
  const g = String(group || template?.group || "").toLowerCase();
  if (g.includes("noche")) return 15;
  if (g.includes("tarde")) return 13;
  if (g.includes("domingo")) return 11;
  if (g.includes("mañ") || g.includes("manan")) return 8;
  return 5;
}

function resolveSourceId(assignment, template, dateString) {
  if (!template) return -1;
  const day = getDayOfWeek(dateString);
  const sourceIds = template.sourceIds || {};
  if (sourceIds[day] !== undefined) return sourceIds[day];
  if (sourceIds[String(day)] !== undefined) return sourceIds[String(day)];
  return -1;
}

function findFullWeekAbsence(availabilityEvents, employeeId, weekStart, weekEnd) {
  const events = (availabilityEvents || [])
    .filter(
      (event) =>
        event.employeeId === employeeId &&
        !["RECHAZADA", "CANCELADA"].includes(event.status) &&
        event.startDate <= weekStart &&
        event.endDate >= weekEnd,
    )
    .sort((a, b) => (b.status === "APROBADA" ? 1 : 0) - (a.status === "APROBADA" ? 1 : 0));
  if (!events.length) return null;
  const event = events[0];
  const label = String(event.type || "Ausencia").toUpperCase();
  return {
    label: event.status === "PENDIENTE" ? `${label} (PENDIENTE)` : label,
    approved: event.status === "APROBADA",
  };
}

export function buildWeeklyDetailSheet({
  employees = [],
  assignments = [],
  availabilityEvents = [],
  templates = [],
  from,
  to,
  titlePrefix = "Semana",
}) {
  const templateById = new Map((templates || []).map((t) => [t.id, t]));
  // Mantener el orden original de colaboradores para respetar la estructura del reporte.
  const activeEmployees = [...(employees || [])].filter(
    (employee) => employee && employee.active !== false,
  );

  const assignmentByKey = new Map();
  for (const assignment of assignments || []) {
    if (assignment.status === "CANCELADO") continue;
    const key = `${assignment.employeeId}|${assignment.date}`;
    if (!assignmentByKey.has(key)) assignmentByKey.set(key, assignment);
  }

  const start = isValidISODate(from) ? from : "0000-01-01";
  const end = isValidISODate(to) ? to : "9999-12-31";
  let cursor = getWeekStart(start < end ? start : end);
  // if range starts mid-week, keep that week start
  const rangeEnd = end;
  const rows = [];
  const merges = [];
  let weekIndex = 0;

  while (cursor <= rangeEnd) {
    weekIndex += 1;
    const weekStart = cursor;
    const weekEnd = addDaysISO(weekStart, 6);
    const displayStart = weekStart < start ? start : weekStart;
    const displayEnd = weekEnd > rangeEnd ? rangeEnd : weekEnd;
    const titleRowIndex = rows.length + 1;
    rows.push([{ value: `${titlePrefix} ${weekIndex}: ${formatDateDMY(displayStart)} - ${formatDateDMY(displayEnd)}`, style: 4 }]);
    merges.push(`A${titleRowIndex}:O${titleRowIndex}`);

    const header = [{ value: "Persona", style: 4 }, { value: "ID", style: 4 }];
    const dayNames = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
    for (let i = 0; i < 7; i++) {
      const dayDate = addDaysISO(weekStart, i);
      header.push({ value: `${dayNames[i]}\n${formatDateDM(dayDate)}`, style: 3 });
      header.push({ value: "ID", style: 4 });
    }
    rows.push(header);

    for (const employee of activeEmployees) {
      const fullWeekAbsence = findFullWeekAbsence(
        availabilityEvents,
        employee.id,
        weekStart,
        weekEnd,
      );
      if (fullWeekAbsence) {
        const rowIndex = rows.length + 1;
        const row = [
          { value: employee.name, style: 0 },
          {
            value: fullWeekAbsence.approved ? -1 : fullWeekAbsence.label,
            style: fullWeekAbsence.approved ? 16 : 6,
          },
          { value: fullWeekAbsence.label, style: 6 },
        ];
        for (let i = 3; i < 15; i++) row.push({ value: "", style: 6 });
        rows.push(row);
        merges.push(`C${rowIndex}:O${rowIndex}`);
        continue;
      }
      const row = [{ value: employee.name, style: 0 }];
      for (let i = 0; i < 7; i++) {
        const dayDate = addDaysISO(weekStart, i);
        if (dayDate < start || dayDate > rangeEnd) {
          row.push({ value: "", style: 0 }, { value: "", style: 0 });
          continue;
        }
        const dayAbsence = approvedAbsenceForDate(
          availabilityEvents,
          employee.id,
          dayDate,
        );
        if (dayAbsence) {
          row.push(
            { value: -1, style: 16 },
            { value: String(dayAbsence.type || "Ausencia"), style: 16 },
          );
          continue;
        }
        const assignment = assignmentByKey.get(`${employee.id}|${dayDate}`);
        if (!assignment) {
          row.push({ value: -1, style: 7 }, { value: "Descanso", style: 7 });
          continue;
        }
        const template = templateById.get(assignment.templateId);
        const sourceId = resolveSourceId(assignment, template, dayDate);
        const shiftStyle = styleForShift(assignment.templateId, template, assignment.group);
        row.push(
          { value: sourceId, style: shiftStyle },
          { value: formatAssignmentSchedule(assignment), style: shiftStyle },
        );
      }
      rows.push(row);
    }
    rows.push([]); // separador entre semanas
    cursor = addDaysISO(weekEnd, 1);
    if (weekIndex > 60) break; // seguridad
  }

  return {
    name: "Detalle Semanal",
    mode: "raw",
    rows,
    merges,
    widths: [22, 8, 18, 8, 18, 8, 18, 8, 18, 8, 18, 8, 16, 8, 22],
    autoFilter: false,
    freezeRows: 0,
  };
}

export function buildAssignmentsWorkbook({
  assignments,
  employees,
  availabilityEvents = [],
  templates = [],
  from,
  to,
}) {
  return buildWorkbook({
    sheets: [
      buildWeeklyDetailSheet({
        employees,
        assignments,
        availabilityEvents,
        templates,
        from,
        to,
      }),
    ],
  });
}

export function buildAbsencesWorkbook({ availabilityEvents, employees }) {
  return buildWorkbook({
    sheets: [buildAbsencesSheet(availabilityEvents, employees)],
  });
}

export function buildEmployeesWorkbook({ employees }) {
  return buildWorkbook({
    sheets: [buildEmployeesSheet(employees)],
  });
}

export function buildEmployeeWorkbook({
  employee,
  assignments,
  availabilityEvents,
}) {
  return buildWorkbook({
    sheets: [
      {
        ...buildAssignmentsSheet(assignments, [employee]),
        name: "Turnos",
        title: `Turnos de ${employee.name}`,
      },
      {
        ...buildAbsencesSheet(availabilityEvents, [employee]),
        name: "Ausencias",
        title: `Ausencias de ${employee.name}`,
      },
    ],
  });
}

export function buildReportWorkbook({
  report,
  employees,
  assignments,
  availabilityEvents = [],
  templates = [],
  from,
  to,
}) {
  const summaryRows = [
    ["Período", `${report.from} a ${report.to}`],
    ["Días del período", report.days],
    ["Colaboradores activos", report.totals.employees],
    ["Asignaciones", report.totals.assignments],
    ["Horas programadas", report.totals.hours],
    ["Turnos nocturnos", report.totals.nights],
    ["Domingos programados", report.totals.sundays],
    ["Ausencias registradas", report.totals.absences],
    ["Ausencias aprobadas", report.totals.approvedAbsences],
    ["Ausencias pendientes", report.totals.pendingAbsences],
    ["Turnos en conflicto con ausencias", report.totals.conflicts || 0],
    [
      "Cobertura requerida",
      report.coverage
        ? `Tarde ${report.coverage.afternoon} / Noche ${report.coverage.night} / Mañana ${report.coverage.morning}`
        : "No configurada",
    ],
    ["Límite semanal de referencia (h)", report.maxWeeklyHours],
    ["Alertas", report.warnings.length],
  ];
  const equitySheet = {
    name: "Equidad",
    title: "Distribución por colaborador",
    headers: [
      "Colaborador",
      "Documento",
      "Cargo",
      "Turnos",
      "Horas",
      "Noches",
      "Domingos",
      "Fin de semana",
      "Ausencias",
      "Días ausencia",
      "Semanas con exceso",
    ],
    widths: [28, 16, 20, 9, 9, 9, 10, 12, 10, 12, 16],
    rows: report.perEmployee.map((employee) => [
      employee.name,
      employee.document,
      employee.position,
      employee.assignments,
      employee.hours,
      employee.nights,
      employee.sundays,
      employee.weekendDays,
      employee.absences,
      employee.absenceDays,
      employee.overtimeWeeks.length,
    ]),
  };
  const coverageSheet = {
    name: "Cobertura diaria",
    title: "Cobertura por día",
    headers: [
      "Fecha",
      "Día",
      "Total",
      "Mañana",
      "Tarde",
      "Noche",
      "Ausencias aprobadas",
    ],
    widths: [12, 11, 9, 9, 9, 9, 18],
    rows: report.daily.map((day) => [
      day.date,
      day.day,
      day.total,
      day.morning,
      day.afternoon,
      day.night,
      day.absences,
    ]),
  };
  const detailSheet = buildWeeklyDetailSheet({
    employees,
    assignments,
    availabilityEvents,
    templates,
    from: from || report.from,
    to: to || report.to,
  });
  return buildWorkbook({
    sheets: [
      detailSheet,
      {
        name: "Resumen",
        title: "Resumen de planeación",
        headers: ["Indicador", "Valor"],
        widths: [34, 34],
        rows: summaryRows,
        autoFilter: false,
      },
      equitySheet,
      coverageSheet,
      buildAssignmentsSheet(assignments, employees),
      {
        name: "Alertas",
        title: "Alertas detectadas",
        headers: ["Alerta"],
        widths: [110],
        rows: report.warnings.map((warning) => [warning]),
        autoFilter: false,
      },
    ],
  });
}
