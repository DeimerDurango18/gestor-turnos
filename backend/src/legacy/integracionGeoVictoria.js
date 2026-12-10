// Exportación compatible con las cargas masivas de GeoVictoria.
// Formatos soportados:
//  - Asignación masiva de turnos: Rut, ID Turno, Día, Mes, Año, ID Centro de Costo.
//  - Carga masiva de planificación semanal: ID, Fecha de inicio, L, M, Mi, J, V, S, D.
//  - Carga masiva de planificaciones mensual: DNI, 1..31.
import { buildWorkbook } from "./libroExcel.js";
import {
  addDaysISO,
  getDayOfWeek,
  getWeekStart,
} from "./horario.js";

const DAY_NAMES = [
  "Domingo",
  "Lunes",
  "Martes",

  "Miércoles",
  "Jueves",
  "Viernes",
  "Sábado",
];

const WEEKDAY_HEADERS = ["L", "M", "Mi", "J", "V", "S", "D"];

export function normalizeGeoVictoriaId(value) {
  return String(value ?? "")
    .replace(/[.\-\s]/g, "")
    .toUpperCase();
}

function employeeIndex(employees = []) {
  return new Map(employees.map((employee) => [employee.id, employee]));
}

function templateIndex(templates = []) {
  return new Map(templates.map((template) => [template.id, template]));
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

export function getGeoVictoriaShiftId(template, dateString) {
  const shiftId = template?.sourceIds?.[getDayOfWeek(dateString)];
  if (shiftId === undefined || shiftId === null || shiftId === "") return null;
  return shiftId;
}

function costCenterFor(employee, settings) {
  return (
    employee?.costCenterId ||
    settings?.geovictoriaCostCenterId ||
    ""
  );
}

function assignmentIndex(assignments = []) {
  const byEmployeeAndDate = new Map();
  for (const assignment of assignments) {
    if (assignment.status === "CANCELADO") continue;
    const key = `${assignment.employeeId}|${assignment.date}`;
    if (!byEmployeeAndDate.has(key)) byEmployeeAndDate.set(key, assignment);
  }
  return byEmployeeAndDate;
}

function monthsBetween(from, to) {
  const months = [];
  let currentYear = Number(from.slice(0, 4));
  let currentMonth = Number(from.slice(5, 7));
  const lastYear = Number(to.slice(0, 4));
  const lastMonth = Number(to.slice(5, 7));
  while (
    currentYear < lastYear ||
    (currentYear === lastYear && currentMonth <= lastMonth)
  ) {
    months.push({ year: currentYear, month: currentMonth });
    currentMonth++;
    if (currentMonth > 12) {
      currentMonth = 1;
      currentYear++;
    }
  }
  return months;
}

function daysInMonth(year, month) {
  return new Date(year, month, 0).getDate();
}

function monthDate(year, month, day) {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function pushIncident(incidents, message) {
  if (!incidents.includes(message)) incidents.push(message);
}

function buildExportContext({ employees, templates, settings }) {
  return {
    employeesById: employeeIndex(employees),
    templatesById: templateIndex(templates),
    settings: settings || {},
  };
}

export function buildGeoVictoriaDailyRows({
  assignments = [],
  employees = [],
  templates = [],
  settings = {},
  from,
  to,
}) {
  const { employeesById, templatesById } = buildExportContext({
    employees,
    templates,
    settings,
  });
  const incidents = [];
  const rows = [];
  for (const assignment of sortAssignments(assignments)) {
    if (assignment.status === "CANCELADO") continue;
    if (from && assignment.date < from) continue;
    if (to && assignment.date > to) continue;
    const employee = employeesById.get(assignment.employeeId);
    const template = templatesById.get(assignment.templateId);
    if (!employee) {
      pushIncident(incidents, `Asignación sin colaborador: ${assignment.id}`);
      continue;
    }
    const rut = normalizeGeoVictoriaId(employee.document);
    if (!rut) {
      pushIncident(
        incidents,
        `${employee.name}: no tiene RUT/documento configurado.`,
      );
      continue;
    }
    const shiftId = getGeoVictoriaShiftId(template, assignment.date);
    if (shiftId === null) {
      pushIncident(
        incidents,
        `${employee.name} · ${assignment.date}: el turno "${assignment.templateName}" no tiene ID de GeoVictoria para ${DAY_NAMES[getDayOfWeek(assignment.date)]}.`,
      );
      continue;
    }
    rows.push([
      rut,
      shiftId,
      Number(assignment.date.slice(8, 10)),
      Number(assignment.date.slice(5, 7)),
      Number(assignment.date.slice(0, 4)),
      costCenterFor(employee, settings),
    ]);
  }
  return { rows, incidents };
}

export function buildGeoVictoriaWeeklyRows({
  assignments = [],
  employees = [],
  templates = [],
  settings = {},
  from,
  to,
}) {
  const { employeesById, templatesById } = buildExportContext({
    employees,
    templates,
    settings,
  });
  const incidents = [];
  const byEmployeeAndDate = assignmentIndex(assignments);
  const restShiftId = settings?.geovictoriaRestShiftId ?? "";
  const firstWeek = getWeekStart(from);
  const lastWeek = getWeekStart(to);
  const weeks = [];
  for (
    let weekStart = firstWeek;
    weekStart <= lastWeek;
    weekStart = addDaysISO(weekStart, 7)
  )
    weeks.push(weekStart);
  const rows = [];
  for (const employee of employees
    .filter((savedEmployee) => savedEmployee.active !== false)
    .sort((first, second) => first.name.localeCompare(second.name))) {
    const rut = normalizeGeoVictoriaId(employee.document);
    if (!rut) {
      pushIncident(
        incidents,
        `${employee.name}: no tiene RUT/documento configurado.`,
      );
      continue;
    }
    for (const weekStart of weeks) {
      const weekDays = Array.from({ length: 7 }, (_, dayIndex) =>
        addDaysISO(weekStart, dayIndex),
      );
      const weekAssignments = weekDays
        .map((date) => byEmployeeAndDate.get(`${employee.id}|${date}`))
        .filter(Boolean);
      if (!weekAssignments.length && !restShiftId) continue;
      const dayValues = weekDays.map((date) => {
        const assignment = byEmployeeAndDate.get(`${employee.id}|${date}`);
        if (!assignment)
          return restShiftId === "" ? "" : restShiftId;
        const template = templatesById.get(assignment.templateId);
        const shiftId = getGeoVictoriaShiftId(template, date);
        if (shiftId === null) {
          pushIncident(
            incidents,
            `${employee.name} · ${date}: el turno "${assignment.templateName}" no tiene ID de GeoVictoria para ${DAY_NAMES[getDayOfWeek(date)]}.`,
          );
          return "";
        }
        return shiftId;
      });
      rows.push([rut, weekStart, ...dayValues]);
    }
  }
  return { rows, incidents };
}

export function buildGeoVictoriaMonthlyRows({
  assignments = [],
  employees = [],
  templates = [],
  settings = {},
  from,
  to,
}) {
  const { templatesById } = buildExportContext({
    employees,
    templates,
    settings,
  });
  const incidents = [];
  const byEmployeeAndDate = assignmentIndex(assignments);
  const restShiftId = settings?.geovictoriaRestShiftId ?? "";
  const rows = [];
  for (const employee of employees
    .filter((savedEmployee) => savedEmployee.active !== false)
    .sort((first, second) => first.name.localeCompare(second.name))) {
    const rut = normalizeGeoVictoriaId(employee.document);
    if (!rut) {
      pushIncident(
        incidents,
        `${employee.name}: no tiene RUT/documento configurado.`,
      );
      continue;
    }
    for (const { year, month } of monthsBetween(from, to)) {
      const numberOfDays = daysInMonth(year, month);
      const hasAssignment = Array.from(
        { length: numberOfDays },
        (_, dayIndex) =>
          byEmployeeAndDate.get(
            `${employee.id}|${monthDate(year, month, dayIndex + 1)}`,
          ),
      ).some(Boolean);
      if (!hasAssignment && !restShiftId) continue;
      const dayValues = [];
      for (let day = 1; day <= 31; day++) {
        if (day > numberOfDays) {
          dayValues.push("");
          continue;
        }
        const date = monthDate(year, month, day);
        const assignment = byEmployeeAndDate.get(`${employee.id}|${date}`);
        if (!assignment) {
          dayValues.push(restShiftId === "" ? "" : restShiftId);
          continue;
        }
        const template = templatesById.get(assignment.templateId);
        const shiftId = getGeoVictoriaShiftId(template, date);
        if (shiftId === null) {
          pushIncident(
            incidents,
            `${employee.name} · ${date}: el turno "${assignment.templateName}" no tiene ID de GeoVictoria para ${DAY_NAMES[getDayOfWeek(date)]}.`,
          );
          dayValues.push("");
          continue;
        }
        dayValues.push(shiftId);
      }
      rows.push([rut, ...dayValues]);
    }
  }
  return { rows, incidents };
}

export function buildGeoVictoriaReadiness({
  assignments = [],
  employees = [],
  templates = [],
  settings = {},
  availabilityEvents = [],
  from,
  to,
}) {
  const { employeesById, templatesById } = buildExportContext({
    employees,
    templates,
    settings,
  });
  const relevantAssignments = assignments.filter(
    (assignment) =>
      assignment.status !== "CANCELADO" &&
      assignment.date >= from &&
      assignment.date <= to,
  );
  const incidents = [];
  let exportable = 0;
  for (const assignment of relevantAssignments) {
    const employee = employeesById.get(assignment.employeeId);
    const template = templatesById.get(assignment.templateId);
    if (!employee) {
      pushIncident(incidents, `Asignación sin colaborador: ${assignment.id}`);
      continue;
    }
    if (!normalizeGeoVictoriaId(employee.document)) {
      pushIncident(
        incidents,
        `${employee.name}: no tiene RUT/documento configurado.`,
      );
      continue;
    }
    if (getGeoVictoriaShiftId(template, assignment.date) === null) {
      pushIncident(
        incidents,
        `${employee.name} · ${assignment.date}: el turno "${assignment.templateName}" no tiene ID de GeoVictoria para ${DAY_NAMES[getDayOfWeek(assignment.date)]}.`,
      );
      continue;
    }
    exportable++;
  }
  const activeEmployees = employees.filter(
    (employee) => employee.active !== false,
  );
  const employeesWithoutDocument = activeEmployees
    .filter((employee) => !normalizeGeoVictoriaId(employee.document))
    .map((employee) => employee.name);
  const employeesWithoutAssignments = activeEmployees
    .filter(
      (employee) =>
        !relevantAssignments.some(
          (assignment) => assignment.employeeId === employee.id,
        ),
    )
    .map((employee) => employee.name);
  const relevantAbsences = availabilityEvents.filter(
    (event) =>
      event.startDate <= to &&
      event.endDate >= from &&
      !["RECHAZADA", "CANCELADA"].includes(event.status),
  );
  return {
    from,
    to,
    totalAssignments: relevantAssignments.length,
    exportable,
    missingShiftId: relevantAssignments.length - exportable,
    employees: activeEmployees.length,
    employeesWithoutDocument,
    employeesWithoutAssignments,
    approvedAbsences: relevantAbsences.filter(
      (event) => event.status === "APROBADA",
    ).length,
    pendingAbsences: relevantAbsences.filter(
      (event) => event.status === "PENDIENTE",
    ).length,
    costCenterConfigured: Boolean(settings?.geovictoriaCostCenterId),
    restShiftConfigured: Boolean(settings?.geovictoriaRestShiftId),
    incidents: incidents.slice(0, 50),
  };
}

export function buildGeoVictoriaDailyWorkbook({
  assignments,
  employees,
  templates,
  settings,
  from,
  to,
}) {
  const { rows, incidents } = buildGeoVictoriaDailyRows({
    assignments,
    employees,
    templates,
    settings,
    from,
    to,
  });
  const sheets = [
    {
      name: "Asignación masiva",
      headers: [
        "Rut",
        "ID Turno",
        "Día",
        "Mes",
        "Año",
        "ID Centro de Costo",
      ],
      widths: [16, 12, 8, 8, 8, 20],
      rows,
      autoFilter: false,
    },
  ];
  if (incidents.length)
    sheets.push({
      name: "Incidencias",
      headers: ["Detalle"],
      widths: [110],
      rows: incidents.map((incident) => [incident]),
      autoFilter: false,
    });
  return buildWorkbook({ sheets });
}

export function buildGeoVictoriaWeeklyWorkbook({
  assignments,
  employees,
  templates,
  settings,
  from,
  to,
}) {
  const { rows, incidents } = buildGeoVictoriaWeeklyRows({
    assignments,
    employees,
    templates,
    settings,
    from,
    to,
  });
  const sheets = [
    {
      name: "Planificación semanal",
      headers: ["ID", "Fecha de inicio", ...WEEKDAY_HEADERS],
      widths: [16, 18, 9, 9, 9, 9, 9, 9, 9],
      rows,
      autoFilter: false,
    },
  ];
  if (incidents.length)
    sheets.push({
      name: "Incidencias",
      headers: ["Detalle"],
      widths: [110],
      rows: incidents.map((incident) => [incident]),
      autoFilter: false,
    });
  return buildWorkbook({ sheets });
}

export function buildGeoVictoriaMonthlyWorkbook({
  assignments,
  employees,
  templates,
  settings,
  from,
  to,
}) {
  const { rows, incidents } = buildGeoVictoriaMonthlyRows({
    assignments,
    employees,
    templates,
    settings,
    from,
    to,
  });
  const sheets = [
    {
      name: "Planificación mensual",
      headers: [
        "DNI",
        ...Array.from({ length: 31 }, (_, dayIndex) => String(dayIndex + 1)),
      ],
      widths: [16, ...Array.from({ length: 31 }, () => 6)],
      rows,
      autoFilter: false,
    },
  ];
  if (incidents.length)
    sheets.push({
      name: "Incidencias",
      headers: ["Detalle"],
      widths: [110],
      rows: incidents.map((incident) => [incident]),
      autoFilter: false,
    });
  return buildWorkbook({ sheets });
}
