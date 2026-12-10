import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import {
  adaptarImportacionPlanificacion,
  analizarLibroMatrizMensual,
} from "../../src/legacy/importacionPlanificacion.js";
import { SHIFT_TEMPLATES as PLANTILLAS_TURNOS } from "../../src/legacy/turnos.js";
import { buildIntervals as construirIntervalos } from "../../src/legacy/horario.js";
import { generatePlan as generarPlanificacion } from "../../src/legacy/planificador.js";

const colaboradores = [
  { id: "e1", name: "Ana Pérez", document: "EMP-001", active: true },
  { id: "e2", name: "Beto Ruiz", document: "EMP-002", active: true },
];

function crearFilaMatriz(documento, valoresPorDia = {}) {
  const fila = Array(32).fill("");
  fila[0] = documento;
  for (const [dia, valor] of Object.entries(valoresPorDia)) fila[Number(dia)] = valor;
  return fila;
}

async function crearArchivoMatriz(filas, { nombreHoja = "Matriz Enero 2027" } = {}) {
  const libro = new ExcelJS.Workbook();
  const hoja = libro.addWorksheet(nombreHoja);
  hoja.addRow([
    "MATRIZ DE TURNOS -- ENERO 2027",
    ...Array.from({ length: 31 }, () => ""),
  ]);
  hoja.addRow(["CC", ...Array.from({ length: 31 }, (_, indice) => indice + 1)]);
  for (const fila of filas) hoja.addRow(fila);
  return libro.xlsx.writeBuffer();
}

async function analizarFilas(filas) {
  return analizarLibroMatrizMensual(await crearArchivoMatriz(filas), {
    employees: colaboradores,
    templates: PLANTILLAS_TURNOS,
  });
}

test("parsea la matriz, detecta el mes y separa turnos de descansos", async () => {
  const matrizAnalizada = await analizarFilas([
    crearFilaMatriz("EMP-001", { 1: 1539, 2: -1, 4: 197 }),
    crearFilaMatriz("EMP-002", { 1: -1 }),
  ]);

  assert.equal(matrizAnalizada.format, "monthly-matrix");
  assert.deepEqual(matrizAnalizada.sourceRange, {
    from: "2027-01-01",
    to: "2027-01-04",
  });
  assert.deepEqual(matrizAnalizada.summary, {
    sheets: 1,
    assignments: 2,
    rests: 2,
    employees: 2,
    errors: 0,
    warnings: 0,
  });
  assert.deepEqual(
    matrizAnalizada.records.map((registro) => registro.type),
    ["assignment", "rest", "rest", "assignment"],
  );
  assert.deepEqual(
    matrizAnalizada.records
      .filter((registro) => registro.type === "assignment")
      .map((registro) => registro.templateId),
    ["noche", "manana-1"],
  );
});

test("el patrón se copia por número de día y recalcula el turno destino", async () => {
  const matrizAnalizada = await analizarFilas([crearFilaMatriz("EMP-001", { 4: 197, 2: -1 })]);
  const importacionAdaptada = adaptarImportacionPlanificacion(matrizAnalizada, {
    startDate: "2027-02-01",
    endDate: "2027-02-28",
    templates: PLANTILLAS_TURNOS,
  });

  const asignacion = importacionAdaptada.assignments.find(
    (elemento) => elemento.employeeId === "e1" && elemento.date === "2027-02-04",
  );
  assert.ok(asignacion);
  assert.equal(asignacion.templateId, "manana-1");
  assert.deepEqual(
    asignacion.intervals,
    construirIntervalos(
      PLANTILLAS_TURNOS.find((plantilla) => plantilla.id === "manana-1"),
      "2027-02-04",
    ),
  );
  assert.deepEqual(importacionAdaptada.blockedKeys, ["e1|2027-02-02"]);
  assert.equal(importacionAdaptada.summary.imported, 1);
  assert.equal(importacionAdaptada.summary.rests, 1);
  assert.equal(importacionAdaptada.issues.some((incidencia) => incidencia.severity === "error"), false);
});

