import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeAuditData, buildAuditEvent } from "../../src/legacy/auditoria.js";

test("sanitizeAuditData redacta secretos y limita cadenas largas", () => {
  const result = sanitizeAuditData({
    name: "Ana",
    password: "secreto",
    SMTP_PASSWORD: "otro",
    nested: { token: "abc", safe: 1 },
    list: [{ sessionVersion: 3, value: "ok" }],
  });
  assert.equal(result.name, "Ana");
  assert.equal(result.password, "[REDACTADO]");
  assert.equal(result.SMTP_PASSWORD, "[REDACTADO]");
  assert.equal(result.nested.token, "[REDACTADO]");
  assert.equal(result.list[0].sessionVersion, "[REDACTADO]");
  assert.equal(sanitizeAuditData("x".repeat(3000)).length, 2000);
});

test("buildAuditEvent conserva entidad, actor y motivo", () => {
  const event = buildAuditEvent({
    action: "UPDATE_SETTINGS",
    entityType: "settings",
    entityId: "global",
    before: { maxWeeklyHours: 42 },
    after: { maxWeeklyHours: 45, password: "x" },
    reason: "Ajuste de política",
    user: { id: "u1", name: "Admin" },
    at: "2026-11-19T10:00:00.000Z",
    id: "event-1",
  });
  assert.equal(event.id, "event-1");
  assert.equal(event.entityType, "settings");
  assert.equal(event.entityId, "global");
  assert.equal(event.assignmentId, null);
  assert.equal(event.before.maxWeeklyHours, 42);
  assert.equal(event.after.password, "[REDACTADO]");
  assert.equal(event.userName, "Admin");
});
