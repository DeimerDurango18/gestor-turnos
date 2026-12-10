import test from "node:test";
import assert from "node:assert/strict";
import { buildWorkbook } from "../../src/legacy/libroExcel.js";

test("genera un archivo ZIP con firma PK", () => {
  const buffer = buildWorkbook({
    sheets: [{ name: "Datos", headers: ["A"], rows: [["valor"]] }],
  });
  assert.ok(Buffer.isBuffer(buffer));
  assert.equal(buffer.subarray(0, 2).toString("utf8"), "PK");
  assert.ok(buffer.length > 500);
});

test("incluye hojas, encabezados y escapa XML", () => {
  const buffer = buildWorkbook({
    sheets: [
      {
        name: "Resumen",
        headers: ["Texto", "Número"],
        rows: [["<b>riesgo & cía</b>", 42]],
      },
      { name: "Detalle", headers: ["Fecha"], rows: [["2026-11-10"]] },
    ],
  });
  const contents = buffer.toString("utf8");
  assert.match(contents, /<sheet name="Resumen"/);
  assert.match(contents, /<sheet name="Detalle"/);
  assert.match(contents, /&lt;b&gt;riesgo &amp; cía&lt;\/b&gt;/);
  assert.match(contents, /<v>42<\/v>/);
  assert.match(contents, /2026-11-10/);
});

test("las hojas sin título dejan el encabezado en la fila 1", () => {
  const buffer = buildWorkbook({
    sheets: [
      {
        name: "Importación",
        headers: ["Rut", "ID Turno"],
        rows: [["12345678", 9]],
        autoFilter: false,
      },
    ],
  });
  const contents = buffer.toString("utf8");
  assert.match(contents, /<row r="1"[^>]*><c r="A1"[^>]*>.*Rut/);
  assert.doesNotMatch(contents, /<row r="1"[^>]*>.*Título/);
});

test("normaliza nombres de hoja inválidos y evita duplicados", () => {
  const buffer = buildWorkbook({
    sheets: [
      { name: "A/B:C", headers: ["x"], rows: [[1]] },
      { name: "A/B:C", headers: ["y"], rows: [[2]] },
    ],
  });
  const contents = buffer.toString("utf8");
  assert.match(contents, /<sheet name="A B C"/);
  assert.match(contents, /<sheet name="A B C 2"/);
});

test("rechaza libros sin hojas", () => {
  assert.throws(() => buildWorkbook({ sheets: [] }), /al menos una hoja/);
  assert.throws(() => buildWorkbook({}), /al menos una hoja/);
});