test("omite turnos importados que colisionan con asignaciones existentes", async () => {
  const matrizAnalizada = await analizarFilas([crearFilaMatriz("EMP-001", { 1: 1539 })]);
  const importacionAdaptada = adaptarImportacionPlanificacion(matrizAnalizada, {
    startDate: "2027-02-01",
    endDate: "2027-02-28",
    templates: PLANTILLAS_TURNOS,
    existing: [
      {
        employeeId: "e1",
        date: "2027-02-01",
        status: "PUBLICADO",
      },
    ],
  });

  assert.equal(importacionAdaptada.assignments.length, 0);
  assert.equal(importacionAdaptada.summary.collisions, 1);
  assert.ok(
    importacionAdaptada.issues.some(
      (incidencia) => incidencia.code === "PATRON_OMITIDO" && incidencia.severity === "warning",
    ),
  );
});

test("avisa cuando el día 31 del patrón no existe en el mes destino", async () => {
  const matrizAnalizada = await analizarFilas([crearFilaMatriz("EMP-001", { 31: 1539 })]);
  const importacionAdaptada = adaptarImportacionPlanificacion(matrizAnalizada, {
    startDate: "2027-02-01",
    endDate: "2027-02-28",
    templates: PLANTILLAS_TURNOS,
  });

  assert.equal(importacionAdaptada.assignments.length, 0);
  assert.equal(importacionAdaptada.summary.omitted, 1);
  assert.ok(importacionAdaptada.issues.some((incidencia) => incidencia.code === "DIA_OMITIDO"));
});

test("reporta colaboradores y jornadas desconocidos como errores", async () => {
  const matrizAnalizada = await analizarFilas([
    crearFilaMatriz("EMP-999", { 1: 1539 }),
    crearFilaMatriz("EMP-001", { 1: 999999 }),
  ]);

  assert.ok(matrizAnalizada.issues.some((incidencia) => incidencia.code === "EMPLEADO_DESCONOCIDO"));
  assert.ok(matrizAnalizada.issues.some((incidencia) => incidencia.code === "TURNO_DESCONOCIDO"));
  assert.equal(matrizAnalizada.summary.errors, 2);
});

test("avisa cuando un ID corresponde a más de una jornada", async () => {
  const matrizAnalizada = await analizarFilas([crearFilaMatriz("EMP-001", { 2: 16 })]);

  assert.ok(matrizAnalizada.issues.some((incidencia) => incidencia.code === "TURNO_AMBIGUO"));
  assert.equal(matrizAnalizada.records[0].templateId, "manana-3");
});

test("los descansos importados bloquean al generador y los turnos semilla se conservan", async () => {
  const matrizAnalizada = await analizarFilas([crearFilaMatriz("EMP-001", { 1: 1539, 2: -1 })]);
  const importacionAdaptada = adaptarImportacionPlanificacion(matrizAnalizada, {
    startDate: "2027-02-01",
    endDate: "2027-02-07",
    templates: PLANTILLAS_TURNOS,
  });
  const resultado = generarPlanificacion({
    startDate: "2027-02-01",
    endDate: "2027-02-07",
    employees: colaboradores,
    templates: PLANTILLAS_TURNOS,
    existing: importacionAdaptada.assignments,
    blockedKeys: importacionAdaptada.blockedKeys,
  });

  const fechasPlanificadasEmpleado1 = resultado.assignments
    .filter((asignacion) => asignacion.employeeId === "e1")
    .map((asignacion) => asignacion.date);
  assert.equal(fechasPlanificadasEmpleado1.includes("2027-02-01"), false);
  assert.equal(fechasPlanificadasEmpleado1.includes("2027-02-02"), false);
  assert.equal(importacionAdaptada.assignments[0].source, "IMPORTADA");
});
