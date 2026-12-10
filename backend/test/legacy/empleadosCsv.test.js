import test from "node:test";
import assert from "node:assert/strict";
import { parseEmployeeCsv } from "../../src/legacy/empleadosCsv.js";

test("lee CSV separado por coma y respeta comillas y tildes", () => {
  const rows = parseEmployeeCsv(
    'Nombre,Documento,Correo,Cargo\n"Ana Pérez, Jr.",123,ana@example.com,Soporte',
  );
  assert.deepEqual(rows[0], {
    rowNumber: 2,
    name: "Ana Pérez, Jr.",
    firstName: "",
    lastName: "",
    document: "123",
    email: "ana@example.com",
    phone: "",
    area: "",
    position: "Soporte",
    costCenterId: "",
  });
});

test("lee CSV separado por punto y coma y nombre dividido", () => {
  const rows = parseEmployeeCsv(
    "Nombres;Apellidos;Teléfono\nAna;Pérez;+1-202-555-0101",
  );
  assert.equal(rows[0].name, "Ana Pérez");
  assert.equal(rows[0].phone, "+1-202-555-0101");
});

test("rechaza archivos vacíos o sin una columna de nombre", () => {
  assert.throws(() => parseEmployeeCsv(""), /Selecciona un archivo/);
  assert.throws(() => parseEmployeeCsv("Documento,Correo\n123,a@b.com"), /columna nombre/);
});