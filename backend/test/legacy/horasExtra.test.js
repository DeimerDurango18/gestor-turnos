import test from "node:test";
import assert from "node:assert/strict";
import { calculateOvertime } from "../../src/legacy/horasExtra.js";

const employee = {
  id: "employee-1",
  name: "Colaborador de prueba",
  active: true,
};

function assignment(date, start, end, workMinutes, overnight = false) {
  return {
    id: `${date}-${start}`,
    employeeId: employee.id,
    employeeName: employee.name,
    date,
    status: "PUBLICADO",
    workMinutes,
    intervals: [{ start, end, overnight }],
  };
}

const baseSettings = {
  overtimeRules: {
    dailyOrdinaryHours: 8,
    weeklyOrdinaryHours: 44,
    nightStart: "21:00",
    nightEnd: "06:00",
    surcharges: {},
  },
};

test("calcula horas diurnas adicionales al máximo diario", () => {
  const { employees } = calculateOvertime({
    employees: [employee],
    assignments: [
      assignment("2026-01-05", "08:00", "18:00", 600),
    ],
    settings: baseSettings,
    from: "2026-01-05",
    to: "2026-01-05",
  });

  assert.equal(employees[0].ordinaryHours, 8);
  assert.equal(employees[0].extraHours, 2);
  assert.equal(employees[0].extraDiurnaHours, 2);
});

test("clasifica minutos nocturnos en jornadas que cruzan medianoche", () => {
  const { employees } = calculateOvertime({
    employees: [employee],
    assignments: [
      assignment("2026-01-05", "20:00", "04:00+1", 480, true),
    ],
    settings: baseSettings,
    from: "2026-01-05",
    to: "2026-01-05",
  });

  assert.equal(employees[0].totalHours, 8);
  assert.equal(employees[0].recargoNocturnoHours, 7);
});

test("considera el resto de la semana para el corte de horas ordinarias", () => {
  const assignments = [
    assignment("2026-01-05", "08:00", "16:00", 480),
    assignment("2026-01-06", "08:00", "16:00", 480),
    assignment("2026-01-07", "08:00", "16:00", 480),
    assignment("2026-01-08", "08:00", "16:00", 480),
    assignment("2026-01-09", "08:00", "16:00", 480),
    assignment("2026-01-10", "08:00", "16:00", 480),
  ];
  const { employees } = calculateOvertime({
    employees: [employee],
    assignments,
    settings: baseSettings,
    from: "2026-01-07",
    to: "2026-01-10",
  });

  assert.equal(employees[0].totalHours, 32);
  assert.equal(employees[0].ordinaryHours, 28);
  assert.equal(employees[0].extraHours, 4);
});

test("clasifica un festivo configurado como dominical o festivo", () => {
  const { employees } = calculateOvertime({
    employees: [employee],
    assignments: [
      assignment("2026-01-05", "08:00", "16:00", 480),
    ],
    settings: { ...baseSettings, holidays: ["2026-01-05"] },
    from: "2026-01-05",
    to: "2026-01-05",
  });

  assert.equal(employees[0].dominicalHours, 8);
  assert.equal(employees[0].recargoNocturnoHours, 0);
});
