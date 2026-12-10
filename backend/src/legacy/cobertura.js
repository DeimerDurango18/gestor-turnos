// Reglas de cobertura del servicio:
// - Lunes a viernes: 1 persona en noche, 2 en tarde y el resto en mañana.
// - Sábado normal: 1 noche (abre el ciclo) y puestos especiales de mañana,
//   09:00-13:00, 13:00-17:00 y 17:00-21:00.
// - Domingo normal: 1 noche (continúa el ciclo) y 1 responsable especial.
// - Festivo operativo: solo 1 responsable especial, sin noche ni tarde.
// Ningún turno puede quedar vacío y las ausencias aprobadas se respetan.
import {
  addDaysISO,
  assignmentOverlapsAvailability,
  findAdjacentOvernightConflict,
  getMinRestConflict,
  getWeekStart,
  hasOvernightInterval,
  parseDateAtNoon,
} from "./horario.js";

export const NOCHE = "NOCHE";
export const TARDE = "TARDE";
export const MANANA = "MANANA";

// Regla operativa confirmada: 1 noche de lunes a domingo (el ciclo nocturno
// abre el sábado y cierra el sábado siguiente), 2 tarde de lunes a viernes,
// resto en mañana, 1 responsable en domingo y festivo y puestos de mañana del
// sábado configurables.
export const DEFAULT_COVERAGE = {
  night: 1,
  afternoon: 2,
  morning: "rest",
  saturdayMorning: 2,
  sunday: 1,
  holiday: 1,
};

export function coverageGroup(templateId, template) {
  const id = String(templateId || "");
  if (id === "noche" || id.startsWith("noche")) return NOCHE;
  if (id === "tarde" || id.startsWith("tarde")) return TARDE;
  const group = String(template?.group || "").toLowerCase();
  if (group.includes("noche")) return NOCHE;
  if (group.includes("tarde")) return TARDE;
  return MANANA;
}

export function isSpecialTemplate(template) {
  const id = String(template?.id || "").toLowerCase();
  const group = String(template?.group || "").toLowerCase();
  return (
    id.includes("domingo") ||
    id.includes("festiv") ||
    group.includes("domingo") ||
    group.includes("festiv")
  );
}

export function resolveCoverage(coverage, weeklySlots = {}) {
  const night =
    coverage?.night ??
    Number(weeklySlots.noche ?? DEFAULT_COVERAGE.night);
  const afternoon =
    coverage?.afternoon ??
    Number(weeklySlots.tarde ?? 1) + Number(weeklySlots["tarde-1"] ?? 1);
  const saturdayMorning =
    coverage?.saturdayMorning ??
    Number(weeklySlots["sabado-manana"] ?? DEFAULT_COVERAGE.saturdayMorning);
  return {
    night: Math.max(0, Number(night) || 0),
    afternoon: Math.max(0, Number(afternoon) || 0),
    morning: coverage?.morning ?? DEFAULT_COVERAGE.morning,
    saturdayMorning: Math.max(0, Number(saturdayMorning) || 0),
    sunday: Math.max(0, Number(coverage?.sunday ?? DEFAULT_COVERAGE.sunday) || 0),
    holiday: Math.max(
      0,
      Number(coverage?.holiday ?? DEFAULT_COVERAGE.holiday) || 0,
    ),
  };
}

export function templateHasHours(template, date) {
  const day = parseDateAtNoon(date).getDay();
  return Boolean((template?.days?.[day] || []).length);
}

// Acepta tanto "2026-01-01" como { date, name, operates }.
export function normalizeHolidays(holidays = []) {
  const byDate = new Map();
  for (const holiday of holidays || []) {
    if (typeof holiday === "string" && holiday) {
      if (!byDate.has(holiday))
        byDate.set(holiday, { date: holiday, name: "Festivo", operates: true });
      continue;
    }
    if (!holiday?.date) continue;
    byDate.set(holiday.date, {
      date: holiday.date,
      name: holiday.name || "Festivo",
      operates: holiday.operates !== false,
    });
  }
  return byDate;
}

function isExcluded(employee, templateId) {
  return (
    Array.isArray(employee?.excludedTemplateIds) &&
    employee.excludedTemplateIds.includes(templateId)
  );
}

