import test from "node:test";
import assert from "node:assert/strict";
import {
  toSqlPlanningStatus,
  toAppPlanningStatus,
} from "../../src/legacy/baseDatos.js";

test("MIXTO sobrevive al viaje app -> SQL -> app", () => {
  assert.equal(toSqlPlanningStatus("MIXTO"), "MIXTO");
  assert.equal(toAppPlanningStatus("MIXTO"), "MIXTO");
  assert.equal(toAppPlanningStatus(toSqlPlanningStatus("MIXTO")), "MIXTO");
});

test("los estados legados conservan su traducción", () => {
  assert.equal(toSqlPlanningStatus("PUBLICADO"), "PUBLICADA");
  assert.equal(toSqlPlanningStatus("CERRADA"), "CERRADA");
  assert.equal(toSqlPlanningStatus("BORRADOR"), "BORRADOR");
  assert.equal(toAppPlanningStatus("PUBLICADA"), "PUBLICADO");
  assert.equal(toAppPlanningStatus("CERRADA"), "CERRADA");
  assert.equal(toAppPlanningStatus("DESCONOCIDO"), "BORRADOR");
});
