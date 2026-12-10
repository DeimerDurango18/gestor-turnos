// Utilidades compartidas de calendario, jornadas y validación de conflictos.
import { intervalsFor } from "./turnos.js";

export const DAY_IN_MILLISECONDS = 86400000;

export function parseDateAtNoon(dateString) {
  return new Date(`${dateString}T12:00:00`);
}

export function toISODateString(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function addDays(date, numberOfDays) {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + numberOfDays,
    12,
    0,
    0,
  );
}

export function addDaysISO(dateString, numberOfDays) {
  return toISODateString(addDays(parseDateAtNoon(dateString), numberOfDays));
}

export function isValidISODate(dateString) {
  return (
    typeof dateString === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(dateString) &&
    !Number.isNaN(Date.parse(`${dateString}T00:00:00.000Z`)) &&
    new Date(`${dateString}T00:00:00.000Z`).toISOString().slice(0, 10) ===
      dateString
  );
}

export function calculateWorkMinutes(intervals = []) {
  return intervals.reduce((totalMinutes, interval) => {
    const [startHour, startMinute] = String(interval.start)
      .split(":")
      .map(Number);
    const endTime = String(interval.end).replace("+1", "");
    const [endHour, endMinute] = endTime.split(":").map(Number);
    let intervalMinutes =
      endHour * 60 + endMinute - (startHour * 60 + startMinute);
    if (interval.overnight || intervalMinutes < 0) intervalMinutes += 1440;
    return totalMinutes + intervalMinutes;
  }, 0);
}

export function migrateFutureMorningAssignments(assignments, asOfDate) {
  const morningTemplateIds = new Set([
    "manana-2",
    "manana-3",
    "sin-sabado",
    "domingo-especial",
    "lunes-festivo",
  ]);
  let changed = false;
  const migratedAssignments = assignments.map((assignment) => {
    if (
      typeof assignment.date !== "string" ||
      assignment.date < asOfDate ||
      assignment.status === "CANCELADO" ||
      !morningTemplateIds.has(assignment.templateId) ||
      !Array.isArray(assignment.intervals)
    )
      return assignment;

    const hasStandardAfternoonEnd = assignment.intervals
      .slice(1)
      .some(({ end }) =>
        ["16:00", "16:30"].includes(String(end).replace("+1", "")),
      );
    const isSaturdayMorningTwo =
      assignment.templateId === "manana-2" &&
      assignment.intervals.length === 1 &&
      assignment.intervals[0].end === "11:30";
    if (!hasStandardAfternoonEnd && !isSaturdayMorningTwo) return assignment;

    let assignmentChanged = false;
    const intervals = assignment.intervals.map((interval) => {
      const isLegacyStart =
        interval.start === "07:00" &&
        (interval.end === "13:00" ||
          (isSaturdayMorningTwo && interval.end === "11:30"));
      if (!isLegacyStart)
        return interval;
      assignmentChanged = true;
      return { ...interval, start: "07:30" };
    });
    if (!assignmentChanged) return assignment;

    changed = true;
    return {
      ...assignment,
      intervals,
      workMinutes: calculateWorkMinutes(intervals),
    };
  });
  return { assignments: migratedAssignments, changed };
}

export function buildIntervals(template, dateString) {
  return intervalsFor(template, dateString).map((interval) => ({
    start: interval.start,
    end: String(interval.end).replace("+1", ""),
    overnight: Boolean(interval.overnight),
  }));
}

export function hasOvernightInterval(intervals = []) {
  return intervals.some((interval) => interval.overnight);
}

export function assignmentLastDate(assignment) {
  if (!assignment) return null;
  return hasOvernightInterval(assignment.intervals)
    ? addDaysISO(assignment.date, 1)
    : assignment.date;
}

export function assignmentOverlapsAvailability(assignment, availabilityEvent) {
  if (
    !assignment ||
    !availabilityEvent ||
    assignment.employeeId !== availabilityEvent.employeeId ||
    assignment.status === "CANCELADO"
  )
    return false;
  return (
    assignment.date <= availabilityEvent.endDate &&
    assignmentLastDate(assignment) >= availabilityEvent.startDate
  );
}

export function findApprovedAbsence(availabilityEvents = [], candidate) {
  return availabilityEvents.find(
    (availabilityEvent) =>
      availabilityEvent.status === "APROBADA" &&
      assignmentOverlapsAvailability(candidate, availabilityEvent),
  );
}

export function findSameDayAssignment(
  assignments = [],
  candidate,
  ignoredAssignmentIds = [],
) {
  const ignoredIds = new Set(ignoredAssignmentIds);
  return assignments.find(
    (assignment) =>
      assignment.status !== "CANCELADO" &&
      !ignoredIds.has(assignment.id) &&
      assignment.employeeId === candidate.employeeId &&
      assignment.date === candidate.date,
  );
}