function approvedAbsenceFor(availabilityEvents, employeeId, date) {
  return (availabilityEvents || []).some(
    (event) =>
      event.status === "APROBADA" &&
      event.employeeId === employeeId &&
      assignmentOverlapsAvailability(
        { employeeId, date, intervals: [{ start: "00:00", end: "23:59" }] },
        event,
      ),
  );
}

// Un colaborador puede trabajar un día si tiene al menos un turno con jornada
// ese día y no está excluido de todos ellos.
export function canWorkDate(employee, date, templates) {
  return (templates || []).some(
    (template) =>
      !isExcluded(employee, template.id) && templateHasHours(template, date),
  );
}

export function buildCoverageDays({
  assignments = [],
  templates = [],
  from,
  to,
}) {
  const templateById = new Map(
    (templates || []).map((template) => [template.id, template]),
  );
  const days = new Map();
  for (const assignment of assignments) {
    if (assignment.status === "CANCELADO") continue;
    if (!assignment.date || assignment.date < from || assignment.date > to)
      continue;
    if (!days.has(assignment.date))
      days.set(assignment.date, { NOCHE: [], TARDE: [], MANANA: [] });
    const group = coverageGroup(
      assignment.templateId,
      templateById.get(assignment.templateId),
    );
    days.get(assignment.date)[group].push(assignment);
  }
  return days;
}

function fallbackGroup(templateById, assignment) {
  return coverageGroup(
    assignment.templateId,
    templateById.get(assignment.templateId) || { group: assignment.group },
  );
}

function maxConsecutiveRun(assignmentsForEmployee) {
  const worked = new Set();
  for (const assignment of assignmentsForEmployee) {
    worked.add(assignment.date);
    if (hasOvernightInterval(assignment.intervals))
      worked.add(addDaysISO(assignment.date, 1));
  }
  const dates = [...worked].sort();
  let longest = 0;
  let current = 0;
  let previous = null;
  for (const date of dates) {
    const isNext = previous && addDaysISO(previous, 1) === date;
    current = isNext ? current + 1 : 1;
    if (current > longest) longest = current;
    previous = date;
  }
  return longest;
}

// Valida el rango indicado contra las reglas del servicio. Devuelve los
// conteos por día y la lista de incumplimientos. `critical: false` identifica
// avisos que deben revisarse pero no bloquean la publicación.
export function validateCoverage({
  assignments = [],
  employees = [],
  availabilityEvents = [],
  templates = [],
  settings = {},
  coverage,
  from,
  to,
}) {
  const rules = resolveCoverage(coverage, settings.weeklySlots || {});
  const holidayMap = normalizeHolidays(settings.holidays || []);
  const activeEmployees = employees.filter(
    (employee) => employee.active !== false,
  );
  const employeeById = new Map(
    activeEmployees.map((employee) => [employee.id, employee]),
  );
  const templateById = new Map(
    (templates || []).map((template) => [template.id, template]),
  );
  const templateName = (assignment) =>
    templateById.get(assignment.templateId)?.name ||
    assignment.templateName ||
    assignment.templateId;

  const allRelevant = assignments.filter(
    (assignment) =>
      assignment.status !== "CANCELADO" &&
      assignment.employeeId &&
      assignment.date >= from &&
      assignment.date <= to,
  );
  // Un turno que se cruza con una ausencia aprobada no cubre el servicio.
  // Se conserva en el historial, pero no debe contar como cobertura válida.
  const absenceForAssignment = (assignment) =>
    (availabilityEvents || []).find(
      (event) =>
        event.status === "APROBADA" &&
        assignmentOverlapsAvailability(assignment, event),
    );
  const relevant = allRelevant.filter(
    (assignment) => !absenceForAssignment(assignment),
  );
  const groupOf = (assignment) => fallbackGroup(templateById, assignment);

  // Noches separadas por su rol en el ciclo: las de lunes a viernes cierran
  // el ciclo de la semana, y las de sábado/domingo lo abren para la siguiente.
  const weekdayNightByWeek = new Map();
  const weekendNightByWeek = new Map();
  for (const assignment of relevant) {
    if (groupOf(assignment) !== NOCHE) continue;
    const weekStart = getWeekStart(assignment.date);
    const dayOfWeek = parseDateAtNoon(assignment.date).getDay();
    const target =
      dayOfWeek >= 1 && dayOfWeek <= 5
        ? weekdayNightByWeek
        : weekendNightByWeek;
    if (!target.has(weekStart)) target.set(weekStart, new Set());
    target.get(weekStart).add(assignment.employeeId);
  }
  const nightCycleEmployees = new Set();
  for (const employeeIds of weekdayNightByWeek.values())
    for (const employeeId of employeeIds) nightCycleEmployees.add(employeeId);
  for (const employeeIds of weekendNightByWeek.values())
    for (const employeeId of employeeIds) nightCycleEmployees.add(employeeId);
  const isNightCycleWeek = (employeeId, weekStart) =>
    Boolean(
      weekdayNightByWeek.get(weekStart)?.has(employeeId) ||
        weekendNightByWeek.get(weekStart)?.has(employeeId),
    );

  const byDate = buildCoverageDays({
    assignments: relevant,
    templates,
    from,
    to,
  });

  const issues = [];
  const days = [];
  const addIssue = (issue) => issues.push(issue);

  for (let date = from; date <= to; date = addDaysISO(date, 1)) {
    const dayOfWeek = parseDateAtNoon(date).getDay();
    const holidayInfo = holidayMap.get(date);
    const isHoliday = Boolean(holidayInfo?.operates);
    const isClosed = Boolean(holidayInfo && !holidayInfo.operates);
    const isSunday = dayOfWeek === 0;
    const isSaturday = dayOfWeek === 6;
    const specialDay = isSunday || isHoliday;
    const group = byDate.get(date) || { NOCHE: [], TARDE: [], MANANA: [] };
    const dayAssignments = relevant.filter((item) => item.date === date);

    if (isClosed) {
      if (dayAssignments.length)
        addIssue({
          code: "ASIGNACION_EN_DIA_CERRADO",
          date,
          critical: true,
          message: `El ${date} no tiene operación (${holidayInfo.name}); hay ${dayAssignments.length} asignación(es) que deben reasignarse.`,
        });
      days.push({
        date,
        kind: "CERRADO",
        holiday: true,
        holidayName: holidayInfo.name,
        specialTemplate: null,
        night: group.NOCHE.length,
        afternoon: group.TARDE.length,
        morning: group.MANANA.length,
        total: dayAssignments.length,
      });
      continue;
    }

    const hasNightTemplate = (templates || []).some(
      (template) =>
        coverageGroup(template.id, template) === NOCHE &&
        templateHasHours(template, date),
    );
    const hasAfternoonTemplate = (templates || []).some(
      (template) =>
        coverageGroup(template.id, template) === TARDE &&
        templateHasHours(template, date),
    );
    const hasSpecialTemplate = (templates || []).some((template) =>
      isSpecialTemplate(template),
    );

    let requiredNight = 0;
    let requiredAfternoon = 0;
    let requiredMorning = 0;
    let specialTemplate = null;
    if (specialDay) {
      specialTemplate = isSunday ? "domingo" : "festivo";
      requiredMorning = isSunday ? rules.sunday : rules.holiday;
      // El domingo normal abre el ciclo nocturno de la semana siguiente. En
      // festivo operativo no hay noche (solo el responsable especial).
      requiredNight =
        isSunday && !isHoliday && hasNightTemplate ? rules.night : 0;
      if (requiredMorning > 0 && !hasSpecialTemplate)
        addIssue({
          code: "JORNADA_ESPECIAL_NO_CONFIGURADA",
          date,
          critical: true,
          message: `No hay una jornada dominical/festiva configurada para el ${date}.`,
        });
    } else if (isSaturday) {
      specialTemplate = "sabado";
      requiredNight = hasNightTemplate ? rules.night : 0;
      requiredAfternoon = hasAfternoonTemplate ? rules.afternoon : 0;
      requiredMorning = rules.saturdayMorning;
    } else {
      requiredNight = hasNightTemplate ? rules.night : 0;
      requiredAfternoon = hasAfternoonTemplate ? rules.afternoon : 0;
      requiredMorning = typeof rules.morning === "number" ? rules.morning : 1;
    }

    if (group.NOCHE.length < requiredNight)
      addIssue({
        code: "NOCHE_INCOMPLETA",
        date,
        critical: true,
        message: `Noche con ${group.NOCHE.length} persona(s); se requieren ${requiredNight}.`,
      });
    if (group.NOCHE.length > requiredNight)
      addIssue({
        code: requiredNight === 0 ? "NOCHE_EN_DIA_ESPECIAL" : "NOCHE_EXCEDIDA",
        date,
        critical: true,
        message: `Noche con ${group.NOCHE.length} persona(s); debe ser ${requiredNight} para este día.`,
      });
    if (group.TARDE.length < requiredAfternoon)
      addIssue({
        code:
          requiredAfternoon === 0 ? "TARDE_EN_DIA_ESPECIAL" : "TARDE_INCOMPLETA",
        date,
        critical: true,
        message:
          requiredAfternoon === 0
            ? `Tarde con ${group.TARDE.length} persona(s) en un día sin jornada de tarde requerida.`
            : `Tarde con ${group.TARDE.length} persona(s); se requieren ${requiredAfternoon}.`,
      });
    if (group.TARDE.length > requiredAfternoon)
      addIssue({
        code: "TARDE_EXCEDIDA",
        date,
        critical: true,
        message: `Tarde con ${group.TARDE.length} persona(s); debe ser ${requiredAfternoon}.`,
      });
    if (specialDay) {
      const specialMorning = group.MANANA.filter((assignment) =>
        isSpecialTemplate(templateById.get(assignment.templateId)),
      );
      if (specialMorning.length < requiredMorning)
        addIssue({
          code: "ESPECIAL_INCOMPLETO",
          date,
          critical: true,
          message: `${isSunday ? "Domingo" : "Festivo"} con ${specialMorning.length} responsable(s) especial(es); se requiere ${requiredMorning}.`,
        });
    } else if (isSaturday) {
      // El sábado combina puestos regulares de mañana y el responsable del
      // domingo (13:00-17:00), que pertenece al grupo mañana pero es especial.
      const regularMorning = group.MANANA.filter(
        (assignment) =>
          !isSpecialTemplate(templateById.get(assignment.templateId)) &&
          assignment.templateId !== "manana-3",
      );
      const specialMorning = group.MANANA.filter((assignment) =>
        isSpecialTemplate(templateById.get(assignment.templateId)),
      );
      const morningCompanions = group.MANANA.filter(
        (assignment) => assignment.templateId === "manana-3",
      );
      const afternoonSecond = group.TARDE.filter(
        (assignment) => assignment.templateId === "tarde-1",
      );
      const afternoonEvening = group.TARDE.filter(
        (assignment) => assignment.templateId === "tarde",
      );
      if (requiredMorning > 0 && regularMorning.length < requiredMorning)
        addIssue({
          code: "SABADO_MANANA_INCOMPLETA",
          date,
          critical: true,
          message: `Sábado con ${regularMorning.length} puesto(s) de mañana; se requieren ${requiredMorning}.`,
        });
      const sunday = addDaysISO(date, 1);
      const sundayInRange = sunday >= from && sunday <= to;
      if (sundayInRange && rules.sunday > 0 && specialMorning.length < 1)
        addIssue({
          code: "SABADO_ESPECIAL_INCOMPLETO",
          date,
          critical: true,
          message:
            "El responsable del domingo no tiene asignada la franja del sábado 13:00-17:00.",
        });
      if (rules.afternoon >= 2 && morningCompanions.length < 1)
        addIssue({
          code: "SABADO_ACOMPANAMIENTO_MANANA_INCOMPLETO",
          date,
          critical: true,
          message:
            "Falta el colaborador adicional de mañana 09:00-13:00 (Mañana 3).",
        });
      if (rules.afternoon >= 2 && morningCompanions.length > 1)
        addIssue({
          code: "SABADO_ACOMPANAMIENTO_MANANA_EXCEDIDO",
          date,
          critical: true,
          message:
            "Solo debe haber un colaborador adicional de mañana 09:00-13:00.",
        });
      if (rules.afternoon >= 2 && afternoonSecond.length < 1)
        addIssue({
          code: "SABADO_SEGUNDA_TARDE_INCOMPLETA",
          date,
          critical: true,
          message:
            "Falta la segunda persona de tarde del sábado 09:00-13:00.",
        });
      if (rules.afternoon >= 2 && afternoonEvening.length < 1)
        addIssue({
          code: "SABADO_TARDE_17_INCOMPLETA",
          date,
          critical: true,
          message:
            "Falta el colaborador que viene de noche en el bloque de tarde 17:00-21:00.",
        });
      if (
        morningCompanions.length &&
        afternoonSecond.some(
          (assignment) =>
            assignment.employeeId === morningCompanions[0].employeeId,
        )
      )
        addIssue({
          code: "SABADO_DOBLE_0900",
          date,
          critical: true,
          message:
            "Las dos asignaciones de 09:00-13:00 deben corresponder a colaboradores distintos.",
        });
    } else if (requiredMorning > 0 && group.MANANA.length === 0) {
      addIssue({
        code: "MANANA_VACIA",
        date,
        critical: true,
        message: "No hay ninguna persona en los turnos de la mañana.",
      });
    } else if (
      typeof requiredMorning === "number" &&
      group.MANANA.length < requiredMorning
    )
      addIssue({
        code: "MANANA_INCOMPLETA",
        date,
        critical: true,
        message: `Mañana con ${group.MANANA.length} persona(s); se requieren ${requiredMorning}.`,
      });

    // Nadie puede tener dos turnos el mismo día.
    const byEmployee = new Map();
    for (const assignment of dayAssignments)
      byEmployee.set(
        assignment.employeeId,
        (byEmployee.get(assignment.employeeId) || 0) + 1,
      );
    for (const [employeeId, count] of byEmployee)
      if (count > 1) {
        const employee = employeeById.get(employeeId);
        addIssue({
          code: "DOBLE_TURNO",
          date,
          critical: true,
          message: `${employee?.name || employeeId} tiene ${count} turnos el mismo día.`,
        });
      }

    days.push({
      date,
      kind: specialDay ? "ESPECIAL" : isSaturday ? "SABADO" : "HABIL",
      holiday: isHoliday,
      holidayName: holidayMap.get(date)?.name || null,
      specialTemplate,
      night: group.NOCHE.length,
      afternoon: group.TARDE.length,
      morning: group.MANANA.length,
      total: dayAssignments.length,
    });
  }

  // Ausencias aprobadas que la planeación no respetó.
  for (const assignment of allRelevant) {
    const absence = absenceForAssignment(assignment);
    if (absence)
      addIssue({
        code: "AUSENCIA_IGNORADA",
        date: assignment.date,
        critical: true,
        message: `${assignment.employeeName || assignment.employeeId} tiene turno ${templateName(assignment)} durante una ausencia aprobada (${absence.startDate} a ${absence.endDate}).`,
      });
  }

  const minRestHours = Number(settings.minRestHours) || 0;

  // Descanso entre jornadas y choque de jornadas nocturnas adyacentes.
  const restIssues = new Set();
  for (const assignment of relevant) {
    const others = relevant.filter(
      (candidate) =>
        candidate.employeeId === assignment.employeeId &&
        candidate.id !== assignment.id,
    );
    if (minRestHours > 0) {
      const conflict = getMinRestConflict(others, assignment, minRestHours);
      if (conflict) {
        const key = `REST|${assignment.employeeId}|${assignment.date}`;
        if (!restIssues.has(key)) {
          restIssues.add(key);
          const employee = employeeById.get(assignment.employeeId);
          addIssue({
            code: "DESCANSO_INSUFICIENTE",
            date: assignment.date,
            critical: false,
            message: `${employee?.name || assignment.employeeId} no cumple el descanso mínimo de ${minRestHours} h antes del turno del ${assignment.date}.`,
          });
        }
      }
    }
    const adjacent = findAdjacentOvernightConflict(
      others,
      assignment,
      [],
      groupOf,
    );
    if (adjacent) {
      const key = `OVERLAP|${assignment.employeeId}|${assignment.date}`;
      if (!restIssues.has(key)) {
        restIssues.add(key);
        const employee = employeeById.get(assignment.employeeId);
        addIssue({
          code: "SOLAPAMIENTO_NOCTURNO",
          date: assignment.date,
          critical: true,
          message: `${employee?.name || assignment.employeeId} tiene una jornada inmediata al cierre de una noche el ${assignment.date}.`,
        });
      }
    }
  }

  // Horas semanales, descanso semanal, días consecutivos y transición
  // obligatoria de noche a tarde.
  const weeks = new Set(
    relevant.map((assignment) => getWeekStart(assignment.date)),
  );
  for (const weekStart of weeks) {
    const weekEnd = addDaysISO(weekStart, 6);
    for (const employee of activeEmployees) {
      const weekAssignments = relevant.filter(
        (assignment) =>
          assignment.employeeId === employee.id &&
          assignment.date >= weekStart &&
          assignment.date <= weekEnd,
      );
      if (!weekAssignments.length) continue;
      const minutes = weekAssignments.reduce(
        (total, assignment) => total + (assignment.workMinutes || 0),
        0,
      );
      const limit =
        Number(employee.maxWeeklyHours) || Number(settings.maxWeeklyHours) || 0;
      if (limit > 0 && minutes > limit * 60) {
        const onlyNight = weekAssignments.every(
          (assignment) => groupOf(assignment) === NOCHE,
        );
        addIssue({
          code: onlyNight ? "EXCESO_HORAS_NOCHE" : "EXCESO_HORAS",
          date: weekStart,
          critical: false,
          message: `${employee.name} acumula ${Math.round((minutes / 60) * 10) / 10} h en la semana del ${weekStart} (límite ${limit} h).${onlyNight ? " Corresponde al bloque nocturno obligatorio; revisa el límite o confirma la excepción." : ""}`,
        });
      }
      const workedDates = new Set();
      for (const assignment of weekAssignments) {
        workedDates.add(assignment.date);
        if (hasOvernightInterval(assignment.intervals)) {
          const nextDate = addDaysISO(assignment.date, 1);
          if (nextDate <= weekEnd) workedDates.add(nextDate);
        }
      }
      // El ciclo nocturno trabaja 7 noches seguidas y la semana previa de
      // sin-sábado: es una excepción de negocio, no una incidencia. Los
      // descansos solo se revisan si el administrador configura un mínimo.
      const inNightCycleWeek = isNightCycleWeek(employee.id, weekStart);
      const minWeeklyRest =
        Number(employee.minWeeklyRestDays) ||
        Number(settings.minWeeklyRestDays) ||
        0;
      if (!inNightCycleWeek && minWeeklyRest > 0) {
        if (workedDates.size >= 7)
          addIssue({
            code: "SIN_DESCANSO",
            date: weekStart,
            critical: false,
            message: `${employee.name} trabaja los 7 días de la semana del ${weekStart}.`,
          });
        if (7 - workedDates.size < minWeeklyRest)
          addIssue({
            code: "DESCANSO_SEMANAL_INSUFICIENTE",
            date: weekStart,
            critical: false,
            message: `${employee.name} tiene ${7 - workedDates.size} día(s) de descanso en la semana del ${weekStart}; se requieren ${minWeeklyRest}.`,
          });
      }

      const maxConsecutive =
        Number(employee.maxConsecutiveDays) ||
        Number(settings.maxConsecutiveDays) ||
        0;
      if (maxConsecutive > 0 && !nightCycleEmployees.has(employee.id)) {
        const employeeAssignments = relevant.filter(
          (assignment) => assignment.employeeId === employee.id,
        );
        const run = maxConsecutiveRun(employeeAssignments);
        if (run > maxConsecutive) {
          const key = `CONSEC|${employee.id}|${weekStart}`;
          if (!restIssues.has(key)) {
            restIssues.add(key);
            addIssue({
              code: "MAX_CONSECUTIVOS",
              date: weekStart,
              critical: false,
              message: `${employee.name} acumula ${run} días consecutivos; el máximo configurado es ${maxConsecutive}.`,
            });
          }
        }
      }
    }
  }

  // Transición noche -> tarde y descanso posterior al cierre del sábado 06:00.
  // Solo las noches de lunes a viernes cierran un ciclo; las de sábado y
  // domingo abren el siguiente y pertenecen a otra persona.
  for (const weekStart of weeks) {
    const previousWeekStart = addDaysISO(weekStart, -7);
    const previousNightEmployees = weekdayNightByWeek.get(previousWeekStart);
    if (!previousNightEmployees) continue;
    for (const employeeId of previousNightEmployees) {
      const employee = employeeById.get(employeeId);
      if (!employee) continue;
      const employeeWeek = relevant.filter(
        (assignment) =>
          assignment.employeeId === employeeId &&
          assignment.date >= weekStart &&
          assignment.date <= addDaysISO(weekStart, 6),
      );
      if (employeeWeek.some((assignment) => groupOf(assignment) === NOCHE))
        addIssue({
          code: "NOCHE_CONSECUTIVA",
          date: weekStart,
          critical: true,
          message: `${employee.name} viene de noche la semana anterior y vuelve a tener noche en la semana del ${weekStart}.`,
        });
      else if (
        rules.afternoon > 0 &&
        !employeeWeek.some((assignment) => groupOf(assignment) === TARDE)
      )
        addIssue({
          code: "TRANSICION_NOCHE_SIN_TARDE",
          date: weekStart,
          critical: false,
          message: `${employee.name} terminó noche la semana anterior y no tiene tarde asignada en la semana del ${weekStart}.`,
        });
    }
  }

  // Quien trabajó la noche del viernes descansa sábado y domingo.
  const allForRest = assignments.filter(
    (assignment) =>
      assignment.status !== "CANCELADO" &&
      assignment.employeeId &&
      assignment.date,
  );
  for (const [weekStart, employeeIds] of weekdayNightByWeek) {
    const saturday = addDaysISO(weekStart, 5);
    const sunday = addDaysISO(weekStart, 6);
    for (const employeeId of employeeIds) {
      const weekendAssignments = allForRest.filter(
        (assignment) =>
          assignment.employeeId === employeeId &&
          (assignment.date === saturday || assignment.date === sunday),
      );
      if (!weekendAssignments.length) continue;
      const employee = employeeById.get(employeeId);
      if (weekendAssignments.some((assignment) => assignment.date === saturday))
        addIssue({
          code: "CIERRE_NOCHE_SABADO_ASIGNADO",
          date: saturday,
          critical: true,
          message: `${employee?.name || employeeId} terminó la noche el sábado a las 06:00 y no debe recibir otra asignación ese día.`,
        });
      if (weekendAssignments.some((assignment) => assignment.date === sunday))
        addIssue({
          code: "DESCANSO_POST_NOCHE",
          date: sunday,
          critical: false,
          message: `${employee?.name || employeeId} tiene asignación el domingo posterior a su semana de noche.`,
        });
    }
  }

  // El responsable del domingo debe trabajar el sábado anterior de 13:00 a 17:00.
  for (const day of days.filter(
    (item) => item.kind === "ESPECIAL" && !item.holiday,
  )) {
    const saturday = addDaysISO(day.date, -1);
    if (saturday < from || saturday > to) continue;
    const sundayAssignments = relevant.filter(
      (assignment) =>
        assignment.date === day.date && groupOf(assignment) === MANANA,
    );
    for (const sundayAssignment of sundayAssignments) {
      const saturdayMid = relevant.find(
        (assignment) =>
          assignment.employeeId === sundayAssignment.employeeId &&
          assignment.date === saturday &&
          (assignment.templateId === "domingo-especial" ||
            (assignment.intervals || []).some(
              (interval) =>
                interval.start === "13:00" && interval.end === "17:00",
            )),
      );
      if (!saturdayMid)
        addIssue({
          code: "SABADO_DOMINGO_FALTANTE",
          date: day.date,
          critical: false,
          message: `${sundayAssignment.employeeName || sundayAssignment.employeeId} cubre el domingo ${day.date} sin la franja del sábado 13:00-17:00.`,
        });
    }
  }

  return {
    ok: issues.length === 0,
    rules,
    days,
    issues,
    criticalIssues: issues.filter((issue) => issue.critical !== false),
    summary: {
      from,
      to,
      days: days.length,
      issues: issues.length,
      critical: issues.filter((issue) => issue.critical !== false).length,
    },
  };
}
