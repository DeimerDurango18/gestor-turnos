// Cálculo de horas ordinarias, extras y recargos a partir de asignaciones.
// Módulo configurable: los porcentajes/umbrales se toman de settings.overtimeRules.
import {
  addDaysISO,
  calculateWorkMinutes,
  getDayOfWeek,
  getWeekStart,
  isValidISODate,
  parseDateAtNoon,
} from "./horario.js";

function parseHHMM(value, fallback) {
  const text = typeof value === "string" ? value : fallback;
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(text || "");
  if (!m) {
    const fb = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(fallback || "00:00");
    return { h: Number(fb[1]), m: Number(fb[2]) };
  }
  return { h: Number(m[1]), m: Number(m[2]) };
}

function minutesOfDay(date, h, m, dayOffset = 0) {
  const base = parseDateAtNoon(date).getTime() - 12 * 60 * 60 * 1000;
  return base + (dayOffset * 1440 + h * 60 + m) * 60 * 1000;
}

function isNightMinute(minuteMs, nightStartMin, nightEndMin) {
  const d = new Date(minuteMs);
  const min = d.getHours() * 60 + d.getMinutes();
  if (nightStartMin === nightEndMin) return false;
  if (nightStartMin < nightEndMin) return min >= nightStartMin && min < nightEndMin;
  return min >= nightStartMin || min < nightEndMin;
}

function splitIntervalMinutes(interval, date, nightStartMin, nightEndMin) {
  const startText = String(interval.start || "00:00");
  const endText = String(interval.end || "00:00").replace("+1", "");
  const [sh, sm] = startText.split(":").map(Number);
  const [eh, em] = endText.split(":").map(Number);
  let start = minutesOfDay(date, sh, sm, 0);
  let end = minutesOfDay(date, eh, em, interval.overnight || String(interval.end || "").includes("+1") ? 1 : 0);
  if (end <= start) end += 24 * 60 * 60 * 1000;
  let nightMin = 0;
  let dayMin = 0;
  for (let t = start; t < end; t += 60 * 1000) {
    if (isNightMinute(t, nightStartMin, nightEndMin)) nightMin++; else dayMin++;
  }
  return { nightMin, dayMin, total: nightMin + dayMin };
}

