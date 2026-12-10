// Motor de planificación semanal rotativa y equitativa.
// Reglas: el ciclo de noche inicia el sábado 21:00 y termina el sábado
// siguiente 06:00 (7 noches). Quien lo inicia trabaja de lunes a viernes en
// mañana con el turno "sin-sábado" durante la semana previa y no cubre el
// sábado de día. En días hábiles: 1 noche y 2 tardes, el resto en mañana;
// sábado con un turno para cada colaborador disponible, además de los puestos
// especiales; domingos y festivos con un responsable especial.
import { SHIFT_TEMPLATES } from "./turnos.js";
import {
  DAY_IN_MILLISECONDS,
  addDays,
  addDaysISO,
  buildIntervals,
  calculateWorkMinutes,
  findAdjacentOvernightConflict,
  findApprovedAbsence,
  getWeekStart,
  hasOvernightInterval,
  parseDateAtNoon,
  toISODateString,
} from "./horario.js";
import {
  MANANA,
  NOCHE,
  TARDE,
  coverageGroup,
  isSpecialTemplate,
  normalizeHolidays,
  resolveCoverage,
  templateHasHours,
  validateCoverage,
} from "./cobertura.js";

function minutesOf(assignment) {
  if (Number.isFinite(Number(assignment?.workMinutes)))
    return Number(assignment.workMinutes);
  return calculateWorkMinutes(assignment?.intervals || []);
}

function compareScores(first, second) {
  const length = Math.max(first.length, second.length);
  for (let index = 0; index < length; index++) {
    const a = first[index];
    const b = second[index];
    if (typeof a === "number" && typeof b === "number") {
      if (a !== b) return a - b;
      continue;
    }
    const comparison = String(a ?? "").localeCompare(String(b ?? ""));
    if (comparison) return comparison;
  }
  return 0;
}

