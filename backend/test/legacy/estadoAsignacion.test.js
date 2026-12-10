import test from "node:test";
import assert from "node:assert/strict";
import {
  ASSIGNMENT_STATUSES,
  isPublishedLike,
  isVisibleToViewer,
  canTransitionAssignmentStatus,
  applyConfirmationMetadata,
} from "../../src/legacy/estadoAsignacion.js";
import { buildEmployeeCalendar } from "../../src/legacy/calendario.js";
import { summarizePlanningRun } from "../../src/legacy/exportacion.js";

test("CONFIRMADO se considera publicado pero BLOQUEADO depende de publishedAt", () => {
  assert.equal(isPublishedLike("CONFIRMADO"), true);
  assert.equal(isPublishedLike("PUBLICADO"), true);
  assert.equal(isPublishedLike("BLOQUEADO"), false);
  assert.equal(isVisibleToViewer({ status: "CONFIRMADO" }), true);
  assert.equal(isVisibleToViewer({ status: "BLOQUEADO" }), false);
  assert.equal(
    isVisibleToViewer({ status: "BLOQUEADO", publishedAt: "2026-11-19" }),
    true,
  );
});

test("las transiciones permiten confirmar desde publicado y revertir con PUBLICADO", () => {
  assert.ok(ASSIGNMENT_STATUSES.includes("CONFIRMADO"));
  assert.equal(canTransitionAssignmentStatus("PUBLICADO", "CONFIRMADO"), true);
  assert.equal(canTransitionAssignmentStatus("BORRADOR", "CONFIRMADO"), false);
  assert.equal(canTransitionAssignmentStatus("CONFIRMADO", "PUBLICADO"), true);
  assert.equal(canTransitionAssignmentStatus("CANCELADO", "CONFIRMADO"), false);
});

test("applyConfirmationMetadata guarda origin y limpia metadatos al revertir", () => {
  const confirmed = applyConfirmationMetadata(
    { id: "a1", status: "CONFIRMADO" },
    { id: "u1" },
    "2026-11-19T10:00:00.000Z",
  );
  assert.equal(confirmed.confirmedBy, "u1");
  assert.equal(confirmed.confirmationChannel, "WEB");
  const reverted = applyConfirmationMetadata({ ...confirmed, status: "PUBLICADO" });
  assert.equal(reverted.confirmedAt, undefined);
  assert.equal(reverted.confirmedBy, undefined);
});

test("los turnos confirmados aparecen en calendario y cuentan como publicados", () => {
  const calendar = buildEmployeeCalendar(
    [
      {
        id: "a1",
        date: "2026-11-19",
        status: "CONFIRMADO",
        templateName: "Mañana",
        intervals: [{ start: "08:00", end: "16:00" }],
      },
    ],
    { generatedAt: new Date("2026-11-19T00:00:00.000Z") },
  );
  assert.ok(calendar.includes("UID:a1-0@gestor-turnos"));
  const summary = summarizePlanningRun(
    { id: "run-1" },
    [
      { id: "a1", planningRunId: "run-1", status: "CONFIRMADO" },
      { id: "a2", planningRunId: "run-1", status: "BORRADOR" },
    ],
  );
  assert.equal(summary.counts.published, 1);
  assert.equal(summary.status, "MIXTO");
});