export function calculateOvertime({
  employees = [],
  assignments = [],
  settings = {},
  from,
  to,
  holidays,
}) {
  if (!isValidISODate(from) || !isValidISODate(to) || to < from)
    throw new Error("Período inválido para cálculo de horas extras.");

  const rules = settings.overtimeRules || {};
  const dailyOrdinaryHours = Number(rules.dailyOrdinaryHours ?? 8);
  const weeklyOrdinaryHours = Number(rules.weeklyOrdinaryHours ?? 44);
  const ns = parseHHMM(rules.nightStart, "21:00");
  const ne = parseHHMM(rules.nightEnd, "06:00");
  const nightStartMin = ns.h * 60 + ns.m;
  const nightEndMin = ne.h * 60 + ne.m;
  const surcharges = rules.surcharges || {};
  const holidaySet = new Set(Array.isArray(holidays) ? holidays : settings.holidays || []);

  const calculationFrom = getWeekStart(from);
  const calculationTo = addDaysISO(getWeekStart(to), 6);
  const activeAssignments = (assignments || []).filter(
    (assignment) =>
      assignment.status !== "CANCELADO" &&
      assignment.date >= calculationFrom &&
      assignment.date <= calculationTo,
  );

  const byEmployee = new Map();
  for (const employee of employees.filter((e) => e && e.active !== false)) {
    byEmployee.set(employee.id, {
      employeeId: employee.id,
      name: employee.name,
      document: employee.document || "",
      position: employee.position || "",
      totalMinutes: 0,
      ordinaryMinutes: 0,
      extraMinutes: 0,
      extraDiurnaMinutes: 0,
      extraNocturnaMinutes: 0,
      recargoNocturnoMinutes: 0,
      dominicalMinutes: 0,
      extraDominicalDiurnaMinutes: 0,
      extraDominicalNocturnaMinutes: 0,
      weekly: [],
    });
  }

  const perEmpWeek = new Map();
  for (const a of activeAssignments) {
    if (!byEmployee.has(a.employeeId)) {
      byEmployee.set(a.employeeId, {
        employeeId: a.employeeId, name: a.employeeName || a.employeeId, document: "", position: "",
        totalMinutes: 0, ordinaryMinutes: 0, extraMinutes: 0,
        extraDiurnaMinutes: 0, extraNocturnaMinutes: 0, recargoNocturnoMinutes: 0,
        dominicalMinutes: 0, extraDominicalDiurnaMinutes: 0, extraDominicalNocturnaMinutes: 0, weekly: [],
      });
    }
    const week = getWeekStart(a.date);
    const key = `${a.employeeId}|${week}`;
    if (!perEmpWeek.has(key)) perEmpWeek.set(key, { employeeId: a.employeeId, week, assignments: [] });
    perEmpWeek.get(key).assignments.push(a);
  }

  function classifyDayMinutes(assignment) {
    const date = assignment.date;
    const dow = getDayOfWeek(date);
    const isDominical = dow === 0 || holidaySet.has(date);
    let nightMin = 0;
    let dayMin = 0;
    for (const interval of assignment.intervals || []) {
      const r = splitIntervalMinutes(interval, date, nightStartMin, nightEndMin);
      nightMin += r.nightMin;
      dayMin += r.dayMin;
    }
    const total = assignment.workMinutes || (nightMin + dayMin);
    return { total, dayMin, nightMin, isDominical };
  }

  for (const { employeeId, week, assignments: weekAssignments } of perEmpWeek.values()) {
    const emp = byEmployee.get(employeeId);
    const dayInfos = weekAssignments
      .map((a) => ({ a, ...classifyDayMinutes(a) }))
      .sort((x, y) => x.a.date.localeCompare(y.a.date));
    const weekTotal = dayInfos.reduce((s, d) => s + d.total, 0);
    const dailyCapMin = dailyOrdinaryHours * 60;
    const weeklyCapMin = weeklyOrdinaryHours * 60;

    let ordinaryAccum = 0;
    const details = [];
    for (const info of dayInfos) {
      const dailyOrd = Math.min(info.total, dailyCapMin);
      const dailyExtra = Math.max(0, info.total - dailyCapMin);
      details.push({ ...info, finalOrd: dailyOrd, finalExtra: dailyExtra });
      ordinaryAccum += dailyOrd;
    }
    if (ordinaryAccum > weeklyCapMin) {
      let excess = ordinaryAccum - weeklyCapMin;
      for (let detailIndex = details.length - 1; detailIndex >= 0; detailIndex--) {
        const d = details[detailIndex];
        if (excess <= 0) break;
        const move = Math.min(d.finalOrd, excess);
        d.finalOrd -= move;
        d.finalExtra += move;
        excess -= move;
      }
      ordinaryAccum = weeklyCapMin;
    }

    const weekSummary = { week, totalMinutes: 0, ordinaryMinutes: 0, extraMinutes: 0 };
    for (const d of details) {
      if (d.a.date < from || d.a.date > to) continue;
      emp.totalMinutes += d.total;
      emp.ordinaryMinutes += d.finalOrd;
      emp.extraMinutes += d.finalExtra;
      weekSummary.totalMinutes += d.total;
      weekSummary.ordinaryMinutes += d.finalOrd;
      weekSummary.extraMinutes += d.finalExtra;

      const total = d.total || 1;
      const nightRatio = d.nightMin / total;
      const dayRatio = d.dayMin / total;
      const extraNight = Math.round(d.finalExtra * nightRatio);
      const extraDay = d.finalExtra - extraNight;
      const ordNight = Math.round(d.finalOrd * nightRatio);
      if (d.isDominical) {
        emp.dominicalMinutes += d.finalOrd;
        emp.extraDominicalDiurnaMinutes += extraDay;
        emp.extraDominicalNocturnaMinutes += extraNight;
      } else {
        emp.recargoNocturnoMinutes += ordNight;
        emp.extraDiurnaMinutes += extraDay;
        emp.extraNocturnaMinutes += extraNight;
      }
    }
    if (weekSummary.totalMinutes > 0) emp.weekly.push(weekSummary);
  }

  const round2 = (min) => Math.round((min / 60) * 100) / 100;
  const employeesResult = [...byEmployee.values()].map((e) => ({
    ...e,
    totalHours: round2(e.totalMinutes),
    ordinaryHours: round2(e.ordinaryMinutes),
    extraHours: round2(e.extraMinutes),
    extraDiurnaHours: round2(e.extraDiurnaMinutes),
    extraNocturnaHours: round2(e.extraNocturnaMinutes),
    recargoNocturnoHours: round2(e.recargoNocturnoMinutes),
    dominicalHours: round2(e.dominicalMinutes),
    extraDominicalDiurnaHours: round2(e.extraDominicalDiurnaMinutes),
    extraDominicalNocturnaHours: round2(e.extraDominicalNocturnaMinutes),
    weekly: e.weekly.map((w) => ({
      ...w,
      totalHours: round2(w.totalMinutes),
      ordinaryHours: round2(w.ordinaryMinutes),
      extraHours: round2(w.extraMinutes),
    })),
  }));

  const totals = employeesResult.reduce(
    (acc, e) => {
      if (e.totalMinutes > 0) acc.employees += 1;
      acc.totalHours += e.totalHours;
      acc.ordinaryHours += e.ordinaryHours;
      acc.extraHours += e.extraHours;
      return acc;
    },
    { employees: 0, totalHours: 0, ordinaryHours: 0, extraHours: 0 },
  );
  totals.totalHours = Math.round(totals.totalHours * 100) / 100;
  totals.ordinaryHours = Math.round(totals.ordinaryHours * 100) / 100;
  totals.extraHours = Math.round(totals.extraHours * 100) / 100;

  return {
    from,
    to,
    rules: {
      dailyOrdinaryHours,
      weeklyOrdinaryHours,
      nightStart: rules.nightStart || "21:00",
      nightEnd: rules.nightEnd || "06:00",
      surcharges,
    },
    totals,
    employees: employeesResult,
  };
}

export function buildOvertimeSheet(report) {
  return {
    name: "Horas extras",
    title: `Cálculo de horas extras (${report.from} a ${report.to})`,
    headers: [
      "Colaborador",
      "Documento",
      "Horas totales",
      "Horas ordinarias",
      "Horas extras",
      "Extra diurna",
      "Extra nocturna",
      "Recargo nocturno",
      "Dominical/festivo ord.",
      "Extra dominical diurna",
      "Extra dominical nocturna",
    ],
    widths: [26, 14, 12, 14, 12, 12, 14, 16, 18, 20, 22],
    rows: (report.employees || []).map((e) => [
      e.name,
      e.document,
      e.totalHours,
      e.ordinaryHours,
      e.extraHours,
      e.extraDiurnaHours,
      e.extraNocturnaHours,
      e.recargoNocturnoHours,
      e.dominicalHours,
      e.extraDominicalDiurnaHours,
      e.extraDominicalNocturnaHours,
    ]),
  };
}
