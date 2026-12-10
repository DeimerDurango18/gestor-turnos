import { randomUUID } from "node:crypto";

const SENSITIVE_KEY_FRAGMENTS = [
  "password",
  "clave",
  "secret",
  "token",
  "authorization",
  "sessionversion",
  "resetcode",
];
const MAX_TEXT_LENGTH = 2000;

function isSensitiveKey(key) {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
  return SENSITIVE_KEY_FRAGMENTS.some((fragment) => normalized.includes(fragment));
}

export function sanitizeAuditData(value, depth = 0) {
  if (depth > 8) return "[profundidad máxima]";
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value.slice(0, MAX_TEXT_LENGTH);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value))
    return value.slice(0, 100).map((item) => sanitizeAuditData(item, depth + 1));
  if (typeof value !== "object") return String(value).slice(0, MAX_TEXT_LENGTH);
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      isSensitiveKey(key) ? "[REDACTADO]" : sanitizeAuditData(item, depth + 1),
    ]),
  );
}

export function buildAuditEvent({
  action,
  entityType,
  entityId,
  before,
  after,
  reason,
  user,
  at = new Date().toISOString(),
  id = randomUUID(),
}) {
  return {
    id,
    action,
    entityType,
    entityId: entityId || null,
    assignmentId: entityType === "assignment" ? entityId || null : null,
    userId: user?.id || null,
    userName: user?.name || "",
    at,
    before: sanitizeAuditData(before ?? null),
    after: sanitizeAuditData(after ?? null),
    reason: String(reason || "").slice(0, 500),
  };
}
