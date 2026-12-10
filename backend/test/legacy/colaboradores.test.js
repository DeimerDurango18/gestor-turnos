import test from "node:test";
import assert from "node:assert/strict";
import { tieneVinculosColaborador } from "../../src/legacy/colaboradores.js";

test("permite eliminar solo cuando el colaborador no tiene historial ni vínculos", () => {
  assert.equal(tieneVinculosColaborador({}, "colaborador-1"), false);
  assert.equal(
    tieneVinculosColaborador(
      { assignments: [{ employeeId: "colaborador-1" }] },
      "colaborador-1",
    ),
    true,
  );
});

test("detecta referencias desde solicitudes, usuarios y versiones guardadas", () => {
  const basesDatosConVinculos = [
    { users: [{ employeeId: "colaborador-1" }] },
    { availabilityEvents: [{ employeeId: "colaborador-1" }] },
    {
      swapRequests: [{ requesterEmployeeId: "colaborador-1" }],
    },
    {
      absenceReplacementSuggestions: [{ replacementForId: "colaborador-1" }],
    },
    {
      planningSnapshots: [
        { assignments: [{ employeeId: "colaborador-1" }] },
      ],
    },
  ];

  for (const baseDatos of basesDatosConVinculos)
    assert.equal(tieneVinculosColaborador(baseDatos, "colaborador-1"), true);
});