// Evita que una jornada nocturna se encime con el turno del día siguiente
// o que un turno empiece el mismo día en que termina una noche anterior.
// Las noches consecutivas de la misma persona son compatibles: el descanso
// entre el cierre a las 06:00 y el inicio a las 21:00 lo valida getMinRestConflict.
export function findAdjacentOvernightConflict(
  assignments = [],
  candidate,
  ignoredAssignmentIds = [],
  resolveGroup = null,
) {
  const ignoredIds = new Set(ignoredAssignmentIds);
  const candidateIsOvernight = hasOvernightInterval(candidate.intervals);
  const candidateGroup = resolveGroup ? resolveGroup(candidate) : null;
  const previousDate = addDaysISO(candidate.date, -1);
  const nextDate = addDaysISO(candidate.date, 1);
  return assignments.find((assignment) => {
    if (
      assignment.status === "CANCELADO" ||
      ignoredIds.has(assignment.id) ||
      assignment.employeeId !== candidate.employeeId
    )
      return false;
    const assignmentIsOvernight = hasOvernightInterval(assignment.intervals);
    const bothNight =
      candidateGroup === "NOCHE" &&
      (resolveGroup ? resolveGroup(assignment) : null) === "NOCHE";
    if (bothNight) return false;
    if (candidateIsOvernight && assignment.date === nextDate) return true;
    if (assignmentIsOvernight && assignment.date === previousDate) return true;
    return false;
  });
}

function toMinutesOnDate(baseDate, timeText, isOvernightEnd = false) {
  const base = parseDateAtNoon(baseDate).getTime();
  const text = String(timeText || "").replace("+1", "");
  const [h, m] = text.split(":").map(Number);
  return base - 12 * 60 * 60 * 1000 + (h * 60 + m + (isOvernightEnd ? 1440 : 0)) * 60 * 1000;
}

function assignmentStartMillis(assignment) {
  if (!assignment?.intervals?.length) return null;
  const first = assignment.intervals[0];
  const text = String(first.start || "");
  const [h, m] = text.split(":").map(Number);
  return parseDateAtNoon(assignment.date).getTime() - 12 * 60 * 60 * 1000 + (h * 60 + m) * 60 * 1000;
}

function assignmentEndMillis(assignment) {
  if (!assignment?.intervals?.length) return null;
  const last = assignment.intervals[assignment.intervals.length - 1];
  const text = String(last.end || "").replace("+1", "");
  const [h, m] = text.split(":").map(Number);
  const extraDay = last.overnight || String(last.end).includes("+1") ? 1440 : 0;
  return parseDateAtNoon(assignment.date).getTime() - 12 * 60 * 60 * 1000 + (h * 60 + m + extraDay) * 60 * 1000;
}

export function getMinRestConflict(assignments = [], candidate, minRestHours, ignoredAssignmentIds = []) {
  const requiredHours = Number(minRestHours);
  if (!Number.isFinite(requiredHours) || requiredHours <= 0) return null;
  const ignoredIds = new Set(ignoredAssignmentIds);
  const candidateStart = assignmentStartMillis(candidate);
  const candidateEnd = assignmentEndMillis(candidate);
  if (candidateStart == null || candidateEnd == null) return null;
  const minRestMs = requiredHours * 60 * 60 * 1000;
  return (
    assignments.find((assignment) => {
      if (
        assignment.status === "CANCELADO" ||
        ignoredIds.has(assignment.id) ||
        assignment.employeeId !== candidate.employeeId
      )
        return false;
      const start = assignmentStartMillis(assignment);
      const end = assignmentEndMillis(assignment);
      if (start == null || end == null) return false;
      const gapBefore = candidateStart - end; // assignment ends before candidate starts
      const gapAfter = start - candidateEnd;  // candidate ends before assignment starts
      if (gapBefore >= 0 && gapBefore < minRestMs) return true;
      if (gapAfter >= 0 && gapAfter < minRestMs) return true;
      return false;
    }) || null
  );
}

export function countConsecutiveWorkDays(assignments = [], candidate, ignoredAssignmentIds = []) {
  const ignoredIds = new Set(ignoredAssignmentIds);
  const worked = new Set(
    assignments
      .filter(
        (a) =>
          a.status !== "CANCELADO" &&
          !ignoredIds.has(a.id) &&
          a.employeeId === candidate.employeeId,
      )
      .map((a) => a.date),
  );
  worked.add(candidate.date);
  // count streak including candidate by expanding both directions
  let count = 1;
  let d = addDaysISO(candidate.date, -1);
  while (worked.has(d)) {
    count++;
    d = addDaysISO(d, -1);
    if (count > 60) break;
  }
  d = addDaysISO(candidate.date, 1);
  while (worked.has(d)) {
    count++;
    d = addDaysISO(d, 1);
    if (count > 60) break;
  }
  return count;
}

export function getWeekStart(dateString) {
  const normalizedDate = parseDateAtNoon(dateString);
  const daysSinceMonday = (normalizedDate.getDay() + 6) % 7;
  return toISODateString(addDays(normalizedDate, -daysSinceMonday));
}

export function getDayOfWeek(dateString) {
  return parseDateAtNoon(dateString).getDay();
}

export function countInclusiveDays(startDate, endDate) {
  const start = parseDateAtNoon(startDate);
  const end = parseDateAtNoon(endDate);
  return Math.floor((end - start) / DAY_IN_MILLISECONDS) + 1;
}

export function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || "").trim());
}

export function formatTimeRange(intervals = []) {
  return intervals
    .map(
      (interval) =>
        `${interval.start}–${interval.end}${interval.overnight ? " (+1 día)" : ""}`,
    )
    .join(" / ");
}
