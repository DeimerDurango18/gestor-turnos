// Módulo universal de ausencias y reemplazos automáticos.
// Gestiona la detección automática de ausencias y la distribución equitativa de
// reemplazos manteniendo todas las reglas de negocio existentes.
import { randomUUID } from "node:crypto";
import {
  DAY_IN_MILLISECONDS,
  addDays,
  addDaysISO,
  buildIntervals,
  calculateWorkMinutes,
  findAdjacentOvernightConflict,
  findApprovedAbsence,
  getMinRestConflict,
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
import { SHIFT_TEMPLATES } from "./turnos.js";

// Tipos de ausencia soportados
export const ABSENCE_TYPES = {
  VACACIONES: "VACACIONES",
  INCAPACIDAD: "INCAPACIDAD",
  PERMISO_PERSONAL: "PERMISO_PERSONAL",
  LICENCIA: "LICENCIA",
  CALAMIDAD_DOMESTICA: "CALAMIDAD_DOMESTICA",
  AUSENCIA_JUSTIFICADA: "AUSENCIA_JUSTIFICADA",
  SUSPENSION: "SUSPENSION",
  OTRO: "OTRO",
};

// Estados de ausencia
export const ABSENCE_STATUS = {
  REGISTRADA: "REGISTRADA",
  PENDIENTE: "PENDIENTE",
  APROBADA: "APROBADA",
  RECHAZADA: "RECHAZADA",
  CANCELADA: "CANCELADA",
};

// Categorías de ausencia para manejo especial
export const ABSENCE_CATEGORIES = {
  LONG_TERM: [ABSENCE_TYPES.VACACIONES, ABSENCE_TYPES.LICENCIA],
  SHORT_TERM: [ABSENCE_TYPES.INCAPACIDAD, ABSENCE_TYPES.PERMISO_PERSONAL],
  EMERGENCY: [ABSENCE_TYPES.CALAMIDAD_DOMESTICA, ABSENCE_TYPES.SUSPENSION],
  OTHER: [ABSENCE_TYPES.AUSENCIA_JUSTIFICADA, ABSENCE_TYPES.OTRO],
};

// Inicializar historial de reemplazos por empleado
function initializeReplacementHistory(employees) {
  const history = new Map();
  for (const employee of employees) {
    history.set(employee.id, {
      replacements: [],
      totalReplacements: 0,
      replacementsByType: new Map(),
      lastReplacement: null,
    });
  }
  return history;
}

// Calcular puntaje de equidad para reemplazo considering historial
function calculateReplacementFairness(employeeId, replacementHistory) {
  const history = replacementHistory.get(employeeId) || {
    replacements: [],
    totalReplacements: 0,
    replacementsByType: new Map(),
    lastReplacement: null,
  };
  return history.totalReplacements;
}

// Evaluar si un empleado es elegible para reemplazar un turno específico
function evaluateReplacementEligibility({
  employee,
  absentEmployee,
  template,
  date,
  existingAssignments,
  availabilityEvents,
  templates,
  fairness,
  replacementHistory,
  rules,
  maxWeeklyHours,
  minRestHours,
  maxConsecutiveDays,
  minWeeklyRestDays,
  holidays,
}) {
  // 1. Empleado activo
  if (!employee || employee.active === false)
    return { eligible: false, reason: "colaborador inactivo" };

  // 2. No puede reemplazarse a sí mismo
  if (employee.id === absentEmployee.id)
    return { eligible: false, reason: "no puede reemplazarse a sí mismo" };

  // 3. Excluido de la plantilla
  if (Array.isArray(employee.excludedTemplateIds) && employee.excludedTemplateIds.includes(template.id))
    return { eligible: false, reason: `excluido de ${template.name || template.id}` };

  // 4. Ausencia aprobada
  const candidate = {
    employeeId: employee.id,
    date,
    intervals: buildIntervals(template, date),
    templateId: template.id,
  };
  if (findApprovedAbsence(availabilityEvents, candidate))
    return { eligible: false, reason: "ausencia aprobada" };

  // 5. Ya tiene un turno ese día
  const roster = existingAssignments.filter(
    (a) => a.employeeId === employee.id && a.status !== "CANCELADO"
  );
  if (roster.some((a) => a.date === date && a.status !== "CANCELADO"))
    return { eligible: false, reason: "ya tiene un turno ese día" };

  // 6. Conflictos de solapamiento nocturno
  if (findAdjacentOvernightConflict(roster, candidate, [], coverageGroup))
    return { eligible: false, reason: "solapamiento con jornada nocturna" };

  // 7. Descanso mínimo
  const restHours = Number(employee.minRestHours ?? minRestHours) || 0;
  if (restHours > 0 && getMinRestConflict(roster, candidate, restHours))
    return { eligible: false, reason: `descanso menor a ${restHours} h` };

  // 8. Días consecutivos
  const consecutiveLimit = Number(employee.maxConsecutiveDays ?? maxConsecutiveDays) || 0;
  if (consecutiveLimit > 0) {
    const worked = new Set();
    for (const assignment of roster) {
      if (assignment.status === "CANCELADO") continue;
      worked.add(assignment.date);
      if (hasOvernightInterval(assignment.intervals))
        worked.add(addDaysISO(assignment.date, 1));
    }
    worked.add(date);
    if (hasOvernightInterval(candidate.intervals))
      worked.add(addDaysISO(date, 1));
    let run = 1;
    let cursor = addDaysISO(date, -1);
    while (worked.has(cursor)) {
      run++;
      cursor = addDaysISO(cursor, -1);
    }
    cursor = addDaysISO(date, 1);
    while (worked.has(cursor)) {
      run++;
      cursor = addDaysISO(cursor, 1);
    }
    if (run > consecutiveLimit)
      return { eligible: false, reason: `supera ${consecutiveLimit} días consecutivos` };
  }

  // 9. Límite semanal (solo para no-noche)
  const group = coverageGroup(template.id, template);
  const weeklyLimit = Number(employee.maxWeeklyHours ?? maxWeeklyHours) || 0;
  if (group !== NOCHE && weeklyLimit > 0) {
    const weekStart = getWeekStart(date);
    const weekMinutes = roster
      .filter((a) => getWeekStart(a.date) === weekStart)
      .reduce((total, a) => total + (a.workMinutes || 0), 0);
    if (weekMinutes + calculateWorkMinutes(candidate.intervals) > weeklyLimit * 60)
      return { eligible: false, reason: `supera ${weeklyLimit} h semanales` };
  }

  // 10. Historial de reemplazos equitativo
  const replacementCount = calculateReplacementFairness(employee.id, replacementHistory);
  const maxReplacements = Math.ceil((11 - 1) / 3); // Máximo 3 reemplazos por empleado en promedio
  if (replacementCount >= maxReplacements)
    return { eligible: false, reason: `ya tiene ${replacementCount} reemplazos asignados` };

  return { eligible: true, score: replacementCount };
}

// Detectar ausencias que afectan turnos existentes
export function detectAbsenceConflicts({
  absence,
  assignments,
  availabilityEvents,
}) {
  if (!absence || !Array.isArray(assignments)) return [];
  if (absence.status !== ABSENCE_STATUS.APROBADA) return [];

  const conflicts = [];
  for (const assignment of assignments) {
    if (assignment.status === "CANCELADO") continue;
    if (assignment.employeeId !== absence.employeeId) continue;

    const absenceStart = parseDateAtNoon(absence.startDate);
    const absenceEnd = parseDateAtNoon(absence.endDate);
    const assignmentDate = parseDateAtNoon(assignment.date);
    const assignmentLastDate = hasOvernightInterval(assignment.intervals)
      ? parseDateAtNoon(addDaysISO(assignment.date, 1))
      : assignmentDate;

    // Verificar solapamiento
    if (
      assignmentDate <= absenceEnd &&
      assignmentLastDate >= absenceStart
    ) {
      conflicts.push({
        assignment,
        absence,
        type: absence.type,
        date: assignment.date,
        templateId: assignment.templateId,
        templateName: assignment.templateName,
      });
    }
  }
  return conflicts;
}

// Buscar reemplazos elegibles para un turno específico
export function findReplacementCandidates({
  absentEmployeeId,
  assignment,
  allEmployees,
  existingAssignments,
  availabilityEvents,
  templates,
  fairness,
  replacementHistory,
  rules,
  maxWeeklyHours,
  minRestHours,
  maxConsecutiveDays,
  minWeeklyRestDays,
  holidays,
}) {
  const template = templates.find((t) => t.id === assignment.templateId);
  if (!template) return [];

  const absentEmployee = allEmployees.find((e) => e.id === absentEmployeeId);
  if (!absentEmployee) return [];

  const candidates = [];
  for (const employee of allEmployees) {
    if (employee.id === absentEmployeeId) continue;

    const eligibility = evaluateReplacementEligibility({
      employee,
      absentEmployee,
      template,
      date: assignment.date,
      existingAssignments,
      availabilityEvents,
      templates,
      fairness,
      replacementHistory,
      rules,
      maxWeeklyHours,
      minRestHours,
      maxConsecutiveDays,
      minWeeklyRestDays,
      holidays,
    });

    if (eligibility.eligible) {
      candidates.push({
        employee,
        eligibility,
        score: eligibility.score || 0,
      });
    }
  }

  // Ordenar por puntaje de equidad (menor número de reemplazos primero)
  candidates.sort((a, b) => a.score - b.score || a.employee.name.localeCompare(b.employee.name));
  return candidates;
}

// Distribuir reemplazos de forma equitativa
export function distributeReplacementsEquitably({
  conflicts,
  allEmployees,
  existingAssignments,
  availabilityEvents,
  templates,
  fairness,
  replacementHistory,
  rules,
  maxWeeklyHours,
  minRestHours,
  maxConsecutiveDays,
  minWeeklyRestDays,
  holidays,
  asSuggestions = false,
}) {
  const assignments = [];
  const warnings = [];
  const usedEmployees = new Set();

  // Agrupar conflictos por fecha para distribución diaria
  const conflictsByDate = new Map();
  for (const conflict of conflicts) {
    if (!conflictsByDate.has(conflict.date))
      conflictsByDate.set(conflict.date, []);
    conflictsByDate.get(conflict.date).push(conflict);
  }

  // Procesar cada fecha
  for (const [date, dateConflicts] of conflictsByDate) {
    const dateAssignments = [...existingAssignments.filter((a) => a.date === date)];

    for (const conflict of dateConflicts) {
      const candidates = findReplacementCandidates({
        absentEmployeeId: conflict.assignment.employeeId,
        assignment: conflict.assignment,
        allEmployees,
        existingAssignments: dateAssignments,
        availabilityEvents,
        templates,
        fairness,
        replacementHistory,
        rules,
        maxWeeklyHours,
        minRestHours,
        maxConsecutiveDays,
        minWeeklyRestDays,
        holidays,
      });

      if (!candidates.length) {
        warnings.push(
          `No hay colaborador elegible para reemplazar ${conflict.assignment.employeeName || conflict.assignment.employeeId} en ${conflict.date} (${conflict.assignment.templateName || conflict.assignment.templateId}).`
        );
        continue;
      }

      // Seleccionar el candidato con mejor puntaje que no haya sido usado hoy
      const selected = candidates.find((c) => !usedEmployees.has(c.employee.id)) || candidates[0];

      const template = templates.find((t) => t.id === conflict.assignment.templateId);
      if (!template) continue;

      const intervals = buildIntervals(template, date);
      const common = {
        id: asSuggestions ? randomUUID() : `${template.id}-${selected.employee.id}-${date}`,
        employeeId: selected.employee.id,
        employeeName: selected.employee.name,
        templateId: template.id,
        templateName: template.name,
        group: template.group,
        date,
        intervals,
        workMinutes: calculateWorkMinutes(intervals),
        replacementFor: conflict.assignment.employeeId,
        replacementForId: conflict.assignment.employeeId,
        replacementForName: conflict.assignment.employeeName,
        notes: `Reemplazo por ${conflict.type}`,
      };
      const newAssignment = asSuggestions
        ? {
            ...common,
            status: "PENDIENTE",
            reason: `Reemplazo por ${conflict.type}`,
            assignmentId: null,
            resolvedAt: null,
            resolvedBy: null,
          }
        : {
            ...common,
            status: "BORRADOR",
            source: "REEMPLAZO",
            protected: false,
          };

      assignments.push(newAssignment);
      usedEmployees.add(selected.employee.id);
      dateAssignments.push(newAssignment);

      // Actualizar historial de reemplazos
      const history = replacementHistory.get(selected.employee.id);
      if (history) {
        history.replacements.push({
          date,
          templateId: template.id,
          replacedEmployeeId: conflict.assignment.employeeId,
          replacedEmployeeName: conflict.assignment.employeeName,
          type: conflict.type,
          timestamp: new Date().toISOString(),
        });
        history.totalReplacements++;
        history.lastReplacement = date;
      }

      // Actualizar equidad
      const fairnessCounters = fairness.get(selected.employee.id);
      if (fairnessCounters) {
        fairnessCounters.minutes += calculateWorkMinutes(intervals);
        const group = coverageGroup(template.id, template);
        if (group === NOCHE) fairnessCounters.nightDays++;
        if (group === TARDE) fairnessCounters.afternoonDays++;
        if (group === MANANA) fairnessCounters.morningDays++;
        const dayOfWeek = parseDateAtNoon(date).getDay();
        if (dayOfWeek === 6) fairnessCounters.saturdays.add(date);
        if (dayOfWeek === 0) fairnessCounters.sundays.add(date);
      }
    }
  }

  return {
    assignments: asSuggestions ? [] : assignments,
    suggestions: asSuggestions ? assignments : [],
    warnings,
  };
}

// Función principal para manejar ausencias y generar reemplazos
export function handleAbsenceAndGenerateReplacements({
  absence,
  assignments,
  employees,
  availabilityEvents,
  templates = SHIFT_TEMPLATES,
  weeklySlots = {},
  coverage = null,
  maxWeeklyHours = 0,
  minRestHours = 0,
  maxConsecutiveDays = 0,
  minWeeklyRestDays = 0,
  holidays = [],
}) {
  if (!absence) throw new Error("Ausencia no proporcionada.");
  if (absence.status !== ABSENCE_STATUS.APROBADA) {
    return {
      assignments: [],
      suggestions: [],
      warnings: [],
      conflicts: [],
    };
  }

  const rules = resolveCoverage(coverage, weeklySlots);
  const holidayMap = normalizeHolidays(holidays);
  const activeEmployees = employees.filter((e) => e.active !== false);

  // Inicializar historial de reemplazos
  const replacementHistory = initializeReplacementHistory(activeEmployees);

  // Inicializar equidad
  const fairness = new Map();
  for (const employee of activeEmployees) {
    fairness.set(employee.id, {
      minutes: 0,
      morningDays: 0,
      afternoonDays: 0,
      nightDays: 0,
      saturdays: new Set(),
      sundays: new Set(),
      holidays: new Set(),
    });
  }

  // Detectar conflictos
  const conflicts = detectAbsenceConflicts({
    absence,
    assignments,
    availabilityEvents,
  });

  if (!conflicts.length) {
    return {
      assignments: [],
      suggestions: [],
      warnings: [],
      conflicts: [],
    };
  }

  // Distribuir reemplazos equitativamente
  const result = distributeReplacementsEquitably({
    conflicts,
    allEmployees: activeEmployees,
    existingAssignments: assignments,
    availabilityEvents,
    templates,
    fairness,
    replacementHistory,
    rules,
    maxWeeklyHours,
    minRestHours,
    maxConsecutiveDays,
    minWeeklyRestDays,
    holidays,
    asSuggestions: true,
  });

  return {
    assignments: [],
    suggestions: result.suggestions,
    warnings: result.warnings,
    conflicts,
    summary: {
      totalConflicts: conflicts.length,
      totalSuggestions: result.suggestions.length,
      absenceType: absence.type,
      absenceFrom: absence.startDate,
      absenceTo: absence.endDate,
    },
  };
}

export function buildReplacementSuggestions(options) {
  return handleAbsenceAndGenerateReplacements(options);
}