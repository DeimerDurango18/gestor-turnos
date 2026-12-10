import "dotenv/config";
import { loadDb } from "../src/legacy/baseDatos.js";
import { validateCoverage } from "../src/legacy/cobertura.js";
import {
  addDaysISO,
  getWeekStart,
  isValidISODate,
} from "../src/legacy/horario.js";

const args = new Map(
  process.argv
    .slice(2)
    .map((argument) => argument.replace(/^--/, "").split("="))
    .filter(([key, value]) => key && value),
);

const now = new Date();
const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
const from = args.get("from") || getWeekStart(today);
const to = args.get("to") || addDaysISO(from, 6);

if (!isValidISODate(from) || !isValidISODate(to) || from > to) {
  console.error("Rango inválido. Usa --from=YYYY-MM-DD --to=YYYY-MM-DD.");
  process.exit(2);
}

const db = await loadDb();
const validation = validateCoverage({
  assignments: db.assignments,
  employees: db.employees,
  availabilityEvents: db.availabilityEvents,
  templates: db.templates,
  settings: {
    weeklySlots: db.settings.weeklySlots,
    maxWeeklyHours: db.settings.maxWeeklyHours,
    minRestHours: db.settings.minRestHours,
    maxConsecutiveDays: db.settings.maxConsecutiveDays,
    minWeeklyRestDays: db.settings.minWeeklyRestDays,
    holidays: db.settings.holidays || [],
  },
  coverage: db.settings.coverage,
  from,
  to,
});

const kindLabels = {
  HABIL: "Hábil",
  SABADO: "Sábado",
  ESPECIAL: "Especial",
  CERRADO: "Cerrado",
};

console.log(`Auditoría de cobertura ${from} a ${to}`);
console.log(
  `Reglas: noche=${validation.rules.night}, tarde=${validation.rules.afternoon}, mañana=${validation.rules.morning}, sábado mañana=${validation.rules.saturdayMorning}, domingo=${validation.rules.sunday}, festivo=${validation.rules.holiday}`,
);
console.log("");
console.log("Fecha       Día       Tipo      Noche  Tarde  Mañana  Total");
console.log("-".repeat(64));
const dayNames = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
for (const day of validation.days) {
  const dayName = dayNames[new Date(`${day.date}T12:00:00`).getDay()];
  console.log(
    `${day.date}  ${dayName}       ${String(kindLabels[day.kind] || day.kind).padEnd(9)} ${String(day.night).padEnd(6)} ${String(day.afternoon).padEnd(6)} ${String(day.morning).padEnd(7)} ${day.total}`,
  );
}

const criticalIssues = validation.criticalIssues;
const advisoryIssues = validation.issues.filter(
  (issue) => issue.critical === false,
);
console.log("");
console.log(
  `Días auditados: ${validation.days.length} | incidencias críticas: ${criticalIssues.length} | avisos: ${advisoryIssues.length}`,
);
if (criticalIssues.length) {
  console.log("\nINCIDENCIAS CRÍTICAS (bloquean la publicación):");
  for (const issue of criticalIssues)
    console.log(` - ${issue.date} [${issue.code}] ${issue.message}`);
}
if (advisoryIssues.length) {
  console.log("\nAvisos (no bloquean la publicación):");
  for (const issue of advisoryIssues)
    console.log(` - ${issue.date} [${issue.code}] ${issue.message}`);
}
if (!validation.issues.length) console.log("Cobertura conforme.");

process.exit(criticalIssues.length ? 1 : 0);
