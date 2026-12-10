export const ASSIGNMENT_STATUSES = [
  "BORRADOR",
  "PUBLICADO",
  "CONFIRMADO",
  "BLOQUEADO",
  "CANCELADO",
];

export function isPublishedLike(status) {
  return status === "PUBLICADO" || status === "CONFIRMADO";
}

export function isVisibleToViewer(assignment) {
  return (
    isPublishedLike(assignment?.status) ||
    (assignment?.status === "BLOQUEADO" && Boolean(assignment.publishedAt))
  );
}

export function canTransitionAssignmentStatus(currentStatus, targetStatus) {
  if (!ASSIGNMENT_STATUSES.includes(targetStatus)) return false;
  if (targetStatus === "CONFIRMADO")
    return currentStatus === "PUBLICADO" || currentStatus === "CONFIRMADO";
  if (targetStatus === "PUBLICADO") return currentStatus !== "CANCELADO";
  if (targetStatus === "BORRADOR") return currentStatus !== "CANCELADO";
  if (targetStatus === "BLOQUEADO") return currentStatus !== "CANCELADO";
  return targetStatus === "CANCELADO";
}

export function applyConfirmationMetadata(
  assignment,
  user,
  timestamp = new Date().toISOString(),
  channel = "WEB",
) {
  if (assignment.status !== "CONFIRMADO") {
    const { confirmedAt, confirmedBy, confirmationChannel, ...rest } = assignment;
    return rest;
  }
  return {
    ...assignment,
    confirmedAt: timestamp,
    confirmedBy: user?.id || null,
    confirmationChannel: channel,
  };
}