export function generatePlan({
  startDate,
  endDate,
  employees = [],
  existing = [],
  availabilityEvents = [],
  weeklySlots = {},
  coverage = null,
  maxWeeklyHours = 0,
  minRestHours = 0,
  maxConsecutiveDays = 0,
  minWeeklyRestDays = 0,
  templates = SHIFT_TEMPLATES,
  holidays = [],
  blockedKeys = [],
}) {
  const start = parseDateAtNoon(startDate);
  const end = parseDateAtNoon(endDate);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start)
    throw new Error("Rango de fechas inválido.");
  const dayCount = Math.floor((end - start) / DAY_IN_MILLISECONDS) + 1;
  if (dayCount > 180)
    throw new Error("La planeación no puede superar 180 días (~6 meses).");

  const activeEmployees = employees.filter(
    (employee) => employee?.id && employee.active !== false,
  );
  if (!activeEmployees.length)
    throw new Error("Registra al menos un colaborador activo.");

  const templateList = templates?.length ? templates : SHIFT_TEMPLATES;
  const templateById = new Map(
    templateList.map((template) => [template.id, template]),
  );
  const rules = resolveCoverage(coverage, weeklySlots || {});
  const holidayMap = normalizeHolidays(holidays || []);
  const startKey = toISODateString(start);
  const endKey = toISODateString(end);
  const employeeById = new Map(
    activeEmployees.map((employee) => [employee.id, employee]),
  );

  const groupOfTemplate = (templateId) =>
    coverageGroup(templateId, templateById.get(templateId));
  const groupOfAssignment = (assignment) =>
    coverageGroup(
      assignment.templateId,
      templateById.get(assignment.templateId) ||
        (assignment.group ? { group: assignment.group } : undefined),
    );
  const isExcluded = (employee, templateId) =>
    Array.isArray(employee?.excludedTemplateIds) &&
    employee.excludedTemplateIds.includes(templateId);
  const holidayInfoFor = (date) => holidayMap.get(date) || null;
  const isClosedDate = (date) => {
    const holiday = holidayInfoFor(date);
    return Boolean(holiday && !holiday.operates);
  };
  const isOperatingHoliday = (date) => {
    const holiday = holidayInfoFor(date);
    return Boolean(holiday && holiday.operates);
  };
  const isSunday = (date) => parseDateAtNoon(date).getDay() === 0;
  const isSaturday = (date) => parseDateAtNoon(date).getDay() === 6;

  // --- Estado de asignaciones existentes ---
  const existingActive = (existing || [])
    .filter(
      (assignment) =>
        assignment &&
        assignment.status !== "CANCELADO" &&
        assignment.employeeId &&
        assignment.date,
    )
    .map((assignment) => ({
      ...assignment,
      intervals: Array.isArray(assignment.intervals)
        ? assignment.intervals
        : [],
      workMinutes: minutesOf(assignment),
    }));
  const planned = [];
  const assignmentsByEmployee = new Map(
    activeEmployees.map((employee) => [employee.id, []]),
  );
  const occupied = new Set();
  for (const key of blockedKeys || []) {
    const [employeeId, date] = String(key).split("|");
    if (!employeeId || !date || !assignmentsByEmployee.has(employeeId)) continue;
    occupied.add(`${employeeId}|${date}`);
    assignmentsByEmployee.get(employeeId).push({
      employeeId,
      date,
      status: "BLOQUEADO",
      intervals: [],
      templateId: null,
    });
  }
  const coverageByDate = new Map();
  const conflicts = [];
  const warnings = [];
  const warningSet = new Set();

  const warn = (message) => {
    if (!message || warningSet.has(message)) return;
    warningSet.add(message);
    warnings.push(message);
  };

  const employeeDateKey = (employeeId, date) => `${employeeId}|${date}`;
  const rememberOccupied = (assignment) => {
    occupied.add(employeeDateKey(assignment.employeeId, assignment.date));
  };
  const dayCoverage = (date) => {
    if (!coverageByDate.has(date))
      coverageByDate.set(date, { NOCHE: [], TARDE: [], MANANA: [] });
    return coverageByDate.get(date);
  };
  const addToCoverage = (assignment, absence) => {
    if (absence) return;
    const group = groupOfAssignment(assignment);
    dayCoverage(assignment.date)[group].push(assignment);
  };
  const hasAssignmentOn = (employeeId, date) =>
    (assignmentsByEmployee.get(employeeId) || []).some(
      (assignment) => assignment.date === date && assignment.status !== "CANCELADO",
    );
  const worksIntoDate = (employeeId, date) =>
    (assignmentsByEmployee.get(employeeId) || []).some(
      (assignment) =>
        assignment.status !== "CANCELADO" &&
        addDaysISO(assignment.date, 1) === date &&
        hasOvernightInterval(assignment.intervals),
    );

  // --- Historial de equidad acumulado (todo el período disponible) ---
  const blankFairness = () => ({
    minutes: 0,
    morningDays: 0,
    morningOneWeeks: new Set(),
    morningTwoWeeks: new Set(),
    lastMorningOne: null,
    lastMorningTwo: null,
    afternoonDays: 0,
    nightDays: 0,
    afternoonWeeks: new Set(),
    nightWeeks: new Set(),
    lastAfternoon: null,
    lastNight: null,
    saturdays: new Set(),
    lastSaturday: null,
    saturdayMorningNineToOne: new Set(),
    saturdayAfternoonNineToOne: new Set(),
    saturdayOneToFive: new Set(),
    saturdayFiveToNine: new Set(),
    lastSaturdayMorningNineToOne: null,
    lastSaturdayAfternoonNineToOne: null,
    lastSaturdayOneToFive: null,
    lastSaturdayFiveToNine: null,
    sundays: new Set(),
    holidays: new Set(),
    lastSunday: null,
    lastHoliday: null,
    lastSelection: null,
  });
  const fairness = new Map(
    activeEmployees.map((employee) => [employee.id, blankFairness()]),
  );
  const addFairness = (assignment, employeeId) => {
    const counters = fairness.get(employeeId);
    if (!counters) return;
    const group = groupOfAssignment(assignment);
    const date = assignment.date;
    const dayOfWeek = parseDateAtNoon(date).getDay();
    const updateLast = (key) => {
      if (!counters[key] || date > counters[key]) counters[key] = date;
    };
    counters.minutes += minutesOf(assignment);
    if (group === NOCHE) {
      counters.nightDays++;
      updateLast("lastNight");
      // Clave del ciclo: el sábado que abre las 7 noches. Así una semana de
      // noche cuenta una sola vez aunque cruce dos semanas calendario.
      counters.nightWeeks.add(addDaysISO(getWeekStart(date), -2));
    }
    if (group === TARDE) {
      if (dayOfWeek >= 1 && dayOfWeek <= 5) {
        counters.afternoonDays++;
        counters.afternoonWeeks.add(getWeekStart(date));
        updateLast("lastAfternoon");
      }
    }
    if (group === MANANA) {
      counters.morningDays++;
      if (assignment.templateId === "manana-1") {
        counters.morningOneWeeks.add(getWeekStart(date));
        updateLast("lastMorningOne");
      }
      if (["manana-2", "manana-3", "sin-sabado"].includes(assignment.templateId)) {
        counters.morningTwoWeeks.add(getWeekStart(date));
        updateLast("lastMorningTwo");
      }
    }
    if (dayOfWeek === 6) {
      counters.saturdays.add(date);
      updateLast("lastSaturday");
    }
    if (
      dayOfWeek === 5 &&
      group === NOCHE &&
      hasOvernightInterval(assignment.intervals)
    ) {
      counters.saturdays.add(addDaysISO(date, 1));
      const saturday = addDaysISO(date, 1);
      if (!counters.lastSaturday || saturday > counters.lastSaturday)
        counters.lastSaturday = saturday;
    }
    if (dayOfWeek === 0 && group !== NOCHE) {
      counters.sundays.add(date);
      updateLast("lastSunday");
    }
    if (holidayInfoFor(date)) {
      counters.holidays.add(date);
      updateLast("lastHoliday");
    }
    if (dayOfWeek === 6) {
      if (assignment.templateId === "manana-3") {
        counters.saturdayMorningNineToOne.add(date);
        updateLast("lastSaturdayMorningNineToOne");
      }
      if (assignment.templateId === "tarde-1") {
        counters.saturdayAfternoonNineToOne.add(date);
        updateLast("lastSaturdayAfternoonNineToOne");
      }
      if (assignment.templateId === "domingo-especial") {
        counters.saturdayOneToFive.add(date);
        updateLast("lastSaturdayOneToFive");
      }
      if (assignment.templateId === "tarde") {
        counters.saturdayFiveToNine.add(date);
        updateLast("lastSaturdayFiveToNine");
      }
    }
    if (group !== MANANA || dayOfWeek === 0 || dayOfWeek === 6)
      if (!counters.lastSelection || date > counters.lastSelection)
        counters.lastSelection = date;
  };

  for (const assignment of existingActive) {
    rememberOccupied(assignment);
    if (assignmentsByEmployee.has(assignment.employeeId))
      assignmentsByEmployee.get(assignment.employeeId).push(assignment);
    addFairness(assignment, assignment.employeeId);
    const absence = findApprovedAbsence(availabilityEvents, assignment);
    if (absence) {
      conflicts.push({
        assignmentId: assignment.id,
        employeeId: assignment.employeeId,
        employeeName: assignment.employeeName,
        date: assignment.date,
        templateId: assignment.templateId,
        templateName: assignment.templateName,
        status: assignment.status,
        protected: Boolean(assignment.protected),
        absenceType: absence.type,
        absenceFrom: absence.startDate,
        absenceTo: absence.endDate,
      });
      warn(
        `${assignment.employeeName || assignment.employeeId} tiene turno ${assignment.templateName || assignment.templateId} el ${assignment.date} durante una ausencia aprobada (${absence.startDate} a ${absence.endDate}).`,
      );
      continue;
    }
    addToCoverage(assignment);
  }

  const rosterFor = (employeeId) => assignmentsByEmployee.get(employeeId) || [];

  const evaluateAssignment = (
    employee,
    template,
    date,
    intervals,
    roster,
  ) => {
    if (!employee || employee.active === false)
      return { ok: false, reason: "colaborador inactivo" };
    if (isExcluded(employee, template.id))
      return { ok: false, reason: `excluido de ${template.name || template.id}` };
    const candidate = {
      employeeId: employee.id,
      date,
      intervals,
      templateId: template.id,
    };
    if (findApprovedAbsence(availabilityEvents, candidate))
      return { ok: false, reason: "ausencia aprobada" };
    if (
      roster.some(
        (assignment) =>
          assignment.date === date && assignment.status !== "CANCELADO",
      )
    )
      return { ok: false, reason: "ya tiene un turno ese día" };
    if (findAdjacentOvernightConflict(roster, candidate, [], groupOfAssignment))
      return { ok: false, reason: "solapamiento con jornada nocturna" };
    // El generador solo asigna horarios: no aplica límites de horas,
    // descansos ni días consecutivos. Esos ajustes se administran después
    // manualmente.
    return { ok: true };
  };

  const canAssign = (employee, template, date, intervals) =>
    evaluateAssignment(
      employee,
      template,
      date,
      intervals,
      rosterFor(employee.id),
    ).ok;

  const register = (employee, template, date, reason) => {
    const intervals = buildIntervals(template, date);
    if (!intervals.length) return null;
    const assignment = {
      id: `${template.id}-${employee.id}-${date}`,
      employeeId: employee.id,
      employeeName: employee.name,
      templateId: template.id,
      templateName: template.name,
      group: template.group,
      date,
      intervals,
      workMinutes: calculateWorkMinutes(intervals),
      status: "BORRADOR",
      source: "AUTOMATICA",
      protected: false,
      notes: reason || null,
    };
    planned.push(assignment);
    rememberOccupied(assignment);
    if (!assignmentsByEmployee.has(employee.id))
      assignmentsByEmployee.set(employee.id, []);
    assignmentsByEmployee.get(employee.id).push(assignment);
    addToCoverage(assignment);
    addFairness(assignment, employee.id);
    return assignment;
  };

  // --- Catálogos por día ---
  const templatesFor = (date, group) =>
    templateList.filter(
      (template) =>
        coverageGroup(template.id, template) === group &&
        templateHasHours(template, date),
    );
  const morningTemplatesFor = (date) =>
    templatesFor(date, MANANA).filter((template) => !isSpecialTemplate(template));
  const specialTemplatesFor = (date) =>
    templatesFor(date, MANANA).filter((template) => isSpecialTemplate(template));

  const morningTemplateByWeek = new Map();
  const morningTemplateUsage = new Map();
  const morningPatternUsage = new Map();
  // Empleado que inicia el ciclo nocturno el sábado al cierre de la semana en
  // curso. Solo esta persona usa el turno "sin-sábado" en las mañanas.
  let currentEntrantId = null;
  const SIN_SABADO_ID = "sin-sabado";
  const isSinSabado = (template) => template?.id === SIN_SABADO_ID;
  // Firma horaria de un turno de mañana en un día concreto: permite repartir
  // por igual entre el patrón 06:00-15:00/14:30 y el patrón 07:30-16:30/16:00
  // aunque exista más de una plantilla con el mismo horario.
  const morningPatternKey = (template, date) =>
    JSON.stringify(template.days?.[parseDateAtNoon(date).getDay()] || []);
  const morningTwoTemplateFor = (employee, date) =>
    morningTemplatesFor(date).find(
      (template) =>
        ["manana-2", "manana-3"].includes(template.id) &&
        !isExcluded(employee, template.id),
    ) || null;
  const hasMorningTwoPattern = (employee, weekStart) => {
    const preferred = morningTemplateByWeek.get(`${employee.id}|${weekStart}`);
    if (preferred) return ["manana-2", "manana-3"].includes(preferred);
    return Boolean(morningTwoTemplateFor(employee, weekStart));
  };
  for (const assignment of existingActive) {
    const template = templateById.get(assignment.templateId);
    const dayOfWeek = parseDateAtNoon(assignment.date).getDay();
    if (
      !template ||
      groupOfAssignment(assignment) !== MANANA ||
      isSpecialTemplate(template) ||
      dayOfWeek < 1 ||
      dayOfWeek > 5 ||
      !["manana-1", "manana-2", "manana-3", SIN_SABADO_ID].includes(
        template.id,
      ) ||
      findApprovedAbsence(availabilityEvents, assignment)
    )
      continue;
    const key = `${assignment.employeeId}|${getWeekStart(assignment.date)}`;
    if (!morningTemplateByWeek.has(key))
      morningTemplateByWeek.set(key, template.id);
    morningTemplateUsage.set(
      template.id,
      (morningTemplateUsage.get(template.id) || 0) + 1,
    );
    const patternKey = morningPatternKey(template, assignment.date);
    morningPatternUsage.set(
      patternKey,
      (morningPatternUsage.get(patternKey) || 0) + 1,
    );
  }
  const chooseMorningTemplate = (employee, date, weekStart) => {
    const candidates = morningTemplatesFor(date).filter(
      (template) => !isExcluded(employee, template.id) && !isSinSabado(template),
    );
    if (!candidates.length) return null;
    const key = `${employee.id}|${weekStart}`;
    const preferred = morningTemplateByWeek.get(key);
    if (preferred) {
      const match = candidates.find((template) => template.id === preferred);
      if (match) return match;
    }
    const chosen = [...candidates].sort(
      (first, second) => {
        const counters = fairness.get(employee.id);
        const weeksFor = (template) =>
          template.id === "manana-1"
            ? counters.morningOneWeeks.size
            : counters.morningTwoWeeks.size;
        const lastFor = (template) =>
          template.id === "manana-1"
            ? counters.lastMorningOne || ""
            : counters.lastMorningTwo || "";
        return (
          weeksFor(first) -
            weeksFor(second) ||
          lastFor(first).localeCompare(lastFor(second)) ||
          (morningPatternUsage.get(morningPatternKey(first, date)) || 0) -
            (morningPatternUsage.get(morningPatternKey(second, date)) || 0) ||
          (morningTemplateUsage.get(first.id) || 0) -
            (morningTemplateUsage.get(second.id) || 0) ||
          first.id.localeCompare(second.id)
        );
      },
    )[0];
    morningTemplateByWeek.set(key, chosen.id);
    return chosen;
  };
  const chooseSinSabadoTemplate = (employee, date) =>
    morningTemplatesFor(date).find(
      (template) => isSinSabado(template) && !isExcluded(employee, template.id),
    ) || null;

  const pickSpecialTemplate = (date, preference = []) => {
    const available = specialTemplatesFor(date);
    for (const templateId of preference) {
      const match = available.find((template) => template.id === templateId);
      if (match) return match;
    }
    return available[0] || null;
  };

  const scores = {
    night: (employee) => {
      const counters = fairness.get(employee.id);
      return [
        counters.nightWeeks.size,
        counters.nightDays,
        counters.minutes,
        counters.sundays.size,
        counters.holidays.size,
        counters.lastNight || "",
        employee.name,
      ];
    },
    afternoon: (employee) => {
      const counters = fairness.get(employee.id);
      return [
        counters.afternoonWeeks.size,
        counters.saturdayAfternoonNineToOne.size,
        counters.minutes,
        counters.sundays.size,
        counters.holidays.size,
        counters.saturdays.size,
        counters.nightDays,
        counters.lastAfternoon || "",
        employee.name,
      ];
    },
    sunday: (employee) => {
      const counters = fairness.get(employee.id);
      return [
        counters.sundays.size,
        counters.saturdayOneToFive.size,
        counters.holidays.size,
        counters.minutes,
        counters.saturdays.size,
        counters.nightDays,
        counters.lastSunday || "",
        employee.name,
      ];
    },
    holiday: (employee) => {
      const counters = fairness.get(employee.id);
      return [
        counters.holidays.size,
        counters.sundays.size,
        counters.minutes,
        counters.saturdays.size,
        counters.nightDays,
        counters.lastHoliday || "",
        employee.name,
      ];
    },
    saturday: (employee) => {
      const counters = fairness.get(employee.id);
      return [
        counters.saturdays.size,
        counters.lastSaturday || "",
        counters.minutes,
        counters.saturdayMorningNineToOne.size,
        employee.name,
      ];
    },
    saturdayCompanion: (employee) => {
      const counters = fairness.get(employee.id);
      return [
        counters.saturdayMorningNineToOne.size,
        counters.lastSaturdayMorningNineToOne || "",
        counters.saturdays.size,
        counters.minutes,
        employee.name,
      ];
    },
  };
  const sortByScore = (list, scorer) =>
    [...list].sort((first, second) =>
      compareScores(scorer(first), scorer(second)),
    );

  // Fechas que cubre el ciclo de noche que termina en la semana `weekStart`:
  // sábado y domingo previos + lunes a viernes de la semana.
  const nightCycleDates = (weekStart) => {
    const dates = [];
    const candidates = [
      addDaysISO(weekStart, -2),
      addDaysISO(weekStart, -1),
      ...[0, 1, 2, 3, 4].map((offset) => addDaysISO(weekStart, offset)),
    ];
    for (const date of candidates) {
      if (date < startKey || date > endKey) continue;
      if (isClosedDate(date) || isOperatingHoliday(date)) continue;
      dates.push(date);
    }
    return dates;
  };
  const nightTemplateFor = (date) => templatesFor(date, NOCHE)[0] || null;
  const canWorkNightWeek = (employee, nightDates) => {
    if (!nightDates.length) return false;
    const simulated = [...rosterFor(employee.id)];
    for (const date of nightDates) {
      const template = nightTemplateFor(date);
      if (!template) return false;
      const intervals = buildIntervals(template, date);
      const result = evaluateAssignment(
        employee,
        template,
        date,
        intervals,
        simulated,
      );
      if (!result.ok) return false;
      simulated.push({
        employeeId: employee.id,
        date,
        intervals,
        templateId: template.id,
        status: "BORRADOR",
        workMinutes: calculateWorkMinutes(intervals),
      });
    }
    return true;
  };

  // Devuelve el empleado con más noches en una lista concreta de fechas.
  const nightEmployeeForDates = (dates) => {
    const wanted = new Set(dates);
    const counts = new Map();
    for (const assignment of existingActive) {
      if (!wanted.has(assignment.date)) continue;
      if (groupOfAssignment(assignment) !== NOCHE) continue;
      counts.set(
        assignment.employeeId,
        (counts.get(assignment.employeeId) || 0) + 1,
      );
    }
    const [employeeId] =
      [...counts.entries()].sort((first, second) => second[1] - first[1])[0] ||
      [];
    return employeeId || null;
  };
  const weekdayDatesOf = (weekStart) =>
    [0, 1, 2, 3, 4].map((offset) => addDaysISO(weekStart, offset));
  const cycleStartDatesOf = (weekStart) => [
    addDaysISO(weekStart, -2),
    addDaysISO(weekStart, -1),
  ];
  const existingInWeek = (weekStart, group) => {
    const weekEnd = addDaysISO(weekStart, 6);
    return existingActive.filter(
      (assignment) =>
        assignment.date >= weekStart &&
        assignment.date <= weekEnd &&
        groupOfAssignment(assignment) === group &&
        !findApprovedAbsence(availabilityEvents, assignment),
    );
  };
  const uniqueEmployees = (assignments) => {
    const ids = new Set();
    for (const assignment of assignments) {
      if (employeeById.has(assignment.employeeId))
        ids.add(assignment.employeeId);
    }
    return [...ids];
  };
  const existingSpecialOn = (date) =>
    existingActive.find(
      (assignment) =>
        assignment.date === date &&
        groupOfAssignment(assignment) === MANANA &&
        isSpecialTemplate(templateById.get(assignment.templateId)) &&
        !findApprovedAbsence(availabilityEvents, assignment),
    ) || null;
  const specialEmployeeOn = (date) => {
    const assignment =
      (coverageByDate.get(date)?.MANANA || []).find((item) =>
        isSpecialTemplate(templateById.get(item.templateId)),
      ) || existingSpecialOn(date);
    return assignment ? employeeById.get(assignment.employeeId) || null : null;
  };

  const weekStarts = [];
  for (
    let cursor = getWeekStart(startKey);
    cursor <= endKey;
    cursor = addDaysISO(cursor, 7)
  )
    weekStarts.push(cursor);

  const firstWeekStart = weekStarts[0];
  const historyNightId = nightEmployeeForDates(
    weekdayDatesOf(addDaysISO(firstWeekStart, -7)),
  );
  if (!historyNightId && !existingActive.length)
    warn(
      "No hay historial previo: la generación inicia sin una persona que venga de noche. Confirma quién cubrió la noche antes del período.",
    );
  else if (!historyNightId)
    warn(
      `No se identificó quién venía de noche la semana anterior al ${startKey}; la transición obligatoria a tarde no puede aplicarse en la primera semana.`,
    );

  let previousWeekNightId = historyNightId;

  // --- Rotación nocturna precalculada ---
  // El ciclo de la semana W lo cubre quien inició el sábado anterior. Se
  // calculan dos semanas extra para conocer al entrante de la última semana y
  // al que iniciará el ciclo siguiente (y así no cargarle el domingo previo a
  // su semana de sin-sábado).
  const lastWeekStart = weekStarts[weekStarts.length - 1];
  const rotationWeekStarts = [
    ...weekStarts,
    addDaysISO(lastWeekStart, 7),
    addDaysISO(lastWeekStart, 14),
  ];
  const nightByWeek = new Map();
  const rotationNightWeeks = new Map();
  const rotationNightDays = new Map();
  const addRotationNight = (weekStart, employeeId, dayCount) => {
    if (!rotationNightWeeks.has(employeeId))
      rotationNightWeeks.set(employeeId, new Set());
    rotationNightWeeks.get(employeeId).add(addDaysISO(weekStart, -2));
    rotationNightDays.set(
      employeeId,
      (rotationNightDays.get(employeeId) || 0) + dayCount,
    );
  };
  const scoreForNightRotation = (employee) => {
    const counters = fairness.get(employee.id);
    return [
      counters.nightWeeks.size + (rotationNightWeeks.get(employee.id)?.size || 0),
      counters.nightDays + (rotationNightDays.get(employee.id) || 0),
      counters.minutes,
      counters.sundays.size,
      counters.holidays.size,
      counters.lastSelection || "",
      employee.name,
    ];
  };
  // Los dos últimos nocturnos no vuelven a entrar de inmediato: el que sale
  // debe cumplir la transición a tarde y el que entra no puede ser el mismo.
  const recentNighters = [historyNightId].filter(Boolean);
  for (const weekStart of rotationWeekStarts) {
    const cycleDates = nightCycleDates(weekStart);
    const existingWeekday = nightEmployeeForDates(weekdayDatesOf(weekStart));
    const existingStart = nightEmployeeForDates(cycleStartDatesOf(weekStart));
    let employee =
      employeeById.get(existingWeekday || existingStart || "") || null;
    if (!employee) {
      const eligible = activeEmployees.filter((candidate) =>
        canWorkNightWeek(candidate, cycleDates),
      );
      const excludeIds = new Set(recentNighters);
      let candidates = eligible.filter(
        (candidate) => !excludeIds.has(candidate.id),
      );
      if (!candidates.length) candidates = eligible;
      [employee] = sortByScore(candidates, scoreForNightRotation);
    }
    if (!employee && weekStart <= lastWeekStart)
      warn(
        `Semana del ${weekStart}: no hay un colaborador elegible para cubrir la noche.`,
      );
    nightByWeek.set(weekStart, employee);
    if (employee) addRotationNight(weekStart, employee.id, cycleDates.length);
    if (employee) {
      recentNighters.unshift(employee.id);
      recentNighters.length = Math.min(recentNighters.length, 2);
    }
  }

  for (const weekStart of weekStarts) {
    const weekEnd = addDaysISO(weekStart, 6);
    const weekDates = [];
    for (let date = weekStart; date <= weekEnd; date = addDaysISO(date, 1))
      if (date >= startKey && date <= endKey) weekDates.push(date);
    if (!weekDates.length) continue;
    const sundayDate = addDaysISO(weekStart, 6);
    const sundayInRange = sundayDate >= startKey && sundayDate <= endKey;

    // --- Noche de la semana ---
    // `nightEmployee` termina el ciclo el sábado de esta semana (cubre las
    // noches de lunes a viernes). `entrant` inicia el ciclo el sábado de esta
    // semana y trabaja las noches de sábado y domingo.
    const nightEmployee = nightByWeek.get(weekStart) || null;
    const entrant = nightByWeek.get(addDaysISO(weekStart, 7)) || null;
    currentEntrantId = entrant?.id || null;
    if (nightEmployee && nightEmployee.id === previousWeekNightId)
      warn(
        `Semana del ${weekStart}: ${nightEmployee.name} viene de noche y no debería repetir; no hay otra persona elegible.`,
      );
    if (!entrant && addDaysISO(weekStart, 5) <= endKey)
      warn(
        `Semana del ${weekStart}: no se identificó a quién inicia la noche el sábado ${addDaysISO(weekStart, 5)}.`,
      );

    // --- Pareja de tarde ---
    const existingAfternoonIds = uniqueEmployees(
      existingInWeek(weekStart, TARDE).filter(
        (assignment) => !isSaturday(assignment.date),
      ),
    );
    const pair = [];
    for (const employeeId of existingAfternoonIds.slice(0, rules.afternoon)) {
      if (employeeId === entrant?.id || employeeId === nightEmployee?.id)
        continue;
      const employee = employeeById.get(employeeId);
      if (employee) pair.push(employee);
    }
    const afternoonTemplates = [1, 2, 3, 4, 5]
      .map((offset) => addDaysISO(weekStart, offset - 1))
      .filter((date) => date >= startKey && date <= endKey)
      .flatMap((date) => templatesFor(date, TARDE));
    const canDoAfternoons = (employee) =>
      afternoonTemplates.some((template) => !isExcluded(employee, template.id));
    if (
      previousWeekNightId &&
      previousWeekNightId !== entrant?.id &&
      pair.length < rules.afternoon &&
      !pair.some((employee) => employee.id === previousWeekNightId)
    ) {
      const returning = employeeById.get(previousWeekNightId);
      if (returning && canDoAfternoons(returning))
        pair.unshift(returning);
      else if (returning)
        warn(
          `Semana del ${weekStart}: ${returning.name} viene de noche, pero no puede cubrir una tarde (ausencia o restricción).`,
        );
    }
    if (pair.length < rules.afternoon) {
      const blocked = new Set(
        pair
          .map((employee) => employee.id)
          .concat(nightEmployee?.id || [])
          .concat(entrant?.id || []),
      );
      const candidates = activeEmployees.filter(
        (employee) =>
          !blocked.has(employee.id) &&
          canDoAfternoons(employee) &&
          [1, 2, 3, 4, 5].every((offset) => {
            const date = addDaysISO(weekStart, offset - 1);
            return (
              date < startKey ||
              date > endKey ||
              !findApprovedAbsence(availabilityEvents, {
                employeeId: employee.id,
                date,
                intervals: [{ start: "00:00", end: "23:59" }],
              })
            );
          }),
      );
      for (const employee of sortByScore(candidates, scores.afternoon)) {
        if (pair.length >= rules.afternoon) break;
        pair.push(employee);
      }
    }
    if (pair.length < rules.afternoon)
      warn(
        `Semana del ${weekStart}: no se completaron las ${rules.afternoon} personas de tarde.`,
      );

    // --- Responsable del domingo ---
    let sundayEmployee = null;
    if (sundayInRange && !isClosedDate(sundayDate) && rules.sunday > 0) {
      const existingSunday = existingSpecialOn(sundayDate);
      if (existingSunday) {
        sundayEmployee = employeeById.get(existingSunday.employeeId) || null;
      } else {
        const specialTemplate = pickSpecialTemplate(sundayDate, [
          "domingo-especial",
          "lunes-festivo",
        ]);
        const saturday = addDaysISO(sundayDate, -1);
        const saturdayTemplate = pickSpecialTemplate(saturday, [
          "domingo-especial",
          "lunes-festivo",
        ]);
        // El entrante del ciclo siguiente trabaja sin-sábado de lunes a
        // viernes: si cubriera este domingo (14 h) perdería el lunes por
        // descanso. Se reserva para su semana previa de mañanas.
        const followingEntrant =
          nightByWeek.get(addDaysISO(weekStart, 14)) || null;
        const blocked = new Set(
          pair
            .map((employee) => employee.id)
            .concat(nightEmployee?.id || [])
            .concat(entrant?.id || [])
            .concat(followingEntrant?.id || []),
        );
        const candidates = activeEmployees.filter((employee) => {
          if (blocked.has(employee.id)) return false;
          if (!hasMorningTwoPattern(employee, weekStart)) return false;
          if (!specialTemplate || isExcluded(employee, specialTemplate.id))
            return false;
          const sundayIntervals = buildIntervals(specialTemplate, sundayDate);
          if (
            !canAssign(employee, specialTemplate, sundayDate, sundayIntervals)
          )
            return false;
          if (saturday >= startKey && saturdayTemplate) {
            const saturdayIntervals = buildIntervals(
              saturdayTemplate,
              saturday,
            );
            if (
              !canAssign(
                employee,
                saturdayTemplate,
                saturday,
                saturdayIntervals,
              )
            )
              return false;
          }
          return true;
        });
        [sundayEmployee] = sortByScore(candidates, scores.sunday);
        if (sundayEmployee) {
          const morningKey = `${sundayEmployee.id}|${weekStart}`;
          if (!morningTemplateByWeek.has(morningKey)) {
            const morningTemplate = morningTwoTemplateFor(
              sundayEmployee,
              weekStart,
            );
            if (morningTemplate)
              morningTemplateByWeek.set(morningKey, morningTemplate.id);
          }
        }
        if (!sundayEmployee)
          warn(
            `Domingo ${sundayDate}: no hay un colaborador elegible para el responsable especial.`,
          );
      }
    }

    // --- Festivos de la semana ---
    const holidayEmployees = new Map();
    for (const date of weekDates) {
      if (!isOperatingHoliday(date) || date === sundayDate) continue;
      const existingSpecial = existingSpecialOn(date);
      const previousDate = addDaysISO(date, -1);
      const sundayContinuation = isSunday(previousDate)
        ? specialEmployeeOn(previousDate)
        : null;
      if (sundayContinuation) {
        if (
          existingSpecial &&
          existingSpecial.employeeId !== sundayContinuation.id
        )
          warn(
            `Festivo ${date}: debe continuar ${sundayContinuation.name}, responsable del domingo ${previousDate}, pero ya existe una asignación para ${existingSpecial.employeeName || existingSpecial.employeeId}. Se conserva la asignación existente.`,
          );
        holidayEmployees.set(
          date,
          existingSpecial
            ? employeeById.get(existingSpecial.employeeId) || sundayContinuation
            : sundayContinuation,
        );
        continue;
      }
      if (existingSpecial) {
        const employee = employeeById.get(existingSpecial.employeeId);
        if (employee) {
          holidayEmployees.set(date, employee);
        }
        continue;
      }
      const template = pickSpecialTemplate(date, [
        "lunes-festivo",
        "domingo-especial",
      ]);
      if (!template) {
        warn(
          `Festivo ${date}: no hay una jornada festiva configurada para asignar al responsable.`,
        );
        continue;
      }
      const blocked = new Set(
        pair
          .map((employee) => employee.id)
          .concat(nightEmployee?.id || [])
          .concat(entrant?.id || [])
          .concat(sundayEmployee?.id || []),
      );
      const candidates = activeEmployees.filter(
        (employee) =>
          !blocked.has(employee.id) &&
          !isExcluded(employee, template.id) &&
          canAssign(employee, template, date, buildIntervals(template, date)),
      );
      const [employee] = sortByScore(candidates, scores.holiday);
      if (employee) holidayEmployees.set(date, employee);
      else
        warn(
          `Festivo ${date}: no hay un colaborador elegible para el responsable especial.`,
        );
    }

    // --- Roles del sábado ---
    const saturdayDate = addDaysISO(weekStart, 5);
    const saturdayInRange = saturdayDate >= startKey && saturdayDate <= endKey;
    const saturdayClosed =
      saturdayInRange &&
      (isClosedDate(saturdayDate) || isOperatingHoliday(saturdayDate));
    let saturdayMorningEmployees = [];
    let saturdayMorningCompanion = null;
    let saturdayMidEmployee = null;
    let saturdayEveningEmployee = null;
    if (saturdayInRange && !saturdayClosed) {
      const companionTemplate = templateById.get("manana-3");
      const existingCompanion = existingActive.find(
        (assignment) =>
          assignment.date === saturdayDate &&
          assignment.templateId === "manana-3" &&
          !findApprovedAbsence(availabilityEvents, assignment),
      );
      if (existingCompanion)
        saturdayMorningCompanion =
          employeeById.get(existingCompanion.employeeId) || null;
      const saturdayMorning = templatesFor(saturdayDate, MANANA).filter(
        (template) =>
          !isSpecialTemplate(template) && template.id !== "manana-3",
      );
      const existingSaturdayMorning = existingActive.filter(
        (assignment) =>
          assignment.date === saturdayDate &&
          groupOfAssignment(assignment) === MANANA &&
          assignment.templateId !== "manana-3" &&
          !isSpecialTemplate(templateById.get(assignment.templateId)) &&
          !findApprovedAbsence(availabilityEvents, assignment),
      );
      const blocked = new Set(
        pair
          .map((employee) => employee.id)
          .concat(nightEmployee?.id || [])
          .concat(entrant?.id || [])
          .concat(sundayEmployee?.id || [])
          .concat(saturdayMorningCompanion?.id || [])
          .concat(
            [...holidayEmployees.values()].map((employee) => employee.id),
          ),
      );
      for (const assignment of existingSaturdayMorning) {
        const employee = employeeById.get(assignment.employeeId);
        if (employee) {
          blocked.add(employee.id);
          saturdayMorningEmployees.push(employee);
        }
      }
      const candidates = activeEmployees.filter(
        (employee) =>
          !blocked.has(employee.id) &&
          saturdayMorning.some(
            (template) =>
              !isExcluded(employee, template.id) &&
              canAssign(
                employee,
                template,
                saturdayDate,
                buildIntervals(template, saturdayDate),
              ),
          ),
      );
      for (const employee of sortByScore(candidates, scores.saturday)) {
        if (saturdayMorningEmployees.length >= rules.saturdayMorning) break;
        saturdayMorningEmployees.push(employee);
      }
      if (
        rules.saturdayMorning > 0 &&
        saturdayMorningEmployees.length < rules.saturdayMorning
      )
        warn(
          `Sábado ${saturdayDate}: faltan puestos de mañana (${saturdayMorningEmployees.length}/${rules.saturdayMorning}).`,
        );

      const existingSundayBlock = existingActive.find(
        (assignment) =>
          assignment.date === saturdayDate &&
          groupOfAssignment(assignment) === MANANA &&
          isSpecialTemplate(templateById.get(assignment.templateId)) &&
          !findApprovedAbsence(availabilityEvents, assignment),
      );
      if (existingSundayBlock) {
        const employee = employeeById.get(existingSundayBlock.employeeId);
        if (employee) blocked.add(employee.id);
        if (
          sundayInRange &&
          employee &&
          !existingSpecialOn(sundayDate)
        )
          sundayEmployee = employee;
      }

      const existingEvening = existingActive.find(
        (assignment) =>
          assignment.date === saturdayDate &&
          assignment.templateId === "tarde" &&
          !findApprovedAbsence(availabilityEvents, assignment),
      );
      const existingMorningBlock = existingActive.find(
        (assignment) =>
          assignment.date === saturdayDate &&
          assignment.templateId === "tarde-1" &&
          !findApprovedAbsence(availabilityEvents, assignment),
      );
      saturdayEveningEmployee = existingEvening
        ? employeeById.get(existingEvening.employeeId) || pair[0] || null
        : pair[0] || null;
      saturdayMidEmployee =
        rules.afternoon >= 2
          ? existingMorningBlock
            ? employeeById.get(existingMorningBlock.employeeId) || null
            : null
          : null;
      if (rules.afternoon >= 2 && !existingMorningBlock) {
        const midTemplate = templatesFor(saturdayDate, TARDE).find(
          (template) => template.id === "tarde-1",
        );
        const roleBlocked = new Set(
          [
            nightEmployee?.id,
            entrant?.id,
            sundayEmployee?.id,
            saturdayEveningEmployee?.id,
            saturdayMorningCompanion?.id,
            ...saturdayMorningEmployees.map((employee) => employee.id),
            ...[...holidayEmployees.values()].map((employee) => employee.id),
          ].filter(Boolean),
        );
        const intervals = midTemplate
          ? buildIntervals(midTemplate, saturdayDate)
          : [];
        [saturdayMidEmployee] = sortByScore(
          activeEmployees.filter(
            (employee) =>
              !roleBlocked.has(employee.id) &&
              midTemplate &&
              canAssign(employee, midTemplate, saturdayDate, intervals),
          ),
          scores.afternoon,
        );
      }

      if (!saturdayMorningCompanion && companionTemplate) {
        const roleBlocked = new Set(
          [...blocked]
            .concat(saturdayMorningEmployees.map((employee) => employee.id))
            .concat(saturdayEveningEmployee?.id || [])
            .concat(saturdayMidEmployee?.id || []),
        );
        const companionCandidates = activeEmployees.filter((employee) => {
          if (roleBlocked.has(employee.id)) return false;
          if (!hasMorningTwoPattern(employee, weekStart)) return false;
          if (isExcluded(employee, companionTemplate.id)) return false;
          const intervals = buildIntervals(companionTemplate, saturdayDate);
          return canAssign(employee, companionTemplate, saturdayDate, intervals);
        });
        [saturdayMorningCompanion] = sortByScore(
          companionCandidates,
          scores.saturdayCompanion,
        );
      }
      if (saturdayMorningCompanion) {
        const morningKey = `${saturdayMorningCompanion.id}|${weekStart}`;
        if (!morningTemplateByWeek.has(morningKey)) {
          const morningTemplate = morningTwoTemplateFor(
            saturdayMorningCompanion,
            weekStart,
          );
          if (morningTemplate)
            morningTemplateByWeek.set(morningKey, morningTemplate.id);
        }
      } else {
        warn(
          `Sábado ${saturdayDate}: no hay un colaborador elegible para el acompañamiento de mañana 09:00-13:00.`,
        );
      }
    }

    // --- Asignación día a día ---
    for (const date of weekDates) {
      if (isClosedDate(date)) continue;
      const dayOfWeek = parseDateAtNoon(date).getDay();
      const dayGroup = dayCoverage(date);
      const assignedToday = new Set();
      for (const employee of activeEmployees)
        if (hasAssignmentOn(employee.id, date)) assignedToday.add(employee.id);

      if (isOperatingHoliday(date) && date !== sundayDate) {
        if (!dayGroup.MANANA.length) {
          const employee = holidayEmployees.get(date);
          if (employee) {
            const template = pickSpecialTemplate(date, [
              "lunes-festivo",
              "domingo-especial",
            ]);
            const intervals = template ? buildIntervals(template, date) : [];
            if (template && canAssign(employee, template, date, intervals))
              register(
                employee,
                template,
                date,
                `Festivo: ${holidayInfoFor(date)?.name || date}`,
              );
            else
              warn(
                `Festivo ${date}: no se pudo asignar a ${employee.name} (${restrictionReason(employee, template, date, intervals)}).`,
              );
          }
        }
        continue;
      }

      // --- Ciclo nocturno ---
      // De lunes a viernes la noche la cubre quien inició el ciclo el sábado
      // anterior; el sábado y el domingo abren el ciclo de la semana siguiente.
      const weekendCycleNight = dayOfWeek === 0 || dayOfWeek === 6;
      const nightForDate = weekendCycleNight ? entrant : nightEmployee;
      if (
        nightForDate &&
        !dayGroup.NOCHE.length &&
        !isOperatingHoliday(date)
      ) {
        const template = nightTemplateFor(date);
        const intervals = template ? buildIntervals(template, date) : [];
        if (
          template &&
          canAssign(nightForDate, template, date, intervals)
        )
          register(
            nightForDate,
            template,
            date,
            weekendCycleNight ? "Inicio del ciclo nocturno" : "Semana de noche",
          );
        else
          warn(
            `Noche del ${date}: no se pudo asignar a ${nightForDate.name} (${restrictionReason(nightForDate, template, date, intervals)}).`,
          );
      }

      if (dayOfWeek === 0) {
        if (sundayEmployee && rules.sunday > 0 && !dayGroup.MANANA.length) {
          const template = pickSpecialTemplate(date, [
            "domingo-especial",
            "lunes-festivo",
          ]);
          const intervals = template ? buildIntervals(template, date) : [];
          const reason = isOperatingHoliday(date)
            ? `Responsable domingo/festivo: ${holidayInfoFor(date)?.name || date}`
            : "Responsable del domingo";
          if (template && canAssign(sundayEmployee, template, date, intervals))
            register(sundayEmployee, template, date, reason);
          else
            warn(
              `Domingo ${date}: no se pudo asignar al responsable (${restrictionReason(sundayEmployee, template, date, intervals)}).`,
            );
        }
        continue;
      }

      if (dayOfWeek === 6) {
        if (!saturdayInRange) continue;
        if (isOperatingHoliday(date)) continue;
        const specialMorningTemplate = pickSpecialTemplate(date, [
          "domingo-especial",
          "lunes-festivo",
        ]);
        if (
          sundayInRange &&
          sundayEmployee &&
          specialMorningTemplate &&
          !dayGroup.MANANA.length
        ) {
          const intervals = buildIntervals(specialMorningTemplate, date);
          if (
            canAssign(sundayEmployee, specialMorningTemplate, date, intervals)
          )
            register(
              sundayEmployee,
              specialMorningTemplate,
              date,
              "Franja del sábado para el responsable del domingo",
            );
          else
            warn(
              `Sábado ${date}: el responsable del domingo no puede cubrir la franja 13:00-17:00 (${restrictionReason(sundayEmployee, specialMorningTemplate, date, intervals)}).`,
            );
        }

        const eveningTemplate =
          templatesFor(date, TARDE).find(
            (candidate) => candidate.id === "tarde",
          ) || templatesFor(date, TARDE)[0];
        const midTemplate =
          templatesFor(date, TARDE).find(
            (candidate) => candidate.id === "tarde-1",
          ) || templatesFor(date, TARDE)[0];
        if (
          rules.afternoon > 0 &&
          saturdayEveningEmployee &&
          eveningTemplate &&
          !hasAssignmentOn(saturdayEveningEmployee.id, date)
        ) {
          const intervals = buildIntervals(eveningTemplate, date);
          if (
            canAssign(
              saturdayEveningEmployee,
              eveningTemplate,
              date,
              intervals,
            )
          )
            register(
              saturdayEveningEmployee,
              eveningTemplate,
              date,
              "Bloque especial de tarde 17:00-21:00",
            );
          else
            warn(
              `Sábado ${date}: no se pudo asignar el bloque 17:00-21:00 (${restrictionReason(saturdayEveningEmployee, eveningTemplate, date, intervals)}).`,
            );
        }
        if (
          rules.afternoon >= 2 &&
          saturdayMidEmployee &&
          midTemplate &&
          !hasAssignmentOn(saturdayMidEmployee.id, date)
        ) {
          const intervals = buildIntervals(midTemplate, date);
          if (canAssign(saturdayMidEmployee, midTemplate, date, intervals))
            register(
              saturdayMidEmployee,
              midTemplate,
              date,
              "Bloque especial de tarde 09:00-13:00",
            );
          else
            warn(
              `Sábado ${date}: no se pudo asignar el bloque 09:00-13:00 (${restrictionReason(saturdayMidEmployee, midTemplate, date, intervals)}).`,
            );
        }

        if (
          saturdayMorningCompanion &&
          !hasAssignmentOn(saturdayMorningCompanion.id, date)
        ) {
          const companionTemplate = templateById.get("manana-3");
          const intervals = companionTemplate
            ? buildIntervals(companionTemplate, date)
            : [];
          if (
            companionTemplate &&
            canAssign(
              saturdayMorningCompanion,
              companionTemplate,
              date,
              intervals,
            )
          )
            register(
              saturdayMorningCompanion,
              companionTemplate,
              date,
              "Acompañamiento de mañana 09:00-13:00",
            );
          else
            warn(
              `Sábado ${date}: no se pudo asignar el acompañamiento 09:00-13:00 (${restrictionReason(saturdayMorningCompanion, companionTemplate, date, intervals)}).`,
            );
        }

        const morningSlots = templatesFor(date, MANANA).filter(
          (template) =>
            !isSpecialTemplate(template) && template.id !== "manana-3",
        );
        let regularMorningCount = dayGroup.MANANA.filter(
          (assignment) =>
            !isSpecialTemplate(templateById.get(assignment.templateId)) &&
            assignment.templateId !== "manana-3",
        ).length;
        for (const employee of saturdayMorningEmployees) {
          if (regularMorningCount >= rules.saturdayMorning) break;
          if (hasAssignmentOn(employee.id, date)) continue;
          const weeklyTemplateId = morningTemplateByWeek.get(
            `${employee.id}|${weekStart}`,
          );
          const preferredTemplateId =
            weeklyTemplateId === "manana-1" ? "manana-1" : "manana-2";
          const candidates = [
            ...new Set([
              preferredTemplateId,
              preferredTemplateId === "manana-1" ? "manana-2" : "manana-1",
            ]),
          ];
          const template = candidates
            .map((templateId) => templateById.get(templateId))
            .find(
              (candidate) =>
                candidate &&
                templateHasHours(candidate, date) &&
                !isExcluded(employee, candidate.id),
            );
          if (!template) continue;
          const intervals = buildIntervals(template, date);
          if (canAssign(employee, template, date, intervals)) {
            register(
              employee,
              template,
              date,
              "Puesto de mañana del sábado según su jornada semanal",
            );
            regularMorningCount++;
          } else
            warn(
              `Sábado ${date}: no se pudo asignar el puesto de mañana a ${employee.name} (${restrictionReason(employee, template, date, intervals)}).`,
            );
        }

        for (const employee of sortByScore(activeEmployees, scores.saturday)) {
          if (
            hasAssignmentOn(employee.id, date) ||
            worksIntoDate(employee.id, date)
          )
            continue;
          const isCompanion =
            employee.id === saturdayMorningCompanion?.id;
          const weeklyTemplateId = morningTemplateByWeek.get(
            `${employee.id}|${weekStart}`,
          );
          const preferredTemplateId = isCompanion
            ? "manana-3"
            : weeklyTemplateId === "manana-1"
              ? "manana-1"
              : weeklyTemplateId === "manana-2" ||
                  weeklyTemplateId === "manana-3"
                ? "manana-2"
                : null;
          const preferredTemplate = preferredTemplateId
            ? templateById.get(preferredTemplateId)
            : null;
          const template =
            (preferredTemplate &&
            templateHasHours(preferredTemplate, date) &&
            !isExcluded(employee, preferredTemplate.id)
              ? preferredTemplate
              : null) ||
            morningSlots.find(
              (candidate) => !isExcluded(employee, candidate.id),
            ) ||
            chooseMorningTemplate(employee, date, weekStart);
          if (!template) {
            warn(
              `Sábado ${date}: ${employee.name} no tiene un turno de mañana disponible.`,
            );
            continue;
          }
          const intervals = buildIntervals(template, date);
          if (canAssign(employee, template, date, intervals))
            register(
              employee,
              template,
              date,
              isCompanion
                ? "Acompañamiento de mañana 09:00-13:00"
                : "Jornada del sábado según su jornada semanal",
            );
          else
            warn(
              `Sábado ${date}: no se pudo asignar un turno a ${employee.name} (${restrictionReason(employee, template, date, intervals)}).`,
            );
        }
        continue;
      }

      // --- Día hábil ---
      let missingAfternoon = Math.max(
        0,
        rules.afternoon - dayGroup.TARDE.length,
      );
      const attempted = new Set(
        dayGroup.TARDE.map((assignment) => assignment.employeeId),
      );
      for (const employee of pair) {
        if (missingAfternoon <= 0) break;
        if (attempted.has(employee.id)) continue;
        const template =
          templatesFor(date, TARDE).find(
            (candidate) =>
              candidate.id ===
              (employee.id === pair[1]?.id ? "tarde-1" : "tarde"),
          ) || templatesFor(date, TARDE)[0];
        if (!template) break;
        const intervals = buildIntervals(template, date);
        if (canAssign(employee, template, date, intervals)) {
          register(employee, template, date, "Pareja semanal de tarde");
          attempted.add(employee.id);
          missingAfternoon--;
        }
      }
      while (missingAfternoon > 0) {
        const blocked = new Set(attempted);
        if (nightEmployee) blocked.add(nightEmployee.id);
        // El entrante de la noche no puede cubrir tardes: su semana previa es
        // exclusivamente de mañanas sin sábado.
        if (entrant) blocked.add(entrant.id);
        for (const employee of pair) blocked.add(employee.id);
        if (sundayEmployee) blocked.add(sundayEmployee.id);
        for (const employee of holidayEmployees.values())
          blocked.add(employee.id);
        const candidates = activeEmployees.filter(
          (employee) =>
            !blocked.has(employee.id) &&
            !findApprovedAbsence(availabilityEvents, {
              employeeId: employee.id,
              date,
              intervals: [{ start: "00:00", end: "23:59" }],
            }) &&
            templatesFor(date, TARDE).some(
              (template) =>
                !isExcluded(employee, template.id) &&
                canAssign(
                  employee,
                  template,
                  date,
                  buildIntervals(template, date),
                ),
            ),
        );
        const [substitute] = sortByScore(candidates, scores.afternoon);
        if (!substitute) {
          warn(
            `Tarde del ${date}: faltan ${missingAfternoon} persona(s) sin reemplazo elegible.`,
          );
          break;
        }
        const template = templatesFor(date, TARDE).find(
          (candidate) =>
            !isExcluded(substitute, candidate.id) &&
            canAssign(
              substitute,
              candidate,
              date,
              buildIntervals(candidate, date),
            ),
        );
        if (!template) break;
        register(
          substitute,
          template,
          date,
          "Reemplazo de tarde por descanso o ausencia",
        );
        attempted.add(substitute.id);
        missingAfternoon--;
      }

      const morningSlotsForDay = morningTemplatesFor(date);
      if (!morningSlotsForDay.length) {
        warn(
          `Mañana del ${date}: no hay turnos de mañana configurados para este día.`,
        );
        continue;
      }
      for (const employee of activeEmployees) {
        if (assignedToday.has(employee.id)) continue;
        if (hasAssignmentOn(employee.id, date)) continue;
        if (nightEmployee?.id === employee.id) continue;
        if (pair.some((item) => item.id === employee.id)) continue;
        if (holidayEmployees.get(date)?.id === employee.id) continue;
        if (
          findApprovedAbsence(availabilityEvents, {
            employeeId: employee.id,
            date,
            intervals: [{ start: "00:00", end: "23:59" }],
          })
        )
          continue;
        const isEntrant =
          Boolean(currentEntrantId) && employee.id === currentEntrantId;
        let template = null;
        if (isEntrant) {
          // Quien inicia la noche el sábado trabaja mañanas sin sábado.
          template = chooseSinSabadoTemplate(employee, date);
          if (!template) {
            warn(
              `Semana del ${weekStart}: ${employee.name} inicia noche el sábado ${addDaysISO(weekStart, 5)} y no tiene el turno sin-sábado disponible.`,
            );
            template = chooseMorningTemplate(employee, date, weekStart);
          }
        } else {
          template = chooseMorningTemplate(employee, date, weekStart);
        }
        if (!template) continue;
        const intervals = buildIntervals(template, date);
        if (!canAssign(employee, template, date, intervals)) continue;
        register(employee, template, date, "Cobertura de mañana");
        morningTemplateUsage.set(
          template.id,
          (morningTemplateUsage.get(template.id) || 0) + 1,
        );
        const patternKey = morningPatternKey(template, date);
        morningPatternUsage.set(
          patternKey,
          (morningPatternUsage.get(patternKey) || 0) + 1,
        );
        assignedToday.add(employee.id);
      }

      if (
        typeof rules.morning === "number" &&
        rules.morning > 0 &&
        dayGroup.MANANA.length < rules.morning
      )
        warn(
          `Mañana del ${date}: ${dayGroup.MANANA.length} persona(s) asignadas; se requieren ${rules.morning}.`,
        );
      if (!dayGroup.MANANA.length)
        warn(`Mañana del ${date}: no hay ninguna persona asignada.`);
    }

    previousWeekNightId = nightEmployee?.id || null;
  }

  function restrictionReason(employee, template, date, intervals) {
    if (!employee) return "sin colaborador";
    if (!template) return "sin jornada configurada";
    return (
      evaluateAssignment(
        employee,
        template,
        date,
        intervals || [],
        rosterFor(employee.id),
        {},
      ).reason || "restricción desconocida"
    );
  }

  const coverageValidation = validateCoverage({
    assignments: [...existingActive, ...planned],
    employees,
    availabilityEvents,
    templates: templateList,
    settings: {
      weeklySlots,
      maxWeeklyHours,
      minRestHours,
      maxConsecutiveDays,
      minWeeklyRestDays,
      holidays: holidays || [],
    },
    coverage: rules,
    from: startKey,
    to: endKey,
  });
  for (const issue of coverageValidation.issues) warn(issue.message);

  return {
    assignments: planned,
    warnings,
    issues: coverageValidation.issues,
    criticalIssues: coverageValidation.criticalIssues,
    conflicts,
    summary: {
      days: dayCount,
      employees: activeEmployees.length,
      created: planned.length,
      from: startDate,
      to: endDate,
      coverage: rules,
      weeks: weekStarts.length,
      historyAvailable: Boolean(historyNightId),
      previousNightEmployeeId: historyNightId,
    },
    note: "La generación crea borradores, conserva las asignaciones existentes y aplica la rotación semanal de noche, tarde, sábados, domingos y festivos. Revisa las incidencias antes de publicar.",
  };
}
