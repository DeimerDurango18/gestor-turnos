const getElement = (selector) => document.querySelector(selector);
const getElements = (selector) => [...document.querySelectorAll(selector)];
let token = localStorage.getItem("gt_token") || "";
let currentUser = null;
let employees = [];
let templates = [];
let assignments = [];
let scheduleAssignments = [];
let availabilityEvents = [];
let replacementSuggestions = [];
let settings = {};
let users = [];
let notifications = [];
let reviewItems = [];
let myScheduleAssignments = [];
let auditEvents = [];
let swapRequests = [];
let leaveBalances = [];
let planningRuns = [];
let matrixPublishedRange = null;
let planningImportBase64 = null;
let planningImportFileName = "";
let activePage = "dashboard";
let weeklyDirectorySelectedEmployeeIds = null;
const themeKey = "gt_theme";
const weeklyDirectoryEmailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme)
    metaTheme.content = theme === "dark" ? "#09090b" : "#fafafa";
  getElements(".theme-toggle").forEach((button) => {
    const next = theme === "dark" ? "light" : "dark";
    button.setAttribute(
      "aria-label",
      `Cambiar a modo ${next === "dark" ? "oscuro" : "claro"}`,
    );
    button.setAttribute("aria-pressed", String(theme === "dark"));
    button.querySelector(".theme-label").textContent =
      theme === "dark" ? "Claro" : "Oscuro";
    button.querySelector(".theme-icon").textContent =
      theme === "dark" ? "☀" : "◐";
  });
}
applyTheme(localStorage.getItem(themeKey) === "dark" ? "dark" : "light");
const escapeHtml = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ],
  );
async function fileToBase64(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize)
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  return btoa(binary);
}
const formatDate = (dateString) =>
  new Date(`${dateString}T12:00:00`).toLocaleDateString("es-CO", {
    weekday: "short",
    day: "2-digit",
    month: "short",
  });
const formatPlanningRunDate = (dateString) => {
  const date = new Date(`${dateString}T12:00:00`);
  return Number.isNaN(date.getTime())
    ? String(dateString || "—")
    : date.toLocaleDateString("es-CO", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      });
};
const toISODate = (date) => {
  const adjustedDate = new Date(
    date.getTime() - date.getTimezoneOffset() * 60000,
  );
  return adjustedDate.toISOString().slice(0, 10);
};
const parseISO = (value) => new Date(`${value}T12:00:00`);
const addDays = (date, numberOfDays) =>
  new Date(date.getTime() + numberOfDays * 86400000);
const startOfWeekMonday = (date) => {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
  const day = d.getDay();
  return addDays(d, day === 0 ? -6 : 1 - day);
};
const startOfMonth = (date) =>
  new Date(date.getFullYear(), date.getMonth(), 1, 12);
const endOfMonth = (date) =>
  new Date(date.getFullYear(), date.getMonth() + 1, 0, 12);
function listDates(from, to) {
  const dates = [];
  let current = parseISO(from);
  const end = parseISO(to);
  while (current <= end) {
    dates.push(toISODate(current));
    current = addDays(current, 1);
  }
  return dates;
}
function getRangePreset(preset, base = new Date()) {
  const today = new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate(),
    12,
  );
  switch (preset) {
    case "today":
      return { from: toISODate(today), to: toISODate(today) };
    case "yesterday": {
      const d = addDays(today, -1);
      return { from: toISODate(d), to: toISODate(d) };
    }
    case "week": {
      const start = startOfWeekMonday(today);
      return { from: toISODate(start), to: toISODate(addDays(start, 6)) };
    }
    case "nextWeek": {
      const start = addDays(startOfWeekMonday(today), 7);
      return { from: toISODate(start), to: toISODate(addDays(start, 6)) };
    }
    case "lastWeek": {
      const start = addDays(startOfWeekMonday(today), -7);
      return { from: toISODate(start), to: toISODate(addDays(start, 6)) };
    }
    case "month":
      return {
        from: toISODate(startOfMonth(today)),
        to: toISODate(endOfMonth(today)),
      };
    case "nextMonth": {
      const d = new Date(today.getFullYear(), today.getMonth() + 1, 1, 12);
      return { from: toISODate(startOfMonth(d)), to: toISODate(endOfMonth(d)) };
    }
    case "lastMonth": {
      const d = new Date(today.getFullYear(), today.getMonth() - 1, 1, 12);
      return { from: toISODate(startOfMonth(d)), to: toISODate(endOfMonth(d)) };
    }
    case "last30":
      return { from: toISODate(addDays(today, -29)), to: toISODate(today) };
    case "last90":
      return { from: toISODate(addDays(today, -89)), to: toISODate(today) };
    default:
      return null;
  }
}
function applyPreset(presetId, fromId, toId) {
  const range = getRangePreset(getElement(presetId)?.value);
  if (!range) return;
  const fromEl = getElement(fromId);
  const toEl = getElement(toId);
  if (fromEl) fromEl.value = range.from;
  if (toEl) toEl.value = range.to;
}
const formatAssignmentTime = (assignment) =>
  (assignment.intervals || [])
    .map(
      (interval) =>
        `${interval.start}–${interval.end}${interval.overnight ? " (+1 día)" : ""}`,
    )
    .join(" / ");
const formatWorkHours = (assignment) =>
  `${Math.floor((assignment.workMinutes || 0) / 60)} h ${(assignment.workMinutes || 0) % 60 ? `${(assignment.workMinutes || 0) % 60} min` : ""}`;
const WEEKDAY_SHORT = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const WEEKDAY_NAMES = [
  "Domingo",
  "Lunes",
  "Martes",
  "Miércoles",
  "Jueves",
  "Viernes",
  "Sábado",
];
function formatIntervals(intervals = []) {
  return intervals
    .map(
      (interval) =>
        `${interval[0] || interval.start}–${String(interval[1] || interval.end).replace("+1", "")}${String(interval[1] || interval.end).includes("+1") || interval.overnight ? " (+1)" : ""}`,
    )
    .join(" / ");
}
function templateSourceIdLabel(template) {
  const ids = [...new Set(Object.values(template.sourceIds || {}).map(String))];
  return ids.length ? ids.join(", ") : template.id;
}
function templateScheduleSummary(template) {
  const dayEntries = Object.entries(template.days || {})
    .map(([day, intervals]) => ({
      day: Number(day),
      label: `${WEEKDAY_SHORT[Number(day)]}: ${formatIntervals(intervals)}`,
    }))
    .sort((a, b) => ((a.day + 6) % 7) - ((b.day + 6) % 7));
  if (!dayEntries.length)
    return template.description || "Sin horario configurado";
  const summary = dayEntries.map((entry) => entry.label).join(" · ");
  return summary.length > 170 ? `${summary.slice(0, 167)}...` : summary;
}
function templateOptionLabel(template) {
  return `ID ${templateSourceIdLabel(template)} · ${template.name}`;
}
function templateScheduleLines(template) {
  return Object.entries(template.days || {})
    .map(([day, intervals]) => ({ day: Number(day), intervals }))
    .sort((a, b) => ((a.day + 6) % 7) - ((b.day + 6) % 7))
    .map(
      ({ day, intervals }) =>
        `<li><b>${escapeHtml(WEEKDAY_NAMES[day])}:</b> ${escapeHtml(formatIntervals(intervals))}</li>`,
    );
}
function templateWorksOnDate(template, dateString) {
  if (!template || !dateString) return true;
  const day = parseISO(dateString).getDay();
  return Boolean((template.days || {})[day]?.length);
}
function renderTemplateDetail(containerId, templateId, dateString = null) {
  const container = document.querySelector(`#${containerId}`);
  if (!container) return;
  const template =
    templates.find((item) => item.id === templateId) || templates[0];
  if (!template) {
    container.innerHTML = `<b>Detalle del turno</b><p class="muted" style="margin:4px 0 0">No hay turnos configurados.</p>`;
    return;
  }
  const works = templateWorksOnDate(template, dateString);
  const dateNote = dateString
    ? works
      ? `<div class="info-box" style="margin-top:10px"><b>Fecha compatible:</b> este turno tiene horario configurado para ${escapeHtml(dateString)}.</div>`
      : `<div class="warning-box" style="margin-top:10px"><b>Fecha sin horario:</b> el turno seleccionado no tiene jornada configurada para ${escapeHtml(dateString)}. Elige otra fecha o edita el horario del turno en Configuración.</div>`
    : "";
  const lines = templateScheduleLines(template);
  container.innerHTML = `
    <div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start;flex-wrap:wrap">
      <div>
        <b>ID ${escapeHtml(templateSourceIdLabel(template))} · ${escapeHtml(template.name)}</b>
        <p class="muted" style="margin:4px 0 0">${escapeHtml(template.description || "Sin descripción adicional.")}</p>
      </div>
      <span class="badge ${works || !dateString ? "BORRADOR" : "CANCELADO"}" style="white-space:nowrap">${dateString ? (works ? "Compatible con la fecha" : "Sin horario en la fecha") : `ID interno: ${escapeHtml(template.id)}`}</span>
    </div>
    ${dateNote}
    <div style="margin-top:10px">
      <b style="font-size:12px">Horario por día</b>
      <ul class="rules-list" style="margin:6px 0 0;columns:2;column-gap:18px">${lines.join("") || "<li>Sin horario configurado.</li>"}</ul>
    </div>`;
}
function templateDisplayMeta(template) {
  const sourceIds = Object.entries(template.sourceIds || {})
    .map(
      ([dayOfWeek, sourceId]) =>
        `${WEEKDAY_NAMES[Number(dayOfWeek)]} ${sourceId}`,
    )
    .join(" · ");
  return sourceIds || "Sin IDs configurados";
}
function showToast(message, isError = false) {
  const toastElement = getElement("#toast");
  toastElement.textContent = message;
  toastElement.className = `toast show${isError ? " bad" : ""}`;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(
    () => (toastElement.className = "toast"),
    isError ? 5200 : 3200,
  );
}
function setLoading(button, isLoading, loadingLabel = "Procesando…") {
  if (!button) return;
  if (isLoading) {
    button.dataset.originalText = button.textContent;
    button.disabled = true;
    button.classList.add("is-loading");
    button.textContent = loadingLabel;
  } else {
    button.disabled = false;
    button.classList.remove("is-loading");
    if (button.dataset.originalText)
      button.textContent = button.dataset.originalText;
  }
}
async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  });
  let responseData = {};
  try {
    responseData = await response.json();
  } catch {}
  if (!response.ok) {
    if (response.status === 401 && url !== "/api/auth/login") {
      logout();
    }
    const error = new Error(responseData.error || `Error ${response.status}`);
    error.status = response.status;
    error.data = responseData;
    throw error;
  }
  return responseData;
}
function coverageIssueText(error) {
  const issues = error?.data?.issues || [];
  return issues
    .slice(0, 10)
    .map((issue) => `• ${issue.date || ""} ${issue.message || issue.code || ""}`.trim())
    .join("\n");
}
async function resolveForcedPublication(error, actionLabel) {
  if (error?.status !== 409 || !error?.data?.blocking) return null;
  const detail = coverageIssueText(error);
  const proceed = confirm(
    `${error.message}${detail ? `\n\n${detail}` : ""}\n\n¿Deseas publicar de todos modos (${actionLabel})?`,
  );
  if (!proceed) return null;
  const reason = prompt(
    "Motivo de la publicación forzada (mínimo 5 caracteres):",
  );
  if (!reason || reason.trim().length < 5) {
    showToast(
      "La publicación forzada requiere un motivo de al menos 5 caracteres.",
      true,
    );
    return null;
  }
  return reason.trim();
}
async function downloadExport(path, fallbackFilename) {
  try {
    const response = await fetch(path, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) {
      let message = `Error ${response.status}`;
      try {
        message = (await response.json()).error || message;
      } catch {}
      throw new Error(message);
    }
    const blob = await response.blob();
    const disposition = response.headers.get("Content-Disposition") || "";
    const utf8FilenameMatch = disposition.match(/filename\*=UTF-8''([^;]+)/i);
    const filenameMatch = disposition.match(/filename="([^"]+)"/);
    let filename = filenameMatch?.[1] || fallbackFilename || "export.xlsx";
    if (utf8FilenameMatch) {
      try {
        filename = decodeURIComponent(utf8FilenameMatch[1]);
      } catch {}
    }
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
    showToast(`Descarga generada: ${filename}`);
  } catch (error) {
    showToast(error.message, true);
  }
}
function setPage(page) {
  const navItem = document.querySelector(`.nav-item[data-page="${page}"]`);
  if (
    navItem?.classList.contains("hidden") ||
    !document.getElementById(`page-${page}`)
  )
    page = "dashboard";
  activePage = page;
  getElements(".page").forEach((pageElement) =>
    pageElement.classList.add("hidden"),
  );
  document.getElementById(`page-${page}`)?.classList.remove("hidden");
  getElements(".nav-item").forEach((navigationItem) =>
    navigationItem.classList.toggle(
      "active",
      navigationItem.dataset.page === page,
    ),
  );
  getElement("#pageTitle").textContent = PAGE_TITLES[page] || "Gestor de turnos";
  const subtitleElement = getElement("#pageSubtitle");
  if (subtitleElement)
    subtitleElement.textContent = PAGE_SUBTITLES[page] || "";
  document
    .querySelector(".main-area")
    ?.scrollTo?.({ top: 0, behavior: "smooth" });
  window.scrollTo?.({ top: 0, behavior: "smooth" });
  if (page === "dashboard") renderDashboard();
  if (page === "schedule") {
    const from = getElement("#filterFrom")?.value;
    const to = getElement("#filterTo")?.value;
    if (from && to && (!scheduleAssignments || !scheduleAssignments.length)) {
      getElement("#filterBtn")?.click();
    } else {
      renderSchedule();
    }
  }
  if (page === "review" && currentUser?.role === "ADMIN") loadReviewInbox();
  if (page === "my-schedule") loadMySchedule();
  if (page === "notifications") loadNotificationsPage();
  if (page === "employees") renderEmployees();
  if (page === "assignments") fillAssignmentForm();
  if (page === "settings") renderSettings();
  if (page === "generator") renderGenerationHistory();
  if (page === "availability") {
    renderAvailability();
    renderLeaveBalances();
    if (currentUser?.role === "ADMIN") loadReplacementSuggestions();
  }
  if (page === "users") renderUsers();
  if (page === "audit" && currentUser?.role === "ADMIN") loadAudit();
  if (page === "swaps") renderSwapRequests();
  if (page === "reports") {
    const from = getElement("#reportFrom")?.value;
    const to = getElement("#reportTo")?.value;
    if (from && to) {
      renderReports();
      renderPlanningHistory();
      loadMatrixMonthOptions();
    }
  }
}
function showApp() {
  getElement("#loginView").classList.add("hidden");
  getElement("#appView").classList.remove("hidden");
  getElement(".login-theme-toggle").classList.add("hidden");
  getElement("#userName").textContent = currentUser.name;
  getElement("#userRole").textContent =
    currentUser.role === "ADMIN" ? "Administrador" : "Solo consulta";
  getElement("#userAvatar").textContent = (currentUser.name || "U")
    .slice(0, 1)
    .toUpperCase();
  getElement("#welcomeName").textContent = currentUser.name.split(" ")[0];
  getElement("#todayLabel").textContent = new Date()
    .toLocaleDateString("es-CO", {
      weekday: "long",
      day: "numeric",
      month: "long",
    })
    .toUpperCase();
  getElements(".admin-only").forEach((adminElement) =>
    adminElement.classList.toggle("hidden", currentUser.role !== "ADMIN"),
  );
  getElements(".viewer-only").forEach((viewerElement) =>
    viewerElement.classList.toggle("hidden", currentUser.role === "ADMIN"),
  );
  syncNavGroupLabels();
  getElement("#absenceEmployee").disabled = currentUser.role !== "ADMIN";
  const exportCalendarButton = getElement("#exportCalendarBtn");
  if (
    exportCalendarButton &&
    currentUser.role !== "ADMIN" &&
    !currentUser.employeeId
  ) {
    exportCalendarButton.disabled = true;
    exportCalendarButton.title =
      "Tu usuario no tiene un colaborador asociado.";
  }
  setPage("dashboard");
}
function syncNavGroupLabels() {
  const nav = getElement("#navigation");
  if (!nav) return;
  getElements("#navigation .nav-label").forEach((label) => {
    let sibling = label.nextElementSibling;
    let hasVisibleItem = false;
    while (sibling && !sibling.classList.contains("nav-label")) {
      if (
        sibling.classList.contains("nav-item") &&
        !sibling.classList.contains("hidden")
      ) {
        hasVisibleItem = true;
        break;
      }
      sibling = sibling.nextElementSibling;
    }
    label.classList.toggle("hidden", !hasVisibleItem);
  });
}
function logout() {
  token = "";
  currentUser = null;
  localStorage.removeItem("gt_token");
  getElement("#appView").classList.add("hidden");
  getElement("#loginView").classList.remove("hidden");
  getElement(".login-theme-toggle").classList.remove("hidden");
}
async function bootstrap() {
  try {
    const data = await api("/api/bootstrap");
    currentUser = data.user;
    await loadCore(data);
    showApp();
    refreshReviewBadge();
  } catch {
    logout();
  }
}
function populateScheduleEmployeeFilter() {
  const sel = getElement("#scheduleEmployee");
  if (!sel) return;
  const activeEmployees = employees.filter((e) => e.active);
  const current = sel.value;
  sel.innerHTML =
    '<option value="">Todos</option>' +
    activeEmployees
      .map(
        (e) =>
          `<option value="${e.id}"${e.id === current ? " selected" : ""}>${escapeHtml(e.name)}</option>`,
      )
      .join("");
  if (
    !current &&
    currentUser?.role !== "ADMIN" &&
    currentUser?.employeeId &&
    activeEmployees.some((e) => e.id === currentUser.employeeId)
  ) {
    sel.value = currentUser.employeeId;
  }
}
async function loadCore(data) {
  if (!data) data = await api("/api/bootstrap");
  employees = data.employees;
  templates = data.templates;
  assignments = data.assignments;
  scheduleAssignments = data.assignments;
  settings = data.settings;
  availabilityEvents = data.availabilityEvents;
  populateScheduleEmployeeFilter();
  renderWeeklyDirectoryRecipients();
  renderNotifications(data.notifications);
}
function assignmentGroupKey(assignment) {
  const template = templates.find(
    (item) => item.id === assignment.templateId,
  );
  const groupText = String(
    template?.group || assignment.group || "",
  ).toLowerCase();
  const templateId = String(assignment.templateId || "").toLowerCase();
  if (groupText.includes("noche") || templateId.startsWith("noche"))
    return "noche";
  if (groupText.includes("tarde") || templateId.startsWith("tarde"))
    return "tarde";
  if (
    groupText.includes("domingo") ||
    templateId.includes("domingo") ||
    templateId.includes("festivo")
  )
    return "domingo";
  return "manana";
}
const PAGE_TITLES = {
  dashboard: "Resumen",
  schedule: "Planeación",
  "my-schedule": "Mi horario",
  review: "Pendientes",
  notifications: "Notificaciones",
  employees: "Colaboradores",
  assignments: "Asignar turno",
  generator: "Generar turnos",
  settings: "Configuración",
  availability: "Ausencias y permisos",
  users: "Usuarios",
  reports: "Reportes",
  audit: "Auditoría",
  swaps: "Intercambios",
};
const PAGE_SUBTITLES = {
  dashboard: "Vista general del día: turnos, cobertura y accesos rápidos.",
  schedule: "Revisa la matriz semanal y el detalle de turnos.",
  "my-schedule": "Consulta tus turnos publicados y descarga tu horario en Excel.",
  review: "Bandeja de ausencias, reemplazos, intercambios y borradores.",
  notifications: "Avisos de la operación y su estado de entrega.",
  employees: "Administra el personal disponible para la planificación.",
  assignments: "Asigna un turno puntual a un colaborador.",
  generator: "Crea borradores para un período sin sobrescribir lo existente.",
  settings: "Define cobertura, descansos, horas extras y exportaciones.",
  availability: "Registra ausencias y revisa su estado de aprobación.",
  users: "Administra cuentas y permisos de acceso.",
  reports: "Analiza la operación y exporta la información.",
  audit: "Consulta quién cambió qué y cuándo en la operación y la configuración.",
  swaps: "Gestiona solicitudes de cambio de turno entre colaboradores.",
};
const STATUS_LABELS = {
  BORRADOR: "Borrador",
  PUBLICADO: "Publicado",
  CONFIRMADO: "Confirmado",
  BLOQUEADO: "Bloqueado",
  CANCELADO: "Cancelado",
  CANCELADA: "Cancelada",
  PENDIENTE: "Pendiente",
  APROBADA: "Aprobada",
  RECHAZADA: "Rechazada",
  APLICADA: "Aplicada",
  DESCARTADA: "Descartada",
  MIXTO: "Parcial",
  VACIO: "Sin turnos",
};
const statusLabel = (status) => STATUS_LABELS[status] || status || "—";
const countLabel = (count, singular, plural) =>
  `${count} ${count === 1 ? singular : plural}`;
function computeReviewCounts() {
  const absences = availabilityEvents.filter(
    (event) => event.status === "PENDIENTE",
  ).length;
  const swaps = swapRequests.filter(
    (request) => request.status === "PENDIENTE",
  ).length;
  const replacements = replacementSuggestions.filter(
    (suggestion) => suggestion.status === "PENDIENTE",
  ).length;
  const drafts = assignments.filter(
    (assignment) => assignment.status === "BORRADOR",
  ).length;
  return {
    absences,
    swaps,
    replacements,
    drafts,
    total: absences + swaps + replacements + drafts,
  };
}
function updateNavBadges() {
  const counts = computeReviewCounts();
  const reviewBadge = getElement("#navReviewBadge");
  if (reviewBadge) {
    reviewBadge.textContent = counts.total > 99 ? "99+" : String(counts.total);
    reviewBadge.classList.toggle("hidden", counts.total === 0);
  }
  const unreadCount = notifications.filter(
    (notification) => !notification.readAt,
  ).length;
  const notificationBadge = getElement("#navNotificationBadge");
  if (notificationBadge) {
    notificationBadge.textContent =
      unreadCount > 99 ? "99+" : String(unreadCount);
    notificationBadge.classList.toggle("hidden", unreadCount === 0);
  }
}
function renderQuickActions() {
  updateNavBadges();
  const container = getElement("#quickActions");
  if (!container) return;
  const isAdmin = currentUser?.role === "ADMIN";
  const counts = computeReviewCounts();
  const unreadCount = notifications.filter(
    (notification) => !notification.readAt,
  ).length;
  const actions = isAdmin
    ? [
        { page: "schedule", icon: "▤", label: "Ver planeación" },
        { page: "generator", icon: "✦", label: "Generar turnos" },
        { page: "assignments", icon: "＋", label: "Asignar turno" },
        {
          page: "review",
          icon: "✓",
          label: "Revisar pendientes",
          badge: counts.total,
          highlight: counts.total > 0,
        },
        {
          page: "availability",
          icon: "▣",
          label: "Ausencias",
          badge: counts.absences,
        },
        { page: "my-schedule", icon: "◉", label: "Mi horario" },
        {
          page: "notifications",
          icon: "◎",
          label: "Notificaciones",
          badge: unreadCount,
        },
      ]
    : [
        { page: "my-schedule", icon: "◉", label: "Mi horario" },
        { page: "availability", icon: "▣", label: "Solicitar ausencia" },
        { page: "swaps", icon: "⇄", label: "Intercambios", badge: counts.swaps },
        {
          page: "notifications",
          icon: "◎",
          label: "Notificaciones",
          badge: unreadCount,
        },
      ];
  container.innerHTML = actions
    .map(
      (action) =>
        `<button class="quick-action${action.highlight ? " highlight" : ""}" type="button" data-goto='${action.page}'><span class="qa-icon">${action.icon}</span><span class="qa-label">${escapeHtml(action.label)}</span>${action.badge ? `<span class="qa-badge">${action.badge}</span>` : ""}</button>`,
    )
    .join("");
}
function renderDashboard() {
  const today = toISODate(new Date());
  renderQuickActions();
  const future = assignments
    .filter(
      (assignment) =>
        assignment.date >= today && assignment.status !== "CANCELADO",
    )
    .sort((firstAssignment, secondAssignment) =>
      firstAssignment.date.localeCompare(secondAssignment.date),
    );
  const planningAlert = getElement("#planningAlert");
  const lastCoveredDate = future[future.length - 1]?.date;
  const sevenDaysFromToday = toISODate(addDays(new Date(), 6));
  const needsPlanningAlert =
    currentUser?.role === "ADMIN" &&
    (!lastCoveredDate || lastCoveredDate < sevenDaysFromToday);
  if (planningAlert) {
    planningAlert.classList.toggle("hidden", !needsPlanningAlert);
    if (needsPlanningAlert) {
      let message =
        "No hay turnos programados desde hoy. Genera una planeación para mantener el calendario al día.";
      if (lastCoveredDate) {
        const daysUntilLastShift =
          Math.floor(
            (new Date(`${lastCoveredDate}T12:00:00`) -
              new Date(`${today}T12:00:00`)) /
              86400000,
          );
        const lastShiftTiming =
          daysUntilLastShift === 0
            ? "hoy"
            : `dentro de ${daysUntilLastShift} día${daysUntilLastShift === 1 ? "" : "s"}`;
        const formattedDate = new Date(
          `${lastCoveredDate}T12:00:00`,
        ).toLocaleDateString("es-CO", {
          day: "numeric",
          month: "long",
          year: "numeric",
        });
        message = `La programación actual tiene turnos hasta el ${escapeHtml(formattedDate)} (${lastShiftTiming}). Genera la siguiente planeación con anticipación.`;
      }
      planningAlert.innerHTML = `<b>Es momento de planear los próximos turnos</b><p>${message}</p><button class="secondary" type="button" data-goto="generator">Generar planeación →</button>`;
    }
  }
  const assignmentCount = assignments.length;
  const activeAssignments = assignments.filter(
    (assignment) => assignment.status !== "CANCELADO",
  );
  const nightShiftCount = activeAssignments.filter(
    (assignment) => assignmentGroupKey(assignment) === "noche",
  ).length;
  const sundayShiftCount = assignments.filter(
    (assignment) => new Date(`${assignment.date}T12:00:00`).getDay() === 0,
  ).length;
  const todayAssignments = assignments.filter(
    (a) => a.date === today && a.status !== "CANCELADO",
  );
  const draftCount = assignments.filter((a) => a.status === "BORRADOR").length;
  const stats = [
    [
      "Colaboradores activos",
      employees.filter((employee) => employee.active).length,
      "♙",
      "Personal disponible",
    ],
    [
      "Turnos hoy",
      todayAssignments.length,
      "◷",
      `${draftCount} borrador${draftCount !== 1 ? "es" : ""} pendientes`,
    ],
    ["Turnos nocturnos", nightShiftCount, "☾", "Jornadas de noche registradas"],
    ["Domingos programados", sundayShiftCount, "▤", "Jornadas dominicales"],
  ];
  getElement("#statsGrid").innerHTML = stats
    .map(
      (stat) =>
        `<div class="stat-card"><div class="stat-top">${stat[0]}<span class="stat-icon">${stat[2]}</span></div><div class="stat-value">${stat[1]}</div><div class="stat-foot">${stat[3]}</div></div>`,
    )
    .join("");
  getElement("#upcomingList").innerHTML =
    future
      .slice(0, 6)
      .map((assignment) => {
        const assignmentDate = new Date(`${assignment.date}T12:00:00`);
        const template = templates.find(
          (item) => item.id === assignment.templateId,
        );
        const shiftLabel = template
          ? `ID ${templateSourceIdLabel(template)} · ${assignment.templateName}`
          : assignment.templateName;
        return `<div class="upcoming-item"><div class="date-box"><b>${assignmentDate.getDate()}</b><small>${assignmentDate.toLocaleDateString("es-CO", { month: "short" })}</small></div><div><b>${escapeHtml(assignment.employeeName)}</b><small>${escapeHtml(shiftLabel)}</small></div><div class="upcoming-time">${escapeHtml(formatAssignmentTime(assignment))}</div></div>`;
      })
      .join("") ||
      `<div class="empty">No hay turnos próximos.${currentUser?.role === "ADMIN" ? '<br><button class="mini-btn" data-goto="generator">Generar planeación</button>' : '<br><button class="mini-btn" data-goto="availability">Solicitar ausencia</button>'}</div>`;
  const groups = [
    { label: "Mañana", key: "manana" },
    { label: "Tarde", key: "tarde" },
    { label: "Noche", key: "noche" },
    { label: "Mañana / Domingo", key: "domingo" },
  ];
  const total = activeAssignments.length || 1;
  getElement("#distribution").innerHTML = groups
    .map((shiftGroup) => {
      const groupAssignmentCount = activeAssignments.filter(
        (assignment) => assignmentGroupKey(assignment) === shiftGroup.key,
      ).length;
      return `<div class="dist-row"><div class="dist-label"><span>${escapeHtml(shiftGroup.label)}</span><span>${groupAssignmentCount} turnos</span></div><div class="bar"><i style="width:${Math.round((groupAssignmentCount / total) * 100)}%"></i></div></div>`;
    })
    .join("");
}
function openAssignmentForDate(date) {
  setPage("assignments");
  const dateInput = getElement("#assignmentDate");
  if (dateInput) dateInput.value = date;
}
function renderScheduleMatrix(rows, from, to) {
  const container = getElement("#scheduleMatrix");
  if (!container) return;
  const view = getElement("#scheduleView")?.value || "matrix";
  const listPanel = getElement("#scheduleListPanel");
  if (view === "list") {
    container.classList.add("hidden");
    listPanel?.classList.remove("hidden");
    return;
  }
  listPanel?.classList.add("hidden");
  container.classList.remove("hidden");
  const dates = listDates(from, to);
  if (dates.length > 31) {
    container.innerHTML = `<div class="matrix-note"><b>Rango amplio (${dates.length} días).</b> Usa la vista <b>Lista</b> para revisar el detalle o acota el período a 31 días para el tablero. Para análisis por semanas/meses usa <b>Reportes</b>.</div>`;
    return;
  }
  const activeEmployees = employees.filter((e) => e.active);
  const visibleEmployees =
    currentUser.role === "ADMIN"
      ? activeEmployees
      : activeEmployees.filter(
          (e) => !currentUser.employeeId || e.id === currentUser.employeeId,
        );
  const today = toISODate(new Date());
  const byKey = new Map();
  for (const assignment of rows) {
    const key = `${assignment.employeeId}|${assignment.date}`;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(assignment);
  }
  const head = `<thead><tr><th class="employee-col">Colaborador</th>${dates
    .map((date) => {
      const d = parseISO(date);
      return `<th><div class="matrix-dayhead ${date === today ? "today" : ""}"><b>${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}</b><span>${WEEKDAY_SHORT[d.getDay()]}</span></div></th>`;
    })
    .join("")}</tr></thead>`;
  const body = visibleEmployees
    .map(
      (employee) =>
        `<tr><td class="employee-col employee-cell"><b>${escapeHtml(employee.name)}</b><small>${escapeHtml(employee.position || "Colaborador")}</small></td>${dates
          .map((date) => {
            const cellAssignments = byKey.get(`${employee.id}|${date}`) || [];
            if (!cellAssignments.length) {
              return `<td><div class="empty-cell"><span>·</span></div>${currentUser.role === "ADMIN" ? `<button class="quick-add" data-assign-date="${date}">+ Asignar</button>` : ""}</td>`;
            }
            return `<td><div class="shift-cell">${cellAssignments
              .map((assignment) => {
                const template = templates.find(
                  (item) => item.id === assignment.templateId,
                );
                const shiftLabel = template
                  ? `ID ${templateSourceIdLabel(template)} · ${assignment.templateName}`
                  : assignment.templateName;
                const groupClass =
                  (assignment.group || "").replace(/[^a-zA-Z]/g, "") ||
                  "Mañana";
                const canEdit = currentUser.role === "ADMIN";
                return `${canEdit ? `<button class="shift-chip group-${groupClass} status-${assignment.status}" data-edit="${assignment.id}" title="Editar turno">` : `<div class="shift-chip group-${groupClass} status-${assignment.status}">`}<b>${escapeHtml(shiftLabel)}</b><small>${escapeHtml(formatAssignmentTime(assignment))}</small><span class="badge ${assignment.status}">${escapeHtml(statusLabel(assignment.status))}</span>${canEdit ? "</button>" : "</div>"}`;
              })
              .join("")}</div></td>`;
          })
          .join("")}</tr>`,
    )
    .join("");
  container.innerHTML = `<table class="matrix-table">${head}<tbody>${body || `<tr><td colspan="${dates.length + 1}" class="empty">No hay colaboradores para mostrar.</td></tr>`}</tbody></table>`;
}
function renderSchedule() {
  const from = getElement("#filterFrom")?.value;
  const to = getElement("#filterTo")?.value;
  const source =
    (scheduleAssignments && scheduleAssignments.length
      ? scheduleAssignments
      : assignments) || [];
  const selectedEmployee = getElement("#scheduleEmployee")?.value || "";
  let rows = source
    .filter(
      (assignment) =>
        (!from || assignment.date >= from) &&
        (!to || assignment.date <= to) &&
        assignment.status !== "CANCELADO" &&
        (!selectedEmployee || assignment.employeeId === selectedEmployee),
    )
    .sort(
      (firstAssignment, secondAssignment) =>
        firstAssignment.date.localeCompare(secondAssignment.date) ||
        String(firstAssignment.employeeName || "").localeCompare(
          String(secondAssignment.employeeName || ""),
        ),
    );
  const countEl = getElement("#scheduleCount");
  if (countEl)
    countEl.textContent = `${rows.length} asignaciones · ${from || "—"} a ${to || "—"}${currentUser?.role === "ADMIN" ? " · Haz clic en un turno para editarlo" : ""}`;
  const body = getElement("#scheduleBody");
  if (body) {
    body.innerHTML =
      rows
        .map((assignment) => {
          const template = templates.find(
            (item) => item.id === assignment.templateId,
          );
          const shiftLabel = template
            ? `ID ${templateSourceIdLabel(template)} · ${assignment.templateName}`
            : `ID ${assignment.templateId || "—"} · ${assignment.templateName}`;
          const confirmationButton =
            currentUser?.role === "ADMIN" && assignment.status === "PUBLICADO"
              ? `<button class="mini-btn" data-confirm-assignment="${assignment.id}">Confirmar</button>`
              : currentUser?.role === "ADMIN" && assignment.status === "CONFIRMADO"
                ? `<button class="mini-btn" data-unconfirm-assignment="${assignment.id}">Desconfirmar</button>`
                : "";
          return `<tr><td><strong>${escapeHtml(formatDate(assignment.date))}</strong></td><td>${escapeHtml(assignment.employeeName)}</td><td><div><strong>${escapeHtml(shiftLabel)}</strong></div></td><td>${escapeHtml(formatAssignmentTime(assignment))}</td><td><span class="badge ${assignment.status}">${escapeHtml(statusLabel(assignment.status))}</span></td><td class="admin-only"><div class="row-actions"><button class="mini-btn" data-edit="${assignment.id}">Editar</button><button class="mini-btn" data-audit-assignment="${assignment.id}">Historial</button>${confirmationButton}<button class="mini-btn" data-swap="${assignment.id}">Cambiar</button>${assignment.status !== "BLOQUEADO" ? `<button class="mini-btn" data-lock="${assignment.id}">Bloquear</button>` : `<button class="mini-btn" data-unlock="${assignment.id}">Desbloquear</button>`}<button class="mini-btn danger" data-cancel-assignment="${assignment.id}">Cancelar</button></div></td></tr>`;
        })
        .join("") ||
      `<tr><td colspan="6" class="empty">No hay asignaciones en este período.${currentUser?.role === "ADMIN" ? '<br><button class="mini-btn" data-goto="generator">Generar planeación</button>' : ""}</td></tr>`;
    getElements("#scheduleBody .admin-only").forEach((adminElement) =>
      adminElement.classList.toggle("hidden", currentUser.role !== "ADMIN"),
    );
  }
  if (from && to) renderScheduleMatrix(rows, from, to);
}
async function loadMySchedule() {
  const from = getElement("#myScheduleFrom")?.value;
  const to = getElement("#myScheduleTo")?.value;
  const body = getElement("#myScheduleBody");
  const matrix = getElement("#myScheduleMatrix");
  const count = getElement("#myScheduleCount");
  if (!body || !from || !to) return;
  if (!currentUser?.employeeId) {
    myScheduleAssignments = [];
    if (count) count.textContent = "Tu usuario no tiene un colaborador asociado.";
    body.innerHTML =
      '<tr><td colspan="4" class="empty">No hay un colaborador asociado a tu cuenta.</td></tr>';
    if (matrix)
      matrix.innerHTML =
        '<div class="matrix-note">No hay un colaborador asociado a tu cuenta.</div>';
    return;
  }
  body.innerHTML = '<tr><td colspan="4" class="empty">Cargando turnos…</td></tr>';
  try {
    const params = new URLSearchParams({ from, to });
    const response = await api(`/api/assignments?${params.toString()}`);
    myScheduleAssignments = (response.assignments || []).filter(
      (assignment) =>
        assignment.employeeId === currentUser.employeeId &&
        assignment.status !== "CANCELADO" &&
        (assignment.status === "PUBLICADO" ||
          assignment.status === "CONFIRMADO" ||
          (assignment.status === "BLOQUEADO" && assignment.publishedAt)),
    );
    renderMySchedule(from, to);
  } catch (error) {
    myScheduleAssignments = [];
    body.innerHTML = `<tr><td colspan="4" class="empty">${escapeHtml(error.message)}</td></tr>`;
    if (matrix)
      matrix.innerHTML = `<div class="matrix-note">${escapeHtml(error.message)}</div>`;
    showToast(error.message, true);
  }
}
function renderMySchedule(from, to) {
  const count = getElement("#myScheduleCount");
  const rows = [...myScheduleAssignments].sort(
    (first, second) =>
      first.date.localeCompare(second.date) ||
      String(first.templateName || "").localeCompare(String(second.templateName || "")),
  );
  if (count)
    count.textContent = `${countLabel(rows.length, "turno", "turnos")} · ${from} a ${to}`;
  const body = getElement("#myScheduleBody");
  if (body) {
    body.innerHTML =
      rows
        .map((assignment) => {
          const template = templates.find(
            (item) => item.id === assignment.templateId,
          );
          const shiftLabel = template
            ? `ID ${templateSourceIdLabel(template)} · ${assignment.templateName}`
            : `ID ${assignment.templateId || "—"} · ${assignment.templateName}`;
          return `<tr><td><strong>${escapeHtml(formatDate(assignment.date))}</strong></td><td><strong>${escapeHtml(shiftLabel)}</strong></td><td>${escapeHtml(formatAssignmentTime(assignment))}</td><td><span class="badge ${escapeHtml(assignment.status)}">${escapeHtml(statusLabel(assignment.status))}</span></td></tr>`;
        })
        .join("") ||
      '<tr><td colspan="4" class="empty">No hay turnos visibles para este período.</td></tr>';
  }
  renderMyScheduleMatrix(rows, from, to);
}
function renderMyScheduleMatrix(rows, from, to) {
  const container = getElement("#myScheduleMatrix");
  if (!container) return;
  const dates = listDates(from, to);
  if (dates.length > 31) {
    container.innerHTML = `<div class="matrix-note"><b>Rango amplio (${dates.length} días).</b> Acota el período a 31 días para ver el tablero.</div>`;
    return;
  }
  const employee = employees.find(
    (item) => item.id === currentUser?.employeeId,
  );
  const employeeName = employee?.name || "Mi horario";
  const today = toISODate(new Date());
  const byDate = new Map();
  for (const assignment of rows) {
    if (!byDate.has(assignment.date)) byDate.set(assignment.date, []);
    byDate.get(assignment.date).push(assignment);
  }
  const head = `<thead><tr><th class="employee-col">Colaborador</th>${dates
    .map((date) => {
      const parsedDate = parseISO(date);
      return `<th><div class="matrix-dayhead ${date === today ? "today" : ""}"><b>${String(parsedDate.getDate()).padStart(2, "0")}/${String(parsedDate.getMonth() + 1).padStart(2, "0")}</b><span>${WEEKDAY_SHORT[parsedDate.getDay()]}</span></div></th>`;
    })
    .join("")}</tr></thead>`;
  const body = `<tr><td class="employee-col employee-cell"><b>${escapeHtml(employeeName)}</b><small>${escapeHtml(employee?.position || "Colaborador")}</small></td>${dates
    .map((date) => {
      const cellAssignments = byDate.get(date) || [];
      if (!cellAssignments.length)
        return '<td><div class="empty-cell"><span>·</span></div></td>';
      return `<td><div class="shift-cell">${cellAssignments
        .map((assignment) => {
          const groupClass =
            (assignment.group || "").replace(/[^a-zA-Z]/g, "") || "Mañana";
          return `<div class="shift-chip group-${groupClass} status-${escapeHtml(assignment.status)}"><b>${escapeHtml(assignment.templateName || "Turno")}</b><small>${escapeHtml(formatAssignmentTime(assignment))}</small><span class="badge ${escapeHtml(assignment.status)}">${escapeHtml(statusLabel(assignment.status))}</span></div>`;
        })
        .join("")}</div></td>`;
    })
    .join("")}</tr>`;
  container.innerHTML = `<table class="matrix-table">${head}<tbody>${body}</tbody></table>`;
}
function downloadMyScheduleExcel() {
  const from = getElement("#myScheduleFrom")?.value;
  const to = getElement("#myScheduleTo")?.value;
  const employeeId = currentUser?.employeeId;
  if (!employeeId) {
    showToast("Tu usuario no tiene un colaborador asociado.", true);
    return;
  }
  if (!from || !to) {
    showToast("Selecciona el rango de fechas.", true);
    return;
  }
  const params = new URLSearchParams({ from, to });
  downloadExport(
    `/api/export/employee/${encodeURIComponent(employeeId)}.xlsx?${params.toString()}`,
    "mi-horario.xlsx",
  );
}
function renderEmployees(filterText = "") {
  const searchTerm = (filterText || getElement("#employeeSearch")?.value || "")
    .toLowerCase()
    .trim();
  const filtered = searchTerm
    ? employees.filter(
        (e) =>
          (e.name || "").toLowerCase().includes(searchTerm) ||
          (e.document || "").toLowerCase().includes(searchTerm) ||
          (e.position || "").toLowerCase().includes(searchTerm),
      )
    : employees;
  getElement("#employeesBody").innerHTML =
    filtered
      .map(
        (employee) => `<tr>
          <td><strong>${escapeHtml(employee.name)}</strong></td>
          <td>${escapeHtml(employee.document || "—")}</td>
          <td>${escapeHtml(employee.email || "—")}</td>
          <td>${escapeHtml(employee.position || "Colaborador")}</td>
          <td><span class="badge ${employee.active ? "PUBLICADO" : "CANCELADO"}">${employee.active ? "Activo" : "Inactivo"}</span></td>
          <td><div class="row-actions">
            <button class="mini-btn" data-edit-employee="${employee.id}">Editar</button>
            <button class="mini-btn" data-toggle-employee="${employee.id}" data-active="${employee.active}">${employee.active ? "Desactivar" : "Activar"}</button>
            <button class="mini-btn danger" data-delete-employee="${employee.id}">Eliminar</button>
            <button class="mini-btn" data-export-employee="${employee.id}">Excel</button>
          </div></td>
        </tr>`,
      )
      .join("") ||
    `<tr><td colspan="6" class="empty">${searchTerm ? "No hay resultados para la búsqueda." : "No hay colaboradores."}</td></tr>`;
}
function fillAssignmentForm() {
  const activeEmployees = employees.filter((employee) => employee.active);
  const assignmentEmployee = getElement("#assignmentEmployee");
  const assignmentTemplate = getElement("#assignmentTemplate");
  if (assignmentEmployee)
    assignmentEmployee.innerHTML = activeEmployees
      .map(
        (employee) =>
          `<option value="${employee.id}">${escapeHtml(employee.name)}</option>`,
      )
      .join("");
  if (assignmentTemplate) {
    assignmentTemplate.innerHTML = templates
      .map(
        (template) =>
          `<option value="${template.id}">${escapeHtml(templateOptionLabel(template))}</option>`,
      )
      .join("");
  }
  const assignmentDate = getElement("#assignmentDate");
  if (assignmentDate && !assignmentDate.value)
    assignmentDate.value = toISODate(new Date());
  if (assignmentTemplate)
    renderTemplateDetail(
      "assignmentTemplateDetail",
      assignmentTemplate.value,
      assignmentDate?.value,
    );
}
function getWeeklyDirectoryEmployeesWithEmail() {
  return employees
    .filter(
      (employee) =>
        employee.active !== false &&
        weeklyDirectoryEmailPattern.test(String(employee.email || "").trim()),
    )
    .sort((first, second) =>
      String(first.name || "").localeCompare(String(second.name || ""), "es"),
    );
}

function updateWeeklyDirectoryRecipientSummary() {
  const countElement = getElement("#weeklyDirectoryRecipientCount");
  const sendButton = getElement("#sendWeeklyDirectoryBtn");
  if (!countElement || !sendButton) return;
  const eligibleEmployees = getWeeklyDirectoryEmployeesWithEmail();
  const selectedIds = new Set(
    weeklyDirectorySelectedEmployeeIds ??
      eligibleEmployees.map((employee) => employee.id),
  );
  const selectedCount = eligibleEmployees.filter((employee) =>
    selectedIds.has(employee.id),
  ).length;
  const activeWithoutEmail = employees.filter(
    (employee) =>
      employee.active !== false &&
      !weeklyDirectoryEmailPattern.test(String(employee.email || "").trim()),
  ).length;
  countElement.textContent =
    `${selectedCount} de ${eligibleEmployees.length} colaboradores seleccionados` +
    (activeWithoutEmail
      ? ` · ${activeWithoutEmail} sin correo válido`
      : "");
  sendButton.disabled = selectedCount === 0;
}

function renderWeeklyDirectoryRecipients() {
  const listElement = getElement("#weeklyDirectoryRecipients");
  if (!listElement) return;
  const activeEmployees = employees
    .filter((employee) => employee.active !== false)
    .sort((first, second) =>
      String(first.name || "").localeCompare(String(second.name || ""), "es"),
    );
  if (!activeEmployees.length) {
    listElement.innerHTML =
      '<p class="muted">No hay colaboradores activos para mostrar.</p>';
    weeklyDirectorySelectedEmployeeIds ??= new Set();
    updateWeeklyDirectoryRecipientSummary();
    return;
  }
  const selectedIds = new Set(
    weeklyDirectorySelectedEmployeeIds ??
      getWeeklyDirectoryEmployeesWithEmail().map((employee) => employee.id),
  );
  listElement.innerHTML = activeEmployees
    .map((employee) => {
      const email = String(employee.email || "").trim();
      const emailValido = weeklyDirectoryEmailPattern.test(email);
      return `<label class="weekly-directory-recipient${emailValido ? "" : " is-disabled"}">
        <input type="checkbox" data-weekly-recipient="${escapeHtml(employee.id)}"${emailValido && selectedIds.has(employee.id) ? " checked" : ""}${emailValido ? "" : " disabled"}>
        <span class="weekly-directory-recipient-meta">
          <strong>${escapeHtml(employee.name || "Colaborador sin nombre")}</strong>
          <small>${emailValido ? escapeHtml(email) : "Sin correo válido"}</small>
        </span>
      </label>`;
    })
    .join("");
  updateWeeklyDirectoryRecipientSummary();
}

function renderSettings() {
  const slots = settings.weeklySlots || {};
  const overtimeRules = settings.overtimeRules || {};
  const surcharges = overtimeRules.surcharges || {};
  getElement("#maxWeeklyHours").value = settings.maxWeeklyHours ?? 0;
  getElement("#minRestHours").value = settings.minRestHours ?? 0;
  getElement("#maxConsecutiveDays").value = settings.maxConsecutiveDays ?? 0;
  getElement("#minWeeklyRestDays").value = settings.minWeeklyRestDays ?? 0;
  getElement("#coverageNight").value = settings.coverage?.night ?? 1;
  getElement("#coverageAfternoon").value =
    settings.coverage?.afternoon ?? 2;
  if (getElement("#coverageSaturdayMorning"))
    getElement("#coverageSaturdayMorning").value =
      settings.coverage?.saturdayMorning ?? 2;
  if (getElement("#coverageSunday"))
    getElement("#coverageSunday").value = settings.coverage?.sunday ?? 1;
  if (getElement("#coverageHoliday"))
    getElement("#coverageHoliday").value = settings.coverage?.holiday ?? 1;
  getElement("#dailyOrdinaryHours").value =
    overtimeRules.dailyOrdinaryHours ?? 8;
  getElement("#weeklyOrdinaryHours").value =
    overtimeRules.weeklyOrdinaryHours ?? 44;
  getElement("#nightStart").value = overtimeRules.nightStart || "21:00";
  getElement("#nightEnd").value = overtimeRules.nightEnd || "06:00";
  const surchargeInputs = {
    surchargeExtraDiurna: "extraDiurna",
    surchargeExtraNocturna: "extraNocturna",
    surchargeNocturno: "recargoNocturno",
    surchargeDominical: "dominicalFestivo",
    surchargeExtraDominicalDiurna: "extraDominicalDiurna",
    surchargeExtraDominicalNocturna: "extraDominicalNocturna",
  };
  for (const [inputId, ruleName] of Object.entries(surchargeInputs)) {
    getElement(`#${inputId}`).value = Number(surcharges[ruleName] ?? 0) * 100;
  }
  getElement("#holidayDates").value = (settings.holidays || []).join("\n");
  getElement("#geoCostCenter").value = settings.geovictoriaCostCenterId || "";
  getElement("#geoRestShift").value = settings.geovictoriaRestShiftId || "";
  getElement("#directoryHeader").value = settings.directoryHeader || "";
  getElement("#directoryCompany").value = settings.directoryCompany || "";
  getElement("#directoryContract").value = settings.directoryContract || "";
  getElement("#directoryAfterHoursEnabled").checked =
    settings.directoryAfterHoursEnabled !== false;
  getElement("#directoryAfterHoursLabel").value =
    settings.directoryAfterHoursLabel || "";
  getElement("#directoryAfterHoursPhone").value =
    settings.directoryAfterHoursPhone || "";
  getElement("#directoryAfterHoursSchedule").value =
    settings.directoryAfterHoursSchedule || "";
  getElement("#weeklyScheduleEmailEnabled").checked =
    settings.weeklyScheduleEmailEnabled === true;
  getElement("#weeklyScheduleSendTime").value =
    settings.weeklyScheduleSendTime || "12:00";
  getElement("#weeklyScheduleSendDay").value = String(
    settings.weeklyScheduleSendDay ?? 6,
  );
  getElement("#weeklyScheduleTimezone").value =
    settings.weeklyScheduleTimezone || "America/Bogota";
  renderWeeklyDirectoryRecipients();
  if (getElement("#workflowNotificationsEnabled"))
    getElement("#workflowNotificationsEnabled").checked =
      settings.workflowNotificationsEnabled === true;
  if (getElement("#notificationEmailEnabled"))
    getElement("#notificationEmailEnabled").checked =
      (settings.notificationChannels || {}).EMAIL !== false;
  if (getElement("#notificationSmsEnabled"))
    getElement("#notificationSmsEnabled").checked =
      (settings.notificationChannels || {}).SMS === true;
  renderNotificationPreferences();
  getElement("#slotSettings").innerHTML = templates
    .map(
      (template) =>
        `<label class="slot-item"><span><b style="display:block;font-size:12px;color:var(--ink)">ID ${escapeHtml(templateSourceIdLabel(template))} · ${escapeHtml(template.name)}</b><small class="muted">${escapeHtml(templateScheduleSummary(template))}</small></span><input type="number" min="0" max="20" name="${template.id}" value="${slots[template.id] ?? 1}" aria-label="Puestos semanales para ${escapeHtml(template.name)}"></label>`,
    )
    .join("");
  getElement("#templateList").innerHTML = templates
    .map(
      (template) =>
        `<div class="template-item"><div><b>ID ${escapeHtml(templateSourceIdLabel(template))} · ${escapeHtml(template.name)}</b><p>${escapeHtml(templateScheduleSummary(template))}</p><small class="muted">${escapeHtml(template.description || "")}${template.description ? " · " : ""}IDs por día: ${escapeHtml(templateDisplayMeta(template))}</small></div><button class="secondary" type="button" data-edit-template="${escapeHtml(template.id)}">Editar horario e IDs</button></div>`,
    )
    .join("");
}
async function renderNotificationPreferences() {
  const body = getElement("#notificationPreferencesBody");
  if (!body) return;
  if (!users.length) {
    try {
      users = (await api("/api/users")).users || [];
    } catch {
      users = [];
    }
  }
  const preferences = settings.notificationPreferences || {};
  body.innerHTML =
    users
      .filter((savedUser) => savedUser.active !== false)
      .map((savedUser) => {
        const preference = preferences[savedUser.id] || {
          email: savedUser.role === "ADMIN",
          sms: false,
        };
        return `<tr><td><strong>${escapeHtml(savedUser.name)}</strong><br><small>${escapeHtml(savedUser.role === "ADMIN" ? "Administrador" : "Solo consulta")}</small></td><td><input type="checkbox" data-notification-user="${escapeHtml(savedUser.id)}" data-notification-channel="email" ${preference.email !== false ? "checked" : ""} aria-label="Correo para ${escapeHtml(savedUser.name)}" /></td><td><input type="checkbox" data-notification-user="${escapeHtml(savedUser.id)}" data-notification-channel="sms" ${preference.sms === true ? "checked" : ""} aria-label="SMS para ${escapeHtml(savedUser.name)}" /></td></tr>`;
      })
      .join("") || '<tr><td colspan="3" class="empty">No hay usuarios activos.</td></tr>';
}
async function loadAudit() {
  const body = getElement("#auditBody");
  if (!body) return;
  const from = getElement("#auditFrom")?.value || "";
  const to = getElement("#auditTo")?.value || "";
  const entityType = getElement("#auditEntityType")?.value || "";
  const action = getElement("#auditAction")?.value.trim() || "";
  const search = getElement("#auditSearch")?.value.trim() || "";
  const params = new URLSearchParams({ limit: "200" });
  if (from) params.set("from", from);
  if (to) params.set("to", `${to}T23:59:59.999Z`);
  if (entityType) params.set("entityType", entityType);
  if (action) params.set("action", action);
  if (search) params.set("q", search);
  body.innerHTML = '<tr><td colspan="6" class="empty">Cargando historial…</td></tr>';
  try {
    const response = await api(`/api/audit?${params.toString()}`);
    auditEvents = response.events || [];
    renderAudit(response.total ?? auditEvents.length);
  } catch (error) {
    auditEvents = [];
    body.innerHTML = `<tr><td colspan="6" class="empty">${escapeHtml(error.message)}</td></tr>`;
    showToast(error.message, true);
  }
}
function renderAudit(total) {
  const body = getElement("#auditBody");
  if (!body) return;
  const count = getElement("#auditCount");
  if (count)
    count.textContent = `${auditEvents.length} evento(s) mostrado(s) de ${total}.`;
  body.innerHTML =
    auditEvents
      .map((event) => {
        const changes = JSON.stringify(
          { before: event.before ?? null, after: event.after ?? null },
          null,
          2,
        );
        const entity = [event.entityType, event.entityId]
          .filter(Boolean)
          .join(" · ");
        return `<tr><td>${escapeHtml(event.at ? new Date(event.at).toLocaleString("es-CO") : "—")}</td><td><strong>${escapeHtml(event.action || "—")}</strong></td><td>${escapeHtml(entity || "—")}</td><td>${escapeHtml(event.userName || event.userId || "Sistema")}</td><td>${escapeHtml(event.reason || "—")}</td><td><details><summary>Ver cambios</summary><pre class="audit-json">${escapeHtml(changes)}</pre></details></td></tr>`;
      })
      .join("") || '<tr><td colspan="6" class="empty">No hay eventos para los filtros seleccionados.</td></tr>';
}
function openAuditForAssignment(assignmentId) {
  const from = getElement("#auditFrom");
  const to = getElement("#auditTo");
  const entityType = getElement("#auditEntityType");
  const action = getElement("#auditAction");
  const search = getElement("#auditSearch");
  if (from) from.value = "";
  if (to) to.value = "";
  if (entityType) entityType.value = "assignment";
  if (action) action.value = "";
  if (search) search.value = assignmentId;
  setPage("audit");
}
function openTemplateEditor(templateId) {
  const template = templates.find(
    (savedTemplate) => savedTemplate.id === templateId,
  );
  if (!template) return;
  const weekdayNames = [
    "Domingo",
    "Lunes",
    "Martes",
    "Miércoles",
    "Jueves",
    "Viernes",
    "Sábado",
  ];
  getElement("#templateForm [name=templateId]").value = template.id;
  getElement("#templateForm [name=name]").value = template.name;
  getElement("#templateForm [name=description]").value =
    template.description || "";
  getElement("#templateMessage").textContent = "";
  getElement("#templateEditorDays").innerHTML = weekdayNames
    .map((weekdayName, dayOfWeek) => {
      const intervals = template.days?.[dayOfWeek] || [];
      const periodFields = [0, 1].map((periodIndex) => {
        const interval = intervals[periodIndex];
        const intervalEnd = interval?.[1] || "";
        const endsNextDay = intervalEnd.endsWith("+1");
        return `<div class="template-period"><input type="time" aria-label="${weekdayName}, intervalo ${periodIndex + 1}, inicio" data-period="${periodIndex}" data-time="start" value="${escapeHtml(interval?.[0] || "")}"><span>a</span><input type="time" aria-label="${weekdayName}, intervalo ${periodIndex + 1}, fin" data-period="${periodIndex}" data-time="end" value="${escapeHtml(intervalEnd.replace("+1", ""))}"><label class="template-overnight"><input type="checkbox" data-period="${periodIndex}" data-overnight ${endsNextDay ? "checked" : ""}>+1 día</label></div>`;
      });
      return `<tr data-day="${dayOfWeek}"><th scope="row">${weekdayName}</th><td><input type="number" step="1" min="-2147483647" max="2147483647" aria-label="${weekdayName}, ID del Excel" data-source-id value="${escapeHtml(template.sourceIds?.[dayOfWeek] ?? "")}"></td><td>${periodFields[0]}</td><td>${periodFields[1]}</td></tr>`;
    })
    .join("");
  getElement("#templateDialog").showModal();
}
async function renderLeaveBalances() {
  const yearInput = getElement("#leaveBalanceYear");
  if (!yearInput) return;
  if (!yearInput.value) yearInput.value = String(new Date().getFullYear());
  const year = Number(yearInput.value);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    getElement("#leaveBalanceBody").innerHTML =
      '<tr><td colspan="6" class="empty">Selecciona un año entre 2000 y 2100.</td></tr>';
    return;
  }
  try {
    const balanceResponse = await api(
      `/api/reports/leave-balances?year=${encodeURIComponent(year)}`,
    );
    leaveBalances = balanceResponse.balances;
    getElement("#leaveBalanceBody").innerHTML =
      leaveBalances
        .map(
          (balance) =>
            `<tr><td class="admin-only">${escapeHtml(balance.name)}</td><td>${balance.year}</td><td>${balance.entitled}</td><td>${balance.used}</td><td>${balance.pending}</td><td><strong>${balance.available}</strong></td></tr>`,
        )
        .join("") ||
      '<tr><td colspan="6" class="empty">No hay saldos de vacaciones para este año.</td></tr>';
    getElements("#leaveBalanceBody .admin-only").forEach((cell) =>
      cell.classList.toggle("hidden", currentUser.role !== "ADMIN"),
    );
  } catch (error) {
    getElement("#leaveBalanceBody").innerHTML =
      `<tr><td colspan="6" class="empty">${escapeHtml(error.message)}</td></tr>`;
  }
}
function renderAvailability() {
  const isAdministrator = currentUser.role === "ADMIN";
  if (isAdministrator) {
    const activeEmployees = employees.filter((employee) => employee.active);
    getElement("#absenceEmployee").innerHTML = activeEmployees
      .map(
        (employee) =>
          `<option value="${employee.id}">${escapeHtml(employee.name)}</option>`,
      )
      .join("");
  }
  getElement("#availabilityListTitle").textContent = isAdministrator
    ? "Solicitudes de ausencia del equipo"
    : "Mis solicitudes de ausencia";
  const sortedAvailabilityEvents = [...availabilityEvents].sort(
    (firstEvent, secondEvent) =>
      secondEvent.createdAt.localeCompare(firstEvent.createdAt),
  );
  getElement("#availabilityCount").textContent =
    `${sortedAvailabilityEvents.length} solicitudes registradas`;
  getElement("#availabilityBody").innerHTML =
    sortedAvailabilityEvents
      .map((availabilityEvent) => {
        const canReview =
          isAdministrator && availabilityEvent.status === "PENDIENTE";
        const canCancel =
          availabilityEvent.status !== "CANCELADA" &&
          (isAdministrator ||
            currentUser.employeeId === availabilityEvent.employeeId ||
            availabilityEvent.requestedBy === currentUser.id);
        const actionButtons = [
          canReview
            ? `<button class="mini-btn" data-availability-approve="${availabilityEvent.id}">Aprobar</button><button class="mini-btn" data-availability-reject="${availabilityEvent.id}">Rechazar</button>`
            : "",
          canCancel
            ? `<button class="mini-btn danger" data-availability-cancel="${availabilityEvent.id}">Cancelar</button>`
            : "",
        ]
          .filter(Boolean)
          .join("");
        const employeeCell = isAdministrator
          ? `<td>${escapeHtml(availabilityEvent.employeeName)}</td>`
          : "";
        return `<tr>${employeeCell}<td>${escapeHtml(availabilityEvent.type)}</td><td>${escapeHtml(formatDate(availabilityEvent.startDate))} – ${escapeHtml(formatDate(availabilityEvent.endDate))}</td><td>${escapeHtml(availabilityEvent.description || "—")}</td><td><span class="badge ${availabilityEvent.status}">${escapeHtml(statusLabel(availabilityEvent.status))}</span></td><td><div class="row-actions">${actionButtons || "—"}</div></td></tr>`;
      })
      .join("") ||
    `<tr><td colspan="${isAdministrator ? 6 : 5}" class="empty">Todavía no hay solicitudes de ausencia.</td></tr>`;
}
async function loadReplacementSuggestions() {
  const container = getElement("#replacementSuggestionsBody");
  if (!container || currentUser?.role !== "ADMIN") return;
  try {
    const response = await api("/api/absence-replacements");
    replacementSuggestions = response.suggestions || [];
    renderReplacementSuggestions(response.summary);
  } catch (error) {
    container.innerHTML =
      `<tr><td colspan="6" class="empty">${escapeHtml(error.message)}</td></tr>`;
  }
}
function renderReplacementSuggestions(summary = {}) {
  const container = getElement("#replacementSuggestionsBody");
  if (!container) return;
  const pending =
    summary.pending ??
    replacementSuggestions.filter((item) => item.status === "PENDIENTE").length;
  const applied =
    summary.applied ??
    replacementSuggestions.filter((item) => item.status === "APLICADA").length;
  const discarded =
    summary.discarded ??
    replacementSuggestions.filter((item) => item.status === "DESCARTADA").length;
  const countElement = getElement("#replacementSuggestionsCount");
  if (countElement)
    countElement.textContent = `${pending} pendientes · ${applied} aplicadas · ${discarded} descartadas`;
  const sortedSuggestions = [...replacementSuggestions].sort((first, second) =>
    String(first.date).localeCompare(String(second.date)),
  );
  container.innerHTML =
    sortedSuggestions
      .map((suggestion) => {
        const actions =
          suggestion.status === "PENDIENTE"
            ? `<button class="mini-btn" data-apply-replacement="${suggestion.id}">Aplicar</button><button class="mini-btn danger" data-discard-replacement="${suggestion.id}">Descartar</button>`
            : suggestion.assignmentId
              ? `<button class="mini-btn" data-goto="schedule">Ver borrador</button>`
              : "—";
        const intervals = Array.isArray(suggestion.intervals)
          ? suggestion.intervals
              .map((interval) => `${interval.start}–${interval.end}`)
              .join(", ")
          : "";
        return `<tr><td><strong>${escapeHtml(suggestion.replacementForName || suggestion.replacementForId || "—")}</strong><br><small>${escapeHtml(suggestion.absenceType || "Ausencia")}</small></td><td>${escapeHtml(formatDate(suggestion.date))}</td><td>${escapeHtml(suggestion.templateName || suggestion.templateId || "—")}${intervals ? `<br><small>${escapeHtml(intervals)}</small>` : ""}</td><td>${escapeHtml(suggestion.employeeName || suggestion.employeeId || "—")}${suggestion.workMinutes ? `<br><small>${suggestion.workMinutes} min</small>` : ""}</td><td><span class="badge ${suggestion.status}">${escapeHtml(statusLabel(suggestion.status))}</span></td><td><div class="row-actions">${actions}</div></td></tr>`;
      })
      .join("") ||
    `<tr><td colspan="6" class="empty">No hay sugerencias de reemplazo registradas.</td></tr>`;
}
async function applyReplacementSuggestion(suggestionId) {
  try {
    await api(`/api/absence-replacements/${suggestionId}`, {
      method: "PATCH",
      body: JSON.stringify({ action: "APPLY" }),
    });
    await refreshAfterReviewAction();
    showToast("Sugerencia aplicada como borrador. No quedó publicada.");
  } catch (error) {
    showToast(error.message, true);
  }
}
async function discardReplacementSuggestion(suggestionId) {
  if (!confirm("¿Descartar esta sugerencia de reemplazo?")) return;
  try {
    await api(`/api/absence-replacements/${suggestionId}`, {
      method: "PATCH",
      body: JSON.stringify({ action: "DISCARD" }),
    });
    await refreshAfterReviewAction();
    showToast("Sugerencia descartada.");
  } catch (error) {
    showToast(error.message, true);
  }
}
function isWithinReviewRange(dateString, from, to) {
  const date = String(dateString || "").slice(0, 10);
  if (!date) return !from && !to;
  return (!from || date >= from) && (!to || date <= to);
}
function formatReviewDate(dateString) {
  const date = String(dateString || "").slice(0, 10);
  return date ? formatDate(date) : "—";
}
async function loadReviewData() {
  const from = getElement("#reviewFrom")?.value || "";
  const to = getElement("#reviewTo")?.value || "";
  const [swapsResponse, replacementsResponse] = await Promise.all([
    api("/api/swap-requests"),
    api("/api/absence-replacements"),
  ]);
  swapRequests = swapsResponse.swapRequests || [];
  replacementSuggestions = replacementsResponse.suggestions || [];
  const items = [];
  for (const event of availabilityEvents) {
    if (event.status !== "PENDIENTE") continue;
    if (!isWithinReviewRange(event.startDate, from, to)) continue;
    items.push({
      kind: "Ausencia",
      employee: event.employeeName || event.employeeId || "—",
      detail: `${event.type || "Ausencia"} · ${event.description || "Sin descripción"}`,
      date: formatReviewDate(event.startDate),
      sortDate: String(event.startDate || ""),
      status: "PENDIENTE",
      actions: `<button class="mini-btn" data-availability-approve="${escapeHtml(event.id)}">Aprobar</button><button class="mini-btn danger" data-availability-reject="${escapeHtml(event.id)}">Rechazar</button>`,
    });
  }
  for (const request of swapRequests) {
    if (request.status !== "PENDIENTE") continue;
    if (!isWithinReviewRange(request.createdAt, from, to)) continue;
    const first = request.firstAssignment;
    const second = request.secondAssignment;
    const detail =
      first && second
        ? `${first.employeeName} · ${first.templateName} ⇄ ${second.employeeName} · ${second.templateName}`
        : request.reason || "Turno modificado o no disponible";
    items.push({
      kind: "Intercambio",
      employee: request.requesterName || request.requesterEmployeeId || "—",
      detail,
      date: formatReviewDate(request.createdAt),
      sortDate: String(request.createdAt || ""),
      status: "PENDIENTE",
      actions: `<button class="mini-btn" data-review-swap="${escapeHtml(request.id)}" data-status="APROBADA">Aprobar</button><button class="mini-btn danger" data-review-swap="${escapeHtml(request.id)}" data-status="RECHAZADA">Rechazar</button>`,
    });
  }
  for (const suggestion of replacementSuggestions) {
    if (suggestion.status !== "PENDIENTE") continue;
    if (!isWithinReviewRange(suggestion.date, from, to)) continue;
    items.push({
      kind: "Reemplazo",
      employee: suggestion.replacementForName || suggestion.replacementForId || "—",
      detail: `${suggestion.templateName || "Turno"} · ${suggestion.employeeName || suggestion.employeeId || "Sin colaborador"}`,
      date: formatReviewDate(suggestion.date),
      sortDate: String(suggestion.date || ""),
      status: "PENDIENTE",
      actions: `<button class="mini-btn" data-apply-replacement="${escapeHtml(suggestion.id)}">Aplicar</button><button class="mini-btn danger" data-discard-replacement="${escapeHtml(suggestion.id)}">Descartar</button>`,
    });
  }
  for (const assignment of assignments) {
    if (assignment.status !== "BORRADOR") continue;
    if (!isWithinReviewRange(assignment.date, from, to)) continue;
    items.push({
      kind: "Borrador",
      employee: assignment.employeeName || assignment.employeeId || "—",
      detail: `${assignment.templateName || "Turno"} · ${formatAssignmentTime(assignment)}`,
      date: formatReviewDate(assignment.date),
      sortDate: String(assignment.date || ""),
      status: "BORRADOR",
      actions: `<button class="mini-btn" data-edit="${escapeHtml(assignment.id)}">Editar</button>`,
    });
  }
  reviewItems = items.sort((first, second) =>
    String(second.sortDate).localeCompare(String(first.sortDate)),
  );
  return { from, to };
}
async function loadReviewInbox() {
  const body = getElement("#reviewBody");
  if (!body) return;
  body.innerHTML = '<tr><td colspan="6" class="empty">Cargando pendientes…</td></tr>';
  try {
    await loadReviewData();
    renderReviewInbox();
  } catch (error) {
    reviewItems = [];
    body.innerHTML = `<tr><td colspan="6" class="empty">${escapeHtml(error.message)}</td></tr>`;
    showToast(error.message, true);
  }
}
function renderReviewInbox() {
  const body = getElement("#reviewBody");
  if (!body) return;
  const count = getElement("#reviewCount");
  if (count) count.textContent = `${reviewItems.length} elemento(s) pendiente(s).`;
  body.innerHTML =
    reviewItems
      .map(
        (item) =>
          `<tr><td><strong>${escapeHtml(item.kind)}</strong></td><td>${escapeHtml(item.employee)}</td><td>${escapeHtml(item.detail)}</td><td>${escapeHtml(item.date)}</td><td><span class="badge ${escapeHtml(item.status)}">${escapeHtml(statusLabel(item.status))}</span></td><td><div class="row-actions">${item.actions}</div></td></tr>`,
      )
      .join("") ||
    '<tr><td colspan="6" class="empty">No hay pendientes para los filtros seleccionados.</td></tr>';
}
async function refreshReviewBadge() {
  try {
    if (currentUser?.role === "ADMIN") {
      await loadReviewData();
    } else {
      const response = await api("/api/swap-requests");
      swapRequests = response.swapRequests || [];
    }
  } catch {}
  renderQuickActions();
}
async function refreshAfterReviewAction() {
  await loadCore();
  if (currentUser?.role === "ADMIN") {
    if (activePage === "review") await loadReviewInbox();
    else await loadReviewData();
  } else {
    const response = await api("/api/swap-requests");
    swapRequests = response.swapRequests || [];
    if (activePage === "swaps") renderSwapRequests();
  }
  renderQuickActions();
}
async function renderUsers() {
  const response = await api("/api/users");
  users = response.users;
  getElement("#usersBody").innerHTML = users
    .map(
      (user) =>
        `<tr><td><strong>${escapeHtml(user.name)}</strong></td><td>${escapeHtml(user.username)}</td><td><span class="badge ${user.role === "ADMIN" ? "BLOQUEADO" : "PUBLICADO"}">${user.role === "ADMIN" ? "Administrador" : "Solo consulta"}</span></td><td>${escapeHtml(employees.find((employee) => employee.id === user.employeeId)?.name || "—")}</td><td><div class="row-actions"><button class="mini-btn" data-edit-user="${user.id}">Editar</button><button class="mini-btn" data-toggle-user="${user.id}" data-active="${user.active !== false}">${user.active !== false ? "Reversar" : "Activar"}</button><button class="mini-btn danger" data-delete-user="${user.id}" data-user-name="${escapeHtml(user.name)}">Eliminar</button></div></td></tr>`,
    )
    .join("");
}
function renderGeneration(data) {
  getElement("#generationResults").classList.remove("hidden");
  const conflicts = data.conflicts || [];
  const importLine = data.imported
    ? `<p class="muted">Matriz importada: <b>${data.imported}</b> turnos copiados, <b>${data.rests}</b> descansos conservados${data.importSummary ? `, ${data.importSummary.collisions} solapamientos omitidos` : ""}.</p>`
    : "";
  getElement("#generationResults").innerHTML =
    `<h3>Resultado de la generación</h3><p class="muted">Se crearon <b>${data.created}</b> asignaciones en estado borrador y quedaron guardadas en el historial.</p><p class="muted">Período: ${escapeHtml(data.summary.from)} a ${escapeHtml(data.summary.to)} · ${data.summary.days} días · ${data.summary.employees} colaboradores activos.</p>${importLine}${data.warnings.length ? `<div class="warning-box"><b>Alertas para revisar (${data.warnings.length})</b><ul class="result-list">${data.warnings.map((warning) => `<li>${escapeHtml(warning)}</li>`).join("")}</ul></div>` : '<div class="info-box">No se detectaron alertas de cobertura ni de horas en la generación.</div>'}${conflicts.length ? `<div class="warning-box"><b>Turnos publicados en conflicto con ausencias (${conflicts.length})</b><ul class="result-list">${conflicts.map((conflict) => `<li>${escapeHtml(conflict.employeeName || conflict.employeeId)} · ${escapeHtml(conflict.templateName || conflict.templateId)} · ${escapeHtml(conflict.date)} · ${escapeHtml(conflict.absenceType)} (${escapeHtml(conflict.absenceFrom)} a ${escapeHtml(conflict.absenceTo)}). Se generaron sugerencias de reemplazo para revisión si había personal disponible.</li>`).join("")}</ul></div>` : ""}<p class="muted">${escapeHtml(data.note)}</p><button class="secondary" data-goto="schedule">Revisar planeación →</button>`;
}
const planningRunStatusLabel = (status) =>
  ({
    BORRADOR: "Borrador",
    PUBLICADO: "Publicado",
    MIXTO: "Parcial",
    VACIO: "Sin turnos",
  })[status] || status || "Borrador";
async function renderGenerationHistory() {
  const container = getElement("#generationHistory");
  if (!container || currentUser?.role !== "ADMIN") return;
  container.innerHTML = '<p class="muted">Cargando historial…</p>';
  try {
    const response = await api("/api/planning/runs");
    planningRuns = response.runs || [];
    if (!planningRuns.length) {
      container.innerHTML =
        '<p class="muted">Todavía no se han generado borradores.</p>';
      return;
    }
    container.innerHTML = `<div class="table-wrap"><table><thead><tr><th>Rango del borrador</th><th>Creada</th><th>Estado</th><th>Borradores</th><th>Publicados</th><th>Alertas</th><th>Acciones</th></tr></thead><tbody>${planningRuns
      .map((run) => {
        const counts = run.counts || {
          drafts: 0,
          published: 0,
          blocked: 0,
          canceled: 0,
        };
        const status = run.status || "BORRADOR";
        const badgeClass =
          status === "PUBLICADO"
            ? "PUBLICADO"
            : status === "MIXTO"
              ? "MIXTO"
              : status === "VACIO"
                ? "CANCELADO"
                : "BORRADOR";
        const rangeStart = run.startDate || run.from;
        const rangeEnd = run.endDate || run.to;
        const rangeLabel =
          rangeStart && rangeEnd
            ? `Del ${formatPlanningRunDate(rangeStart)} al ${formatPlanningRunDate(rangeEnd)}`
            : "—";
        const hasViewableAssignments =
          (counts.drafts || 0) +
            (counts.published || 0) +
            (counts.blocked || 0) >
          0;
        const actions = [
          // Botón: Publicar (solo si hay borradores y aún no publicados)
          counts.drafts > 0 && counts.published === 0
            ? `<button class="mini-btn" data-publish-run="${escapeHtml(run.id)}">Publicar</button>`
            : "",

          // Botón: Desactivar / Reversar (solo si ya hay turnos publicados)
          counts.published > 0
            ? `<button class="mini-btn" data-unpublish-run="${escapeHtml(run.id)}">Desactivar</button>`
            : "",

          // Botón: Borrar (elimina también los turnos publicados o bloqueados)
          `<button class="mini-btn danger" data-delete-run="${escapeHtml(run.id)}">Borrar</button>`,

          // Mantener la exportación disponible mientras haya turnos exportables.
          hasViewableAssignments
            ? `<button class="mini-btn" data-view-run="${escapeHtml(run.id)}">Ver</button>`
            : "",
        ]
          .filter(Boolean)
          .join("");
        return `<tr><td><strong>${escapeHtml(rangeLabel)}</strong></td><td>${escapeHtml(run.createdAt ? new Date(run.createdAt).toLocaleString("es-CO") : "—")}</td><td><span class="badge ${badgeClass}">${escapeHtml(planningRunStatusLabel(status))}</span></td><td>${counts.drafts || 0}</td><td>${counts.published || 0}</td><td>${(run.warnings || []).length}</td><td><div class="row-actions">${actions || "—"}</div></td></tr>`;
      })
      .join("")}</tbody></table></div>`;
  } catch (error) {
    container.innerHTML = `<div class="warning-box">${escapeHtml(error.message)}</div>`;
  }
}
async function publishPlanningRun(runId) {
  if (
    !confirm(
      "¿Publicar todos los borradores de esta generación? Los colaboradores podrán verlos.",
    )
  )
    return;
  const publishUrl = `/api/planning/runs/${encodeURIComponent(runId)}/publish`;
  try {
    let response;
    try {
      response = await api(publishUrl, { method: "POST", body: "{}" });
    } catch (error) {
      const forcedReason = await resolveForcedPublication(
        error,
        "esta generación",
      );
      if (!forcedReason) throw error;
      response = await api(publishUrl, {
        method: "POST",
        body: JSON.stringify({ force: true, reason: forcedReason }),
      });
    }
    showToast(`Se publicaron ${countLabel(response.published, "turno", "turnos")}.`);
    await loadCore();
    await renderGenerationHistory();
    if (activePage === "schedule") renderSchedule();
  } catch (error) {
    showToast(error.message, true);
  }
}
async function unpublishPlanningRun(runId) {
  if (
    !confirm(
      "¿Desactivar esta generación? Sus turnos publicados volverán a borrador y dejarán de ser visibles para los colaboradores.",
    )
  )
    return;
  try {
    await api(`/api/planning/runs/${encodeURIComponent(runId)}/unpublish`, {
      method: "POST",
      body: "{}",
    });
    showToast("Generación desactivada. Los turnos volvieron a borrador.");
    await loadCore();
    await renderGenerationHistory();
    if (activePage === "schedule") renderSchedule();
  } catch (error) {
    showToast(error.message, true);
  }
}
async function viewPlanningRun(runId) {
  const run = planningRuns.find((item) => item.id === runId);
  const from = run?.startDate || run?.from;
  const to = run?.endDate || run?.to;
  const fallbackFilename =
    from && to ? `programacion_${from}_${to}.xlsx` : "programacion.xlsx";
  await downloadExport(
    `/api/planning/runs/${encodeURIComponent(runId)}/export.xlsx`,
    fallbackFilename,
  );
}
async function deletePlanningRun(runId) {
  const run = planningRuns.find((item) => item.id === runId);
  const counts = run?.counts || { drafts: 0, published: 0, blocked: 0 };
  const total =
    (counts.drafts || 0) +
    (counts.published || 0) +
    (counts.blocked || 0) +
    (counts.canceled || 0);
  const locked = (counts.published || 0) + (counts.blocked || 0);
  const lockedWarning = locked
    ? `\n\nAtención: esta generación tiene ${countLabel(counts.published || 0, "turno publicado", "turnos publicados")} y ${countLabel(counts.blocked || 0, "turno bloqueado", "turnos bloqueados")} asignados a colaboradores. También se eliminarán.`
    : "";
  if (
    !confirm(
      `¿Borrar esta generación y sus ${countLabel(total, "turno", "turnos")}?${lockedWarning}\n\nEsta acción no se puede deshacer.`,
    )
  )
    return;
  try {
    let response;
    try {
      response = await api(
        `/api/planning/runs/${encodeURIComponent(runId)}`,
        {
          method: "DELETE",
          body: JSON.stringify({ cascade: locked > 0 }),
        },
      );
    } catch (error) {
      if (error?.status !== 409 || !error?.data?.requiresCascade) throw error;
      if (
        !confirm(`${error.message}\n\n¿Eliminar también esos turnos?`)
      )
        return;
      response = await api(
        `/api/planning/runs/${encodeURIComponent(runId)}`,
        {
          method: "DELETE",
          body: JSON.stringify({ cascade: true }),
        },
      );
    }
    const publishedNote = response.removedPublished
      ? `, ${response.removedPublished} publicado(s)`
      : "";
    showToast(
      `Generación borrada (${countLabel(response.removedAssignments, "turno", "turnos")}${publishedNote}).`,
    );
    await loadCore();
    await renderGenerationHistory();
    if (activePage === "schedule") renderSchedule();
  } catch (error) {
    showToast(error.message, true);
  }
}
function renderReportRollups(report) {
  const container = getElement("#reportRollups");
  if (!container) return;
  const daily = report.daily || [];
  if (daily.length <= 1) {
    container.innerHTML = "";
    return;
  }
  const group = (keyFn, labelFn) => {
    const map = new Map();
    for (const day of daily) {
      const key = keyFn(day.date);
      if (!map.has(key))
        map.set(key, {
          key,
          label: labelFn(day.date, key),
          days: 0,
          total: 0,
          morning: 0,
          afternoon: 0,
          night: 0,
          absences: 0,
        });
      const row = map.get(key);
      row.days++;
      row.total += day.total || 0;
      row.morning += day.morning || 0;
      row.afternoon += day.afternoon || 0;
      row.night += day.night || 0;
      row.absences += day.absences || 0;
    }
    return [...map.values()];
  };
  const weeks = group(
    (date) => toISODate(startOfWeekMonday(parseISO(date))),
    (date, key) => `Semana ${key}`,
  );
  const months = group(
    (date) => date.slice(0, 7),
    (date, key) =>
      parseISO(`${key}-01`).toLocaleDateString("es-CO", {
        month: "long",
        year: "numeric",
      }),
  );
  const table = (title, subtitle, rows) =>
    `<section class="panel table-panel"><div class="panel-heading"><div><h3>${escapeHtml(title)}</h3><p>${escapeHtml(subtitle)}</p></div></div><div class="table-wrap"><table><thead><tr><th>Período</th><th>Días</th><th>Turnos</th><th>Mañana</th><th>Tarde</th><th>Noche</th><th>Ausencias</th></tr></thead><tbody>${rows.map((r) => `<tr><td><strong>${escapeHtml(r.label)}</strong></td><td>${r.days}</td><td>${r.total}</td><td>${r.morning}</td><td>${r.afternoon}</td><td>${r.night}</td><td>${r.absences}</td></tr>`).join("")}</tbody></table></div></section>`;
  const parts = [];
  if (weeks.length > 1 || daily.length >= 7)
    parts.push(
      table(
        "Resumen semanal",
        "Acumulado por semana para seguimiento operativo",
        weeks,
      ),
    );
  if (months.length > 1)
    parts.push(table("Resumen mensual", "Acumulado por mes", months));
  container.innerHTML = parts.join("");
}
async function loadMatrixMonthOptions() {
  const select = getElement("#matrixMonth");
  if (!select) return;
  const hint = getElement("#matrixMonthHint");
  const previousValue = select.value || "all";
  if (hint) hint.textContent = "Cargando meses…";
  try {
    const data = await api("/api/planning/published-months");
    matrixPublishedRange = data.all || null;
    select.innerHTML = [
      `<option value="all">Todos</option>`,
      ...(data.months || []).map(
        (month) =>
          `<option value="${escapeHtml(month.key)}">${escapeHtml(month.label)}</option>`,
      ),
    ].join("");
    if ([...select.options].some((option) => option.value === previousValue))
      select.value = previousValue;
    else select.value = "all";
    select.disabled = !data.months?.length;
    if (hint)
      hint.textContent = data.months?.length
        ? `Generación publicada: ${data.run?.name || "sin nombre"}`
        : "Sin generación publicada.";
  } catch (error) {
    matrixPublishedRange = null;
    select.innerHTML = `<option value="all">Todos</option>`;
    select.value = "all";
    select.disabled = true;
    if (hint) hint.textContent = `Error al cargar meses: ${error.message}`;
    showToast(`No se pudieron cargar los meses: ${error.message}`, true);
  }
}

async function renderReports() {
  const from = getElement("#reportFrom")?.value;
  const to = getElement("#reportTo")?.value;
  if (!from || !to) return;
  const reportButton = getElement("#reportBtn");
  if (to < from) {
    showToast("La fecha final debe ser posterior a la inicial.", true);
    return;
  }
  setLoading(reportButton, true, "Generando…");
  try {
    const { report } = await api(
      `/api/reports/summary?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    );
    const statCards = [
      ["Asignaciones", report.totals.assignments, "Turnos en el período"],
      ["Horas programadas", report.totals.hours, "Carga total"],
      ["Noches", report.totals.nights, "Jornadas nocturnas"],
      ["Domingos", report.totals.sundays, "Jornadas dominicales"],
      ["Ausencias", report.totals.absences, "Aprobadas y pendientes"],
      [
        "Conflictos",
        report.totals.conflicts || 0,
        "Turnos durante una ausencia aprobada",
      ],
      ["Alertas", report.warnings.length, "Requieren revisión"],
    ];
    getElement("#reportStats").innerHTML = statCards
      .map(
        (stat) =>
          `<div class="stat-card"><div class="stat-top">${escapeHtml(stat[0])}</div><div class="stat-value">${escapeHtml(stat[1])}</div><div class="stat-foot">${escapeHtml(stat[2])}</div></div>`,
      )
      .join("");
    getElement("#reportWarnings").innerHTML = report.warnings.length
      ? `<div class="warning-box"><b>Alertas detectadas (${report.warnings.length})</b><ul class="result-list">${report.warnings
          .map((warning) => `<li>${escapeHtml(warning)}</li>`)
          .join("")}</ul></div>`
      : '<div class="info-box">No se detectaron alertas para el período consultado.</div>';
    renderReportRollups(report);
    getElement("#reportBody").innerHTML =
      report.perEmployee
        .map(
          (employee) =>
            `<tr><td><strong>${escapeHtml(employee.name)}</strong></td><td>${escapeHtml(employee.document || "—")}</td><td>${employee.assignments}</td><td>${employee.hours}</td><td>${employee.nights}</td><td>${employee.sundays}</td><td>${employee.weekendDays}</td><td>${employee.absences}</td><td>${employee.absenceDays}</td><td>${employee.overtimeWeeks.length ? `<span class="badge CANCELADO">${employee.overtimeWeeks.length}</span>` : "0"}</td></tr>`,
        )
        .join("") ||
      '<tr><td colspan="10" class="empty">No hay colaboradores activos.</td></tr>';
    getElement("#coverageBody").innerHTML =
      report.daily
        .map(
          (day) =>
            `<tr><td>${escapeHtml(day.date)}</td><td>${escapeHtml(day.day)}</td><td>${day.total}</td><td>${day.morning}</td><td>${day.afternoon}</td><td>${day.night}</td><td>${day.absences}</td></tr>`,
        )
        .join("") ||
      '<tr><td colspan="7" class="empty">Sin datos en el período.</td></tr>';
    getElement("#reportCount").textContent =
      `Período ${report.from} a ${report.to} · ${report.days} días · ${report.perEmployee.length} colaboradores activos (disponible por día; resúmenes semanales/mensuales cuando aplica).`;
    await renderGeoVictoriaStatus();
  } catch (error) {
    const countEl = getElement("#reportCount");
    if (countEl)
      countEl.textContent =
        "No se pudo generar el reporte. Revisa permisos, fechas o reinicia el servidor.";
    showToast(error.message || "Error al generar el reporte.", true);
  } finally {
    setLoading(reportButton, false);
  }
}
async function renderOvertime() {
  const resultElement = getElement("#overtimeResults");
  const from = getElement("#reportFrom")?.value;
  const to = getElement("#reportTo")?.value;
  if (!from || !to) {
    resultElement.innerHTML =
      '<p class="muted">Selecciona un período para calcular.</p>';
    return;
  }
  resultElement.innerHTML = '<p class="muted">Calculando horas…</p>';
  try {
    const { report } = await api(
      `/api/reports/overtime?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    );
    const totals = report.totals;
    resultElement.innerHTML = `
      <div class="report-mini-stats">
        <div><b>${totals.employees}</b><span>colaboradores con turnos</span></div>
        <div><b>${totals.totalHours}</b><span>horas totales</span></div>
        <div><b>${totals.ordinaryHours}</b><span>horas ordinarias</span></div>
        <div><b>${totals.extraHours}</b><span>horas extras</span></div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Colaborador</th><th>Total</th><th>Ordinarias</th><th>Extras</th><th>Extra diurna</th><th>Extra nocturna</th><th>Recargo nocturno</th><th>Dominical/festivo</th><th>Extra dominical día</th><th>Extra dominical noche</th></tr></thead>
          <tbody>${
            report.employees
              .map(
                (employee) =>
                  `<tr><td>${escapeHtml(employee.name)}</td><td>${employee.totalHours}</td><td>${employee.ordinaryHours}</td><td>${employee.extraHours}</td><td>${employee.extraDiurnaHours}</td><td>${employee.extraNocturnaHours}</td><td>${employee.recargoNocturnoHours}</td><td>${employee.dominicalHours}</td><td>${employee.extraDominicalDiurnaHours}</td><td>${employee.extraDominicalNocturnaHours}</td></tr>`,
              )
              .join("") ||
            '<tr><td colspan="10" class="empty">No hay colaboradores activos.</td></tr>'
          }</tbody>
        </table>
      </div>
      <p class="muted">Período ${escapeHtml(report.from)} a ${escapeHtml(report.to)}. Resultado estimado; no reemplaza la revisión de nómina.</p>`;
  } catch (error) {
    resultElement.innerHTML = `<div class="warning-box">${escapeHtml(error.message)}</div>`;
  }
}
async function renderPlanningHistory() {
  const historyElement = getElement("#planningHistory");
  if (!historyElement || currentUser.role !== "ADMIN") return;
  try {
    const historyResponse = await api("/api/planning/history");
    const snapshots = historyResponse.snapshots || [];
    const runs = historyResponse.runs || [];
    historyElement.innerHTML = `
      <h4>Versiones guardadas</h4>
      <div class="table-wrap"><table><thead><tr><th>Nombre</th><th>Período</th><th>Turnos</th><th>Creada</th><th>Acciones</th></tr></thead><tbody>
      ${
        snapshots
          .slice()
          .reverse()
          .map(
            (snapshot) =>
              `<tr><td>${escapeHtml(snapshot.name)}</td><td>${escapeHtml(snapshot.from)} – ${escapeHtml(snapshot.to)}</td><td>${snapshot.assignments.length}</td><td>${escapeHtml(new Date(snapshot.createdAt).toLocaleString("es-CO"))}</td><td><button class="mini-btn" data-restore-snapshot="${escapeHtml(snapshot.id)}">Restaurar como borradores</button></td></tr>`,
          )
          .join("") ||
        '<tr><td colspan="5" class="empty">Todavía no hay versiones guardadas.</td></tr>'
      }
      </tbody></table></div>
      <h4>Historial de generación</h4>
      <div class="table-wrap"><table><thead><tr><th>Período</th><th>Creada</th><th>Turnos nuevos</th><th>Administrador</th></tr></thead><tbody>
      ${
        runs
          .slice()
          .reverse()
          .slice(0, 20)
          .map(
            (run) =>
              `<tr><td>${escapeHtml(run.from || run.startDate || "—")} – ${escapeHtml(run.to || run.endDate || "—")}</td><td>${escapeHtml(run.createdAt ? new Date(run.createdAt).toLocaleString("es-CO") : "—")}</td><td>${Number(run.created ?? run.createdAssignments ?? 0)}</td><td>${escapeHtml(run.createdByName || run.createdBy || "—")}</td></tr>`,
          )
          .join("") ||
        '<tr><td colspan="4" class="empty">No hay registros de generación.</td></tr>'
      }
      </tbody></table></div>`;
  } catch (error) {
    historyElement.innerHTML = `<div class="warning-box">${escapeHtml(error.message)}</div>`;
  }
}
async function savePlanningSnapshot() {
  const from = getElement("#reportFrom").value;
  const to = getElement("#reportTo").value;
  if (!from || !to || to < from) {
    showToast("Selecciona un período válido.", true);
    return;
  }
  if (!confirm(`¿Guardar una versión de los turnos del ${from} al ${to}?`))
    return;
  try {
    await api("/api/planning/snapshots", {
      method: "POST",
      body: JSON.stringify({ from, to }),
    });
    await renderPlanningHistory();
    showToast("Versión de planeación guardada.");
  } catch (error) {
    showToast(error.message, true);
  }
}
async function restorePlanningSnapshot(snapshotId) {
  const snapshot = document
    .querySelector(`[data-restore-snapshot="${CSS.escape(snapshotId)}"]`)
    ?.closest("tr");
  const snapshotName =
    snapshot?.querySelector("td")?.textContent || "esta versión";
  if (
    !confirm(
      `¿Restaurar "${snapshotName}"? Los turnos publicados o bloqueados se conservarán; el resto se reemplazará por borradores.`,
    )
  )
    return;
  try {
    const restoreResponse = await api(
      `/api/planning/snapshots/${encodeURIComponent(snapshotId)}/restore`,
      { method: "POST", body: JSON.stringify({}) },
    );
    await loadCore();
    await renderPlanningHistory();
    await renderReports();
    showToast(
      `Se restauraron ${countLabel(restoreResponse.restored, "turno", "turnos")} como borradores.${restoreResponse.skippedProtected ? ` Se conservaron ${restoreResponse.skippedProtected} por conflictos con turnos publicados o bloqueados.` : ""}`,
    );
  } catch (error) {
    showToast(error.message, true);
  }
}
async function loadSwapTargets() {
  const ownAssignmentId = getElement("#swapRequestOwn").value;
  const targetSelect = getElement("#swapRequestTarget");
  if (!ownAssignmentId) {
    targetSelect.innerHTML =
      '<option value="">Selecciona tu turno primero</option>';
    return;
  }
  try {
    const optionsResponse = await api(
      `/api/swap-requests/options?assignmentId=${encodeURIComponent(ownAssignmentId)}`,
    );
    targetSelect.innerHTML =
      optionsResponse.assignments
        .map(
          (assignment) =>
            `<option value="${escapeHtml(assignment.id)}">${escapeHtml(assignment.employeeName)} · ${escapeHtml(assignment.templateName)} · ${escapeHtml(formatAssignmentTime(assignment))}</option>`,
        )
        .join("") ||
      '<option value="">No hay turnos compatibles este día</option>';
  } catch (error) {
    targetSelect.innerHTML =
      '<option value="">No se pudieron cargar opciones</option>';
    getElement("#swapRequestMessage").textContent = error.message;
  }
}
async function renderSwapRequests() {
  const requestBody = getElement("#swapRequestsBody");
  if (!requestBody) return;
  try {
    const response = await api("/api/swap-requests");
    swapRequests = response.swapRequests || [];
    requestBody.innerHTML =
      swapRequests
        .map((swapRequest) => {
          const firstAssignment = swapRequest.firstAssignment;
          const secondAssignment = swapRequest.secondAssignment;
          const shiftSummary =
            firstAssignment && secondAssignment
              ? `${firstAssignment.employeeName} · ${firstAssignment.templateName} ⇄ ${secondAssignment.employeeName} · ${secondAssignment.templateName} · ${formatDate(firstAssignment.date)}`
              : "Turno modificado o no disponible";
          const canReview =
            currentUser.role === "ADMIN" && swapRequest.status === "PENDIENTE";
          return `<tr><td class="admin-only">${escapeHtml(swapRequest.requesterName || "—")}</td><td>${escapeHtml(shiftSummary)}</td><td>${escapeHtml(swapRequest.reason || "—")}</td><td>${escapeHtml(swapRequest.createdAt ? new Date(swapRequest.createdAt).toLocaleDateString("es-CO") : "—")}</td><td><span class="badge ${swapRequest.status === "APROBADA" ? "PUBLICADO" : swapRequest.status === "PENDIENTE" ? "BORRADOR" : "CANCELADO"}">${escapeHtml(swapRequest.status)}</span></td><td class="admin-only">${canReview ? `<div class="row-actions"><button class="mini-btn" data-review-swap="${escapeHtml(swapRequest.id)}" data-status="APROBADA">Aprobar</button><button class="mini-btn danger" data-review-swap="${escapeHtml(swapRequest.id)}" data-status="RECHAZADA">Rechazar</button></div>` : "—"}</td></tr>`;
        })
        .join("") ||
      '<tr><td colspan="6" class="empty">No hay solicitudes de intercambio.</td></tr>';
    getElements("#swapRequestsBody .admin-only").forEach((cell) =>
      cell.classList.toggle("hidden", currentUser.role !== "ADMIN"),
    );
    const ownSelect = getElement("#swapRequestOwn");
    if (ownSelect && currentUser.role !== "ADMIN") {
      const currentSelection = ownSelect.value;
      const ownAssignments = assignments.filter(
        (assignment) =>
          assignment.employeeId === currentUser.employeeId &&
          assignment.status === "PUBLICADO" &&
          assignment.date >= toISODate(new Date()),
      );
      ownSelect.innerHTML =
        '<option value="">Selecciona un turno publicado</option>' +
        ownAssignments
          .map(
            (assignment) =>
              `<option value="${escapeHtml(assignment.id)}">${escapeHtml(formatDate(assignment.date))} · ${escapeHtml(assignment.templateName)} · ${escapeHtml(formatAssignmentTime(assignment))}</option>`,
          )
          .join("");
      if (
        ownAssignments.some((assignment) => assignment.id === currentSelection)
      )
        ownSelect.value = currentSelection;
      await loadSwapTargets();
    }
  } catch (error) {
    requestBody.innerHTML = `<tr><td colspan="6" class="empty">${escapeHtml(error.message)}</td></tr>`;
  }
}
async function reviewSwapRequest(swapRequestId, status) {
  try {
    await api(`/api/swap-requests/${encodeURIComponent(swapRequestId)}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    });
    await refreshAfterReviewAction();
    showToast(
      status === "APROBADA" ? "Intercambio aprobado." : "Solicitud rechazada.",
    );
  } catch (error) {
    showToast(error.message, true);
  }
}
const NOTIFICATION_LABELS = {
  PLANNING_PUBLISHED: "Planeación publicada",
  PLANNING_DELETED: "Planeación eliminada",
  PLANNING_RESTORED: "Planeación restaurada",
  ABSENCE_REQUEST: "Solicitud de ausencia",
  ABSENCE_CANCELLED: "Ausencia cancelada",
  ABSENCE_REVIEWED: "Revisión de ausencia",
  REPLACEMENT_SUGGESTION: "Sugerencias de reemplazo",
  ABSENCE_APROBADA: "Ausencia aprobada",
  ABSENCE_RECHAZADA: "Ausencia rechazada",
  SWAP_REQUEST: "Solicitud de intercambio",
  SWAP_APROBADA: "Intercambio aprobado",
  SWAP_RECHAZADA: "Intercambio rechazado",
  SWAP_REVIEWED: "Revisión de intercambio",
  ASSIGNMENT_CONFIRMED: "Turno confirmado",
  PLANNING_GENERATED: "Planeación generada",
  USER_CREATED: "Usuario creado",
  PASSWORD_RESET: "Recuperación de contraseña",
  ASSIGNMENT_CHANGED: "Cambio de turno",
};
function notificationDeliveryLabel(delivery = {}) {
  return (
    {
      PENDIENTE: "Pendiente",
      ENVIADA: "Enviada",
      PARCIAL: "Parcial",
      FALLIDA: "Fallida",
      OMITIDA: "Omitida",
    }[delivery.status] ||
    delivery.status ||
    "Sin registro"
  );
}
function renderNotificationCard(notification, options = {}) {
  const delivery = notification.delivery || {};
  const label = NOTIFICATION_LABELS[notification.type] || notification.type || "Aviso";
  const openButton =
    options.showOpen && notification.relatedId
      ? `<button class="mini-btn" data-open-notification="${escapeHtml(notification.id)}">Abrir</button>`
      : "";
  const readButton =
    options.showRead && !notification.readAt
      ? `<button class="mini-btn" data-mark-notification-read="${escapeHtml(notification.id)}">Marcar leída</button>`
      : "";
  const retryButton =
    currentUser?.role === "ADMIN" &&
    ["FALLIDA", "PARCIAL", "OMITIDA"].includes(delivery.status)
      ? `<button class="mini-btn" data-retry-notification="${escapeHtml(notification.id)}">Reintentar</button>`
      : "";
  const actions = [openButton, readButton, retryButton].filter(Boolean).join("");
  return `<article class="notification-item ${notification.readAt ? "" : "unread"}"><b>${escapeHtml(label)}</b><p>${escapeHtml(notification.message)}</p><small>${escapeHtml(notification.createdAt ? new Date(notification.createdAt).toLocaleString("es-CO") : "")} · Entrega: ${escapeHtml(notificationDeliveryLabel(delivery))}${delivery.channels?.length ? ` (${escapeHtml(delivery.channels.join(", "))})` : ""}</small>${delivery.error ? `<small>${escapeHtml(delivery.error)}</small>` : ""}${actions ? `<div class="row-actions">${actions}</div>` : ""}</article>`;
}
function filterNotifications(items) {
  const type = getElement("#notificationsPageType")?.value || "";
  const status = getElement("#notificationsPageStatus")?.value || "ALL";
  const search = (getElement("#notificationsPageSearch")?.value || "")
    .toLowerCase()
    .trim();
  return items.filter((notification) => {
    if (
      type &&
      !String(notification.type || "")
        .toLowerCase()
        .startsWith(type.toLowerCase())
    )
      return false;
    if (status === "UNREAD" && notification.readAt) return false;
    if (status === "READ" && !notification.readAt) return false;
    if (
      status === "FAILED" &&
      !["FALLIDA", "PARCIAL", "OMITIDA"].includes(
        notification.delivery?.status,
      )
    )
      return false;
    if (
      search &&
      !`${notification.message || ""} ${notification.type || ""}`
        .toLowerCase()
        .includes(search)
    )
      return false;
    return true;
  });
}
async function refreshNotifications() {
  const response = await api("/api/notifications");
  renderNotifications(response.notifications);
}
async function refreshAllNotifications() {
  await refreshNotifications();
  if (activePage === "notifications") await loadNotificationsPage();
}
function renderNotifications(items, options = {}) {
  notifications = items || [];
  updateNavBadges();
  const unreadCount = notifications.filter(
    (notification) => !notification.readAt,
  ).length;
  const countElement = getElement(options.countSelector || "#notificationCount");
  if (countElement) {
    countElement.textContent = unreadCount > 99 ? "99+" : String(unreadCount);
    countElement.classList.toggle("hidden", unreadCount === 0);
  }
  const visible = options.applyFilters
    ? filterNotifications(notifications)
    : notifications;
  const listElement = getElement(options.listSelector || "#notificationsList");
  if (listElement) {
    listElement.innerHTML =
      visible
        .map((notification) => renderNotificationCard(notification, options))
        .join("") || '<p class="empty">No hay notificaciones para los filtros seleccionados.</p>';
  }
  if (options.applyFilters) {
    const pageCount = getElement("#notificationsPageCount");
    if (pageCount)
      pageCount.textContent = `${countLabel(visible.length, "notificación", "notificaciones")} · ${countLabel(unreadCount, "sin leer", "sin leer")}.`;
  }
}
async function loadNotificationsPage() {
  const list = getElement("#notificationsPageList");
  if (!list) return;
  list.innerHTML = '<p class="empty">Cargando notificaciones…</p>';
  try {
    const response = await api("/api/notifications");
    renderNotifications(response.notifications, {
      listSelector: "#notificationsPageList",
      countSelector: "#notificationCount",
      applyFilters: true,
      showOpen: true,
      showRead: true,
    });
  } catch (error) {
    list.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`;
    showToast(error.message, true);
  }
}
function openNotificationTarget(notification) {
  const type = String(notification?.type || "");
  if (type.startsWith("ABSENCE") || type === "REPLACEMENT_SUGGESTION") {
    setPage(currentUser?.role === "ADMIN" ? "review" : "availability");
    return;
  }
  if (type.startsWith("SWAP")) {
    setPage("swaps");
    return;
  }
  if (type.startsWith("PLANNING") || type.startsWith("ASSIGNMENT")) {
    setPage("schedule");
    return;
  }
  if (type === "USER_CREATED") {
    setPage(currentUser?.role === "ADMIN" ? "users" : "notifications");
    return;
  }
  setPage("notifications");
}
async function renderGeoVictoriaStatus() {
  const statusElement = getElement("#geovictoriaStatus");
  if (!statusElement) return;
  const from = getElement("#reportFrom")?.value;
  const to = getElement("#reportTo")?.value;
  if (!from || !to) return;
  try {
    const { readiness } = await api(
      `/api/reports/geovictoria?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    );
    const issues = [];
    if (!readiness.costCenterConfigured)
      issues.push(
        "No hay un ID de centro de costo global configurado. Defínelo por colaborador o en Configuración.",
      );
    if (readiness.employeesWithoutDocument.length)
      issues.push(
        `${readiness.employeesWithoutDocument.length} colaborador(es) sin RUT/documento: ${readiness.employeesWithoutDocument.slice(0, 8).join(", ")}${readiness.employeesWithoutDocument.length > 8 ? "…" : ""}.`,
      );
    if (readiness.missingShiftId)
      issues.push(
        `${readiness.missingShiftId} turno(s) no tienen ID de GeoVictoria para el día de la semana correspondiente. Revisa Configuración → Horarios e IDs.`,
      );
    if (readiness.employeesWithoutAssignments.length)
      issues.push(
        `${readiness.employeesWithoutAssignments.length} colaborador(es) activos sin turnos en el período: ${readiness.employeesWithoutAssignments.slice(0, 8).join(", ")}${readiness.employeesWithoutAssignments.length > 8 ? "…" : ""}.`,
      );
    if (readiness.approvedAbsences)
      issues.push(
        `${readiness.approvedAbsences} ausencia(s) aprobadas en el período. La carga de turnos no las incluye: regístralas en GeoVictoria por el módulo de incidencias o ausencias.`,
      );
    const incidents = readiness.incidents || [];
    statusElement.innerHTML = `
      <div class="report-mini-stats">
        <div><b>${readiness.exportable}</b><span>filas exportables</span></div>
        <div><b>${readiness.totalAssignments}</b><span>turnos en el período</span></div>
        <div><b>${readiness.employees}</b><span>colaboradores activos</span></div>
        <div><b>${readiness.approvedAbsences}</b><span>ausencias aprobadas</span></div>
        <div><b>${readiness.restShiftConfigured ? "Sí" : "No"}</b><span>turno de descanso</span></div>
      </div>
      ${
        issues.length
          ? `<div class="warning-box"><b>Revisa antes de cargar en GeoVictoria</b><ul class="result-list">${issues.map((issue) => `<li>${escapeHtml(issue)}</li>`).join("")}</ul></div>`
          : '<div class="info-box"><b>Listo para exportar</b><p>Los turnos del período tienen RUT e ID de turno configurados.</p></div>'
      }
      ${
        incidents.length
          ? `<details class="geo-incidents"><summary>Incidencias detectadas (${incidents.length})</summary><ul class="result-list">${incidents.map((incident) => `<li>${escapeHtml(incident)}</li>`).join("")}</ul></details>`
          : ""
      }`;
  } catch (error) {
    statusElement.innerHTML = `<div class="warning-box">${escapeHtml(error.message)}</div>`;
  }
}
function exportGeoVictoria(kind, filename) {
  const from = getElement("#reportFrom")?.value;
  const to = getElement("#reportTo")?.value;
  if (!from || !to) {
    showToast("Selecciona el período a exportar.", true);
    return;
  }
  downloadExport(
    `/api/export/geovictoria/${kind}.xlsx?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    filename,
  );
}
async function openSwap(assignmentId) {
  await loadCore();
  const firstAssignment = assignments.find(
    (assignment) => assignment.id === assignmentId,
  );
  if (!firstAssignment) return;
  const candidates = assignments.filter(
    (assignment) =>
      assignment.id !== firstAssignment.id &&
      assignment.date === firstAssignment.date &&
      assignment.status !== "CANCELADO" &&
      assignment.employeeId !== firstAssignment.employeeId,
  );
  if (!candidates.length) {
    showToast(
      "No hay otro turno el mismo día para intercambiar. Usa Editar para moverlo a otra fecha.",
      true,
    );
    return;
  }
  getElement("#swapForm [name=firstAssignmentId]").value = firstAssignment.id;
  getElement("#swapSummary").innerHTML =
    `<b>${escapeHtml(firstAssignment.employeeName)}</b> · ${escapeHtml(firstAssignment.templateName)} · ${escapeHtml(formatDate(firstAssignment.date))} · ${escapeHtml(formatAssignmentTime(firstAssignment))}`;
  getElement("#swapTarget").innerHTML = candidates
    .map(
      (assignment) =>
        `<option value="${assignment.id}">${escapeHtml(assignment.employeeName)} · ${escapeHtml(assignment.templateName)} · ${escapeHtml(formatAssignmentTime(assignment))}</option>`,
    )
    .join("");
  getElement("#swapForm [name=reason]").value = "";
  getElement("#swapForm [name=confirmProtected]").checked = false;
  getElement("#swapMessage").textContent = "";
  getElement("#swapDialog").showModal();
}
function renderEmployeeExcludedShiftOptions(selectedIds = []) {
  const container = getElement("#employeeExcludedShifts");
  if (!container) return;
  const selected = new Set(Array.isArray(selectedIds) ? selectedIds : []);
  container.innerHTML =
    templates
      .map(
        (template) =>
          `<label class="check-label" style="align-items:flex-start; gap:8px"><input type="checkbox" name="excludedTemplateIds" value="${escapeHtml(template.id)}" ${selected.has(template.id) ? "checked" : ""} /><span><b style="display:block; font-size:12px">${escapeHtml(template.name)}</b><small class="muted">${escapeHtml(templateScheduleSummary(template))}</small></span></label>`,
      )
      .join("") || '<p class="muted">No hay turnos configurados.</p>';
}

function openEmployeeEdit(employeeId) {
  const employee = employees.find(
    (savedEmployee) => savedEmployee.id === employeeId,
  );
  if (!employee) return;
  getElement("#employeeForm [name=id]").value = employee.id;
  getElement("#employeeForm [name=name]").value = employee.name || "";
  getElement("#employeeForm [name=firstName]").value = employee.firstName || "";
  getElement("#employeeForm [name=lastName]").value = employee.lastName || "";
  getElement("#employeeForm [name=document]").value = employee.document || "";
  getElement("#employeeForm [name=email]").value = employee.email || "";
  getElement("#employeeForm [name=phone]").value = employee.phone || "";
  getElement("#employeeForm [name=area]").value = employee.area || "";
  getElement("#employeeForm [name=position]").value =
    employee.position || "Colaborador";
  getElement("#employeeForm [name=costCenterId]").value =
    employee.costCenterId || "";
  renderEmployeeExcludedShiftOptions(employee.excludedTemplateIds || []);
  getElement("#employeeForm [name=vacationDaysPerYear]").value =
    employee.vacationDaysPerYear ?? 15;
  getElement("#employeeForm [name=vacationDaysAdjustment]").value =
    employee.vacationDaysAdjustment ?? 0;
  getElement("#employeeDialogTitle").textContent = "Editar colaborador";
  getElement("#employeeSubmitBtn").textContent = "Guardar cambios";
  getElement("#employeeMessage").textContent = "";
  getElement("#employeeDialog").showModal();
}
function openUserEdit(userId) {
  const user = users.find((savedUser) => savedUser.id === userId);
  if (!user) return;
  getElement("#userForm [name=id]").value = user.id;
  getElement("#userForm [name=name]").value = user.name || "";
  getElement("#userForm [name=username]").value = user.username || "";
  getElement("#userForm [name=username]").readOnly = false;
  getElement("#userForm [name=email]").value = user.email || "";
  getElement("#userForm [name=phone]").value = user.phone || "";
  getElement("#userForm [name=role]").value = user.role;
  getElement("#userForm [name=active]").checked = user.active !== false;
  getElement("#userForm [name=password]").value = "";
  getElement("#userForm [name=password]").required = false;
  getElement("#userForm [name=password]").placeholder =
    "Dejar vacío para conservar la actual";
  getElement("#userEmployee").innerHTML = employees
    .filter((employee) => employee.active)
    .map(
      (employee) =>
        `<option value="${employee.id}" ${employee.id === user.employeeId ? "selected" : ""}>${escapeHtml(employee.name)}</option>`,
    )
    .join("");
  getElement("#userEmployeeWrap").classList.toggle(
    "hidden",
    user.role === "ADMIN",
  );
  getElement("#userDialogTitle").textContent = "Editar usuario";
  getElement("#userSubmitBtn").textContent = "Guardar cambios";
  getElement("#userMessage").textContent = "";
  getElement("#userDialog").showModal();
}
getElement("#loginForm").addEventListener("submit", async (submitEvent) => {
  submitEvent.preventDefault();
  const credentials = Object.fromEntries(new FormData(submitEvent.target));
  getElement("#loginError").textContent = "";
  const submitButton = submitEvent.target.querySelector("button[type=submit]");
  setLoading(submitButton, true, "Ingresando…");
  try {
    const loginResponse = await api("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(credentials),
    });
    token = loginResponse.token;
    localStorage.setItem("gt_token", token);
    currentUser = loginResponse.user;
    await loadCore();
    showApp();
  } catch (err) {
    getElement("#loginError").textContent = err.message;
  } finally {
    setLoading(submitButton, false);
  }
});
getElement("#logoutBtn").addEventListener("click", logout);

let passwordResetStep = 1;
let passwordResetIdentifier = "";
function openPasswordResetDialog({ identifier = "", code = "" } = {}) {
  const normalizedIdentifier = String(identifier || "").trim();
  const normalizedCode = String(code || "").replace(/\D/g, "").slice(0, 6);
  passwordResetStep = normalizedIdentifier ? 2 : 1;
  passwordResetIdentifier = normalizedIdentifier;
  const form = getElement("#passwordResetForm");
  form.reset();
  const identifierInput = form.querySelector("[name=identifier]");
  const codeInput = form.querySelector("[name=code]");
  const newPasswordInput = form.querySelector("[name=newPassword]");
  identifierInput.required = !normalizedIdentifier;
  getElement("#passwordResetMessage").textContent = "";
  getElement("#passwordResetSubmitBtn").disabled = false;
  if (normalizedIdentifier) {
    identifierInput.value = normalizedIdentifier;
    getElement("#passwordResetIdentifierWrap").classList.add("hidden");
    getElement("#passwordResetCodeFields").classList.remove("hidden");
    getElement("#passwordResetDestination").textContent =
      "Ingresa el código de 6 dígitos que recibiste por correo y define tu nueva contraseña.";
    getElement("#passwordResetHelp").textContent =
      "Completa el código recibido y tu nueva contraseña.";
    getElement("#passwordResetSubmitBtn").textContent = "Cambiar contraseña";
    codeInput.value = normalizedCode;
    (normalizedCode ? newPasswordInput : codeInput).focus();
  } else {
    getElement("#passwordResetIdentifierWrap").classList.remove("hidden");
    getElement("#passwordResetCodeFields").classList.add("hidden");
    getElement("#passwordResetHelp").textContent =
      "Escribe tu usuario, correo o celular registrado. Enviaremos un código de 6 dígitos al contacto que tengas registrado.";
    getElement("#passwordResetDestination").textContent = "";
    getElement("#passwordResetSubmitBtn").textContent = "Enviar código";
    identifierInput.focus();
  }
  getElement("#passwordResetDialog").showModal();
}
getElement("#forgotPasswordBtn").addEventListener("click", openPasswordResetDialog);
getElement("#closePasswordResetBtn").addEventListener("click", () => {
  getElement("#passwordResetDialog").close();
});
getElement("#passwordResetCancelBtn").addEventListener("click", () => {
  getElement("#passwordResetDialog").close();
});
getElement("#passwordResetForm").addEventListener(
  "submit",
  async (submitEvent) => {
    submitEvent.preventDefault();
    const form = submitEvent.target;
    const messageElement = getElement("#passwordResetMessage");
    const submitButton = getElement("#passwordResetSubmitBtn");
    const formData = Object.fromEntries(new FormData(form));
    messageElement.textContent = "";
    try {
      if (passwordResetStep === 1) {
        const identifier = String(formData.identifier || "").trim();
        if (!identifier) {
          messageElement.textContent =
            "Escribe tu usuario, correo o celular.";
          return;
        }
        submitButton.disabled = true;
        submitButton.textContent = "Enviando...";
        // Enviar sin token de autorización (es endpoint público de recovery)
        const result = await api("/api/auth/password-reset/request", {
          method: "POST",
          headers: {},
          body: JSON.stringify({ identifier }),
        });
        passwordResetIdentifier = identifier;
        passwordResetStep = 2;
        getElement("#passwordResetIdentifierWrap").classList.add("hidden");
        form.querySelector("[name=identifier]").required = false;
        getElement("#passwordResetCodeFields").classList.remove("hidden");
        getElement("#passwordResetDestination").textContent = result.devMode
          ? result.message ||
            "Modo desarrollo: el código se escribió en la consola del servidor."
          : result.destination
            ? `Código enviado a ${result.destination} (${result.channel === "EMAIL" ? "correo" : "celular"}). ${result.message || ""}`.trim()
            : result.message || "";
        getElement("#passwordResetHelp").textContent = result.devMode
          ? "No se pudo enviar el código; usa el código de la consola del servidor."
          : "Revisa el código recibido e ingresa tu nueva contraseña.";
        submitButton.textContent = "Cambiar contraseña";
        form.querySelector("[name=code]").focus();
      } else {
        const code = String(formData.code || "").replace(/\D/g, "");
        const newPassword = String(formData.newPassword || "");
        const confirmPassword = String(formData.confirmPassword || "");
        if (!/^\d{6}$/.test(code)) {
          messageElement.textContent = "El código debe tener 6 dígitos.";
          return;
        }
        if (newPassword.length < 8) {
          messageElement.textContent =
            "La nueva contraseña debe tener al menos 8 caracteres.";
          return;
        }
        if (newPassword !== confirmPassword) {
          messageElement.textContent = "Las contraseñas no coinciden.";
          return;
        }
        submitButton.disabled = true;
        submitButton.textContent = "Guardando...";
        // Enviar sin token de autorización (es endpoint público de recovery)
        const result = await api("/api/auth/password-reset/confirm", {
          method: "POST",
          headers: {},
          body: JSON.stringify({
            identifier: passwordResetIdentifier,
            code,
            newPassword,
          }),
        });
        getElement("#passwordResetDialog").close();
        getElement("#loginError").textContent = "";
        showToast(result.message || "Contraseña actualizada.");
        getElement("#loginForm").reset();
        getElement("#loginForm [name=username]").focus();
      }
    } catch (error) {
      messageElement.textContent = error.message;
    } finally {
      submitButton.disabled = false;
      submitButton.textContent =
        passwordResetStep === 1 ? "Enviar código" : "Cambiar contraseña";
    }
  },
);
getElements(".theme-toggle").forEach((button) =>
  button.addEventListener("click", () => {
    const theme =
      document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    localStorage.setItem(themeKey, theme);
    applyTheme(theme);
  }),
);
getElement("#navigation").addEventListener("click", (clickEvent) => {
  const navigationButton = clickEvent.target.closest("[data-page]");
  if (navigationButton) setPage(navigationButton.dataset.page);
});
document.addEventListener("click", async (clickEvent) => {
  const navigationTarget = clickEvent.target.closest("[data-goto]");
  if (navigationTarget) setPage(navigationTarget.dataset.goto);
  const assignDateButton = clickEvent.target.closest("[data-assign-date]");
  if (assignDateButton)
    openAssignmentForDate(assignDateButton.dataset.assignDate);
  const editButton = clickEvent.target.closest("[data-edit]");
  if (editButton) openEdit(editButton.dataset.edit);
  const swapButton = clickEvent.target.closest("[data-swap]");
  if (swapButton) openSwap(swapButton.dataset.swap);
  const confirmAssignmentButton = clickEvent.target.closest(
    "[data-confirm-assignment]",
  );
  if (confirmAssignmentButton)
    updateAssignment(confirmAssignmentButton.dataset.confirmAssignment, {
      status: "CONFIRMADO",
      confirmProtected: true,
      reason: "Confirmación manual del turno publicado",
    });
  const unconfirmAssignmentButton = clickEvent.target.closest(
    "[data-unconfirm-assignment]",
  );
  if (unconfirmAssignmentButton)
    updateAssignment(unconfirmAssignmentButton.dataset.unconfirmAssignment, {
      status: "PUBLICADO",
      confirmProtected: true,
      reason: "Desconfirmación manual del turno",
    });
  const auditAssignmentButton = clickEvent.target.closest(
    "[data-audit-assignment]",
  );
  if (auditAssignmentButton)
    openAuditForAssignment(auditAssignmentButton.dataset.auditAssignment);
  const retryNotificationButton = clickEvent.target.closest(
    "[data-retry-notification]",
  );
  if (retryNotificationButton) {
    try {
      await api(
        `/api/notifications/${encodeURIComponent(retryNotificationButton.dataset.retryNotification)}/retry`,
        { method: "POST" },
      );
      await refreshAllNotifications();
      showToast("Notificación reenviada.");
    } catch (error) {
      showToast(error.message, true);
    }
  }
  const markNotificationReadButton = clickEvent.target.closest(
    "[data-mark-notification-read]",
  );
  if (markNotificationReadButton) {
    try {
      await api("/api/notifications/read", {
        method: "POST",
        body: JSON.stringify({
          ids: [markNotificationReadButton.dataset.markNotificationRead],
        }),
      });
      await refreshAllNotifications();
      showToast("Notificación marcada como leída.");
    } catch (error) {
      showToast(error.message, true);
    }
  }
  const openNotificationButton = clickEvent.target.closest(
    "[data-open-notification]",
  );
  if (openNotificationButton) {
    const notification = notifications.find(
      (item) => item.id === openNotificationButton.dataset.openNotification,
    );
    if (notification) openNotificationTarget(notification);
  }
  const cancelAssignmentButton = clickEvent.target.closest(
    "[data-cancel-assignment]",
  );
  if (cancelAssignmentButton)
    cancelAssignment(cancelAssignmentButton.dataset.cancelAssignment);
  const lockButton = clickEvent.target.closest("[data-lock]");
  if (lockButton)
    updateAssignment(lockButton.dataset.lock, { status: "BLOQUEADO" });
  const unlockButton = clickEvent.target.closest("[data-unlock]");
  if (unlockButton)
    updateAssignment(unlockButton.dataset.unlock, {
      status: "PUBLICADO",
      confirmProtected: true,
      reason: "Desbloqueo manual",
    });
  const editEmployeeButton = clickEvent.target.closest("[data-edit-employee]");
  if (editEmployeeButton)
    openEmployeeEdit(editEmployeeButton.dataset.editEmployee);
  const employeeToggleButton = clickEvent.target.closest(
    "[data-toggle-employee]",
  );
  if (employeeToggleButton)
    toggleEmployee(
      employeeToggleButton.dataset.toggleEmployee,
      employeeToggleButton.dataset.active === "true",
    );
  const employeeDeleteButton = clickEvent.target.closest(
    "[data-delete-employee]",
  );
  if (employeeDeleteButton)
    deleteEmployee(employeeDeleteButton.dataset.deleteEmployee);
  const exportEmployeeButton = clickEvent.target.closest(
    "[data-export-employee]",
  );
  if (exportEmployeeButton)
    downloadExport(
      `/api/export/employee/${exportEmployeeButton.dataset.exportEmployee}.xlsx`,
      "colaborador.xlsx",
    );
  const editUserButton = clickEvent.target.closest("[data-edit-user]");
  if (editUserButton) openUserEdit(editUserButton.dataset.editUser);
  const userToggleButton = clickEvent.target.closest("[data-toggle-user]");
  if (userToggleButton)
    toggleUser(
      userToggleButton.dataset.toggleUser,
      userToggleButton.dataset.active === "true",
    );
  const userDeleteButton = clickEvent.target.closest("[data-delete-user]");
  if (userDeleteButton)
    deleteUser(
      userDeleteButton.dataset.deleteUser,
      userDeleteButton.dataset.userName,
    );
  const approveAvailabilityButton = clickEvent.target.closest(
    "[data-availability-approve]",
  );
  if (approveAvailabilityButton)
    reviewAvailabilityRequest(
      approveAvailabilityButton.dataset.availabilityApprove,
      "APROBADA",
    );
  const rejectAvailabilityButton = clickEvent.target.closest(
    "[data-availability-reject]",
  );
  if (rejectAvailabilityButton)
    reviewAvailabilityRequest(
      rejectAvailabilityButton.dataset.availabilityReject,
      "RECHAZADA",
    );
  const cancelAvailabilityButton = clickEvent.target.closest(
    "[data-availability-cancel]",
  );
  if (cancelAvailabilityButton)
    cancelAvailability(cancelAvailabilityButton.dataset.availabilityCancel);
  const applyReplacementButton = clickEvent.target.closest(
    "[data-apply-replacement]",
  );
  if (applyReplacementButton)
    applyReplacementSuggestion(applyReplacementButton.dataset.applyReplacement);
  const discardReplacementButton = clickEvent.target.closest(
    "[data-discard-replacement]",
  );
  if (discardReplacementButton)
    discardReplacementSuggestion(
      discardReplacementButton.dataset.discardReplacement,
    );
  const restoreSnapshotButton = clickEvent.target.closest(
    "[data-restore-snapshot]",
  );
  if (restoreSnapshotButton)
    restorePlanningSnapshot(restoreSnapshotButton.dataset.restoreSnapshot);
  const reviewSwapButton = clickEvent.target.closest("[data-review-swap]");
  if (reviewSwapButton)
    reviewSwapRequest(
      reviewSwapButton.dataset.reviewSwap,
      reviewSwapButton.dataset.status,
    );
  const publishRunButton = clickEvent.target.closest("[data-publish-run]");
  if (publishRunButton) publishPlanningRun(publishRunButton.dataset.publishRun);
  const unpublishRunButton = clickEvent.target.closest("[data-unpublish-run]");
  if (unpublishRunButton)
    unpublishPlanningRun(unpublishRunButton.dataset.unpublishRun);
  const deleteRunButton = clickEvent.target.closest("[data-delete-run]");
  if (deleteRunButton) deletePlanningRun(deleteRunButton.dataset.deleteRun);
  const viewRunButton = clickEvent.target.closest("[data-view-run]");
  if (viewRunButton) viewPlanningRun(viewRunButton.dataset.viewRun);
});
getElement("#leaveBalanceYear")?.addEventListener(
  "change",
  renderLeaveBalances,
);
getElement("#swapRequestOwn")?.addEventListener("change", loadSwapTargets);
getElement("#swapRequestForm")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const swapForm = event.currentTarget;
  const request = Object.fromEntries(new FormData(swapForm));
  if (!request.firstAssignmentId || !request.secondAssignmentId) {
    getElement("#swapRequestMessage").textContent =
      "Selecciona ambos turnos para continuar.";
    return;
  }
  try {
    await api("/api/swap-requests", {
      method: "POST",
      body: JSON.stringify(request),
    });
    swapForm.reset();
    getElement("#swapRequestMessage").textContent =
      "Solicitud enviada para revisión administrativa.";
    await loadCore();
    await renderSwapRequests();
    showToast("Solicitud de intercambio enviada.");
  } catch (error) {
    getElement("#swapRequestMessage").textContent = error.message;
    showToast(error.message, true);
  }
});
getElement("#notificationsBtn")?.addEventListener("click", async () => {
  getElement("#notificationsDialog").showModal();
  try {
    await refreshNotifications();
  } catch (error) {
    showToast(error.message, true);
  }
});
getElement("#closeNotificationsBtn")?.addEventListener("click", () =>
  getElement("#notificationsDialog").close(),
);
getElement("#markNotificationsReadBtn")?.addEventListener("click", async () => {
  try {
    await api("/api/notifications/read", {
      method: "POST",
      body: JSON.stringify({}),
    });
    await refreshAllNotifications();
    showToast("Notificaciones marcadas como leídas.");
  } catch (error) {
    showToast(error.message, true);
  }
});
const HELP_SECTIONS = {
  admin: [
    {
      title: "1. Prepara el personal",
      body: "En Colaboradores registra a tu equipo (nombre, documento, correo) y marca el estado de cada uno.",
    },
    {
      title: "2. Revisa los turnos",
      body: "En Configuración define la cobertura diaria (1 noche, 2 tarde, resto en mañana) y los límites de descanso.",
    },
    {
      title: "3. Genera la planeación",
      body: "En Generar turnos elige el rango de fechas y pulsa “Generar turnos”. Nada se publica solo.",
    },
    {
      title: "4. Publica",
      body: "En Planeación revisa la matriz y pulsa “Publicar borradores” para que los colaboradores los vean.",
    },
    {
      title: "5. Ausencias",
      body: "En Ausencias y permisos aprueba o rechaza solicitudes. Se crean sugerencias de reemplazo para tu revisión; no se publican turnos automáticamente.",
    },
    {
      title: "Consejos",
      body: "Haz clic en cualquier turno de la matriz para editarlo. Usa “Hoy” para volver al día actual. El botón ? de arriba abre esta guía en cualquier página.",
    },
  ],
  viewer: [
    {
      title: "1. Consulta tus turnos",
      body: "En Mi horario consultas tus turnos publicados: mañana, tarde o noche.",
    },
    {
      title: "2. Solicita ausencias",
      body: "En Ausencias y permisos envía vacaciones, permisos o incapacidades. Quedan pendientes hasta la aprobación.",
    },
    {
      title: "3. Intercambia turnos",
      body: "En Intercambios puedes proponer un cambio con otro turno del mismo día. Un administrador lo aprueba.",
    },
    {
      title: "Consejos",
      body: "Desde el Resumen tienes accesos rápidos a lo más importante. El botón ? de arriba abre esta guía en cualquier página.",
    },
  ],
};
function openHelpDialog() {
  const isAdmin = currentUser?.role === "ADMIN";
  const sections = HELP_SECTIONS[isAdmin ? "admin" : "viewer"];
  const currentPageTip = PAGE_SUBTITLES[activePage];
  getElement("#helpContent").innerHTML = `
    <p class="muted">Flujo recomendado para usar el aplicativo:</p>
    ${sections
      .map(
        (section) =>
          `<div class="help-step"><b>${escapeHtml(section.title)}</b><p>${escapeHtml(section.body)}</p></div>`,
      )
      .join("")}
    ${
      currentPageTip
        ? `<div class="info-box"><b>Estás en: ${escapeHtml(PAGE_TITLES[activePage] || activePage)}</b><p>${escapeHtml(currentPageTip)}</p></div>`
        : ""
    }`;
  getElement("#helpDialog").showModal();
}
getElement("#helpBtn")?.addEventListener("click", openHelpDialog);
getElement("#closeHelpBtn")?.addEventListener("click", () =>
  getElement("#helpDialog").close(),
);
getElement("#helpDialog")?.addEventListener("click", (clickEvent) => {
  if (clickEvent.target === clickEvent.currentTarget)
    clickEvent.currentTarget.close();
});
if (getElement("#schedulePreset")) getElement("#schedulePreset").value = "week";
applyPreset("#schedulePreset", "#filterFrom", "#filterTo");
if (!getElement("#filterFrom").value)
  getElement("#filterFrom").value = toISODate(new Date());
if (!getElement("#filterTo").value)
  getElement("#filterTo").value = toISODate(addDays(new Date(), 6));
getElement("#schedulePreset")?.addEventListener("change", async () => {
  if (getElement("#schedulePreset").value === "custom") return;
  applyPreset("#schedulePreset", "#filterFrom", "#filterTo");
  getElement("#filterBtn")?.click();
});
getElement("#scheduleView")?.addEventListener("change", () => renderSchedule());
["#filterFrom", "#filterTo"].forEach((sel) =>
  getElement(sel)?.addEventListener("change", () => {
    const preset = getElement("#schedulePreset");
    if (preset) preset.value = "custom";
    getElement("#filterBtn")?.click();
  }),
);
if (getElement("#mySchedulePreset"))
  getElement("#mySchedulePreset").value = "week";
applyPreset("#mySchedulePreset", "#myScheduleFrom", "#myScheduleTo");
getElement("#mySchedulePreset")?.addEventListener("change", async () => {
  applyPreset("#mySchedulePreset", "#myScheduleFrom", "#myScheduleTo");
  await loadMySchedule();
});
["#myScheduleFrom", "#myScheduleTo"].forEach((selector) =>
  getElement(selector)?.addEventListener("change", loadMySchedule),
);
getElement("#myScheduleFilterBtn")?.addEventListener("click", loadMySchedule);
getElement("#myScheduleExcelBtn")?.addEventListener(
  "click",
  downloadMyScheduleExcel,
);
getElement("#reviewFilterBtn")?.addEventListener("click", loadReviewInbox);
getElement("#reviewRefreshBtn")?.addEventListener("click", loadReviewInbox);
getElement("#notificationsPageFilterBtn")?.addEventListener(
  "click",
  loadNotificationsPage,
);
getElement("#notificationsPageRefreshBtn")?.addEventListener(
  "click",
  loadNotificationsPage,
);
getElement("#filterBtn").addEventListener("click", async (clickEvent) => {
  const from = getElement("#filterFrom").value;
  const to = getElement("#filterTo").value;
  if (!from || !to) return showToast("Selecciona el rango de fechas.", true);
  if (to < from) return showToast("La fecha final debe ser posterior a la inicial.", true);
  const filterButton = clickEvent.currentTarget;
  setLoading(filterButton, true, "Cargando…");
  try {
    const assignmentResponse = await api(
      `/api/assignments?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    );
    scheduleAssignments = assignmentResponse.assignments;
    renderSchedule();
  } catch (error) {
    showToast(error.message, true);
  } finally {
    setLoading(filterButton, false);
  }
});
getElement("#publishBtn").addEventListener("click", async (clickEvent) => {
  if (
    !confirm(
      "¿Publicar todos los turnos que están en borrador? Los colaboradores podrán verlos.",
    )
  )
    return;
  const publishButton = clickEvent.currentTarget;
  setLoading(publishButton, true, "Publicando…");
  try {
    let publishResponse;
    try {
      publishResponse = await api("/api/planning/publish", {
        method: "POST",
        body: "{}",
      });
    } catch (error) {
      const forcedReason = await resolveForcedPublication(
        error,
        "todos los borradores",
      );
      if (!forcedReason) throw error;
      publishResponse = await api("/api/planning/publish", {
        method: "POST",
        body: JSON.stringify({ force: true, reason: forcedReason }),
      });
    }
    showToast(`${publishResponse.published} asignaciones publicadas.`);
    await loadCore();
    renderSchedule();
    await renderGenerationHistory();
  } catch (error) {
    showToast(error.message, true);
  } finally {
    setLoading(publishButton, false);
  }
});
getElement("#addEmployeeBtn").addEventListener("click", () => {
  const employeeForm = getElement("#employeeForm");
  employeeForm.reset();
  getElement("#employeeForm [name=id]").value = "";
  renderEmployeeExcludedShiftOptions([]);
  getElement("#employeeDialogTitle").textContent = "Nuevo colaborador";
  getElement("#employeeSubmitBtn").textContent = "Guardar";
  getElement("#employeeMessage").textContent = "";
  getElement("#employeeDialog").showModal();
});
getElement("#employeeForm").addEventListener("submit", async (submitEvent) => {
  submitEvent.preventDefault();
  const formData = new FormData(submitEvent.target);
  const employeeId = formData.get("id");
  const employeeFormData = Object.fromEntries(formData.entries());
  employeeFormData.excludedTemplateIds = formData.getAll("excludedTemplateIds");
  delete employeeFormData.id;
  try {
    await api(employeeId ? `/api/employees/${employeeId}` : "/api/employees", {
      method: employeeId ? "PATCH" : "POST",
      body: JSON.stringify(employeeFormData),
    });
    getElement("#employeeDialog").close();
    submitEvent.target.reset();
    await loadCore();
    renderEmployees();
    showToast(employeeId ? "Colaborador actualizado." : "Colaborador creado.");
  } catch (err) {
    getElement("#employeeMessage").textContent = err.message;
    showToast(err.message, true);
  }
});
async function toggleEmployee(employeeId, isActive) {
  if (
    isActive &&
    !window.confirm(
      "¿Desactivar este colaborador? Se conservará su historial y no podrá recibir nuevos turnos.",
    )
  )
    return;
  try {
    await api(`/api/employees/${employeeId}`, {
      method: "PATCH",
      body: JSON.stringify({ active: !isActive }),
    });
    await loadCore();
    renderEmployees();
    showToast("Estado actualizado.");
  } catch (error) {
    showToast(error.message, true);
  }
}
async function deleteEmployee(employeeId) {
  const employee = employees.find((item) => item.id === employeeId);
  const employeeName = employee?.name || "este colaborador";
  if (
    !window.confirm(
      `¿Eliminar definitivamente a ${employeeName}? Solo se puede eliminar si no tiene historial ni registros asociados; de lo contrario, puedes desactivarlo.`,
    )
  )
    return;
  try {
    await api(`/api/employees/${employeeId}`, { method: "DELETE" });
    await loadCore();
    renderEmployees();
    showToast("Colaborador eliminado.");
  } catch (error) {
    showToast(error.message, true);
  }
}
async function toggleUser(userId, isActive) {
  try {
    await api(`/api/users/${userId}`, {
      method: "PATCH",
      body: JSON.stringify({ active: !isActive }),
    });
    await renderUsers();
    showToast("Estado del usuario actualizado.");
  } catch (error) {
    showToast(error.message, true);
  }
}
async function deleteUser(userId, userName) {
  if (!confirm(`¿Eliminar permanentemente la cuenta de ${userName}?`)) return;
  try {
    await api(`/api/users/${userId}`, { method: "DELETE" });
    await renderUsers();
    showToast("Usuario eliminado.");
  } catch (error) {
    showToast(error.message, true);
  }
}
async function cancelAssignment(assignmentId) {
  const assignment = assignments.find(
    (savedAssignment) => savedAssignment.id === assignmentId,
  );
  if (!assignment) return;
  if (assignment.protected || assignment.status === "BLOQUEADO") {
    showToast(
      "Desbloquea la asignación antes de cancelarla o edítala confirmando el cambio.",
      true,
    );
    return;
  }
  if (
    !confirm(
      `¿Cancelar el turno ${assignment.templateName} de ${assignment.employeeName} del ${assignment.date}?`,
    )
  )
    return;
  try {
    await api(`/api/assignments/${assignmentId}`, {
      method: "PATCH",
      body: JSON.stringify({
        status: "CANCELADO",
        reason: "Cancelación manual desde planeación",
      }),
    });
    await loadCore();
    renderSchedule();
    showToast("Asignación cancelada.");
  } catch (error) {
    showToast(error.message, true);
  }
}
async function cancelAvailability(availabilityEventId) {
  if (!confirm("¿Cancelar esta solicitud de ausencia?")) return;
  try {
    await api(`/api/availability/${availabilityEventId}`, {
      method: "PATCH",
      body: JSON.stringify({ status: "CANCELADA" }),
    });
    await loadCore();
    renderAvailability();
    if (currentUser?.role === "ADMIN") await loadReplacementSuggestions();
    showToast("Solicitud cancelada.");
  } catch (error) {
    showToast(error.message, true);
  }
}
getElement("#assignmentTemplate")?.addEventListener("change", (event) => {
  renderTemplateDetail(
    "assignmentTemplateDetail",
    event.target.value,
    getElement("#assignmentDate")?.value,
  );
});
getElement("#assignmentDate")?.addEventListener("change", () => {
  renderTemplateDetail(
    "assignmentTemplateDetail",
    getElement("#assignmentTemplate")?.value,
    getElement("#assignmentDate")?.value,
  );
});
getElement("#editTemplate")?.addEventListener("change", (event) => {
  renderTemplateDetail(
    "editTemplateDetail",
    event.target.value,
    getElement("#editForm [name=date]")?.value,
  );
});
getElement("#editForm [name=date]")?.addEventListener("change", () => {
  renderTemplateDetail(
    "editTemplateDetail",
    getElement("#editTemplate")?.value,
    getElement("#editForm [name=date]")?.value,
  );
});
getElement("#assignmentForm").addEventListener(
  "submit",
  async (submitEvent) => {
    submitEvent.preventDefault();
    const submitButton = submitEvent.target.querySelector(
      "button[type=submit]",
    );
    setLoading(submitButton, true, "Guardando…");
    try {
      const assignmentResponse = await api("/api/assignments", {
        method: "POST",
        body: JSON.stringify(
          Object.fromEntries(new FormData(submitEvent.target)),
        ),
      });
      const messageEl = getElement("#assignmentMessage");
      messageEl.textContent = `Asignación guardada: ${assignmentResponse.assignment.templateName} (${assignmentResponse.assignment.date}).`;
      messageEl.style.color = "var(--success)";
      submitEvent.target.reset();
      fillAssignmentForm();
      await loadCore();
    } catch (err) {
      const messageEl = getElement("#assignmentMessage");
      messageEl.textContent = err.message;
      messageEl.style.color = "var(--danger)";
    } finally {
      setLoading(submitButton, false);
    }
  },
);
async function validatePlanningImport() {
  const preview = getElement("#genImportPreview");
  if (!planningImportBase64) {
    if (preview) preview.textContent = "Selecciona una matriz para validarla.";
    return false;
  }
  try {
    if (preview) preview.textContent = "Validando matriz…";
    const data = await api("/api/planning/import-preview", {
      method: "POST",
      body: JSON.stringify({
        workbookBase64: planningImportBase64,
        fileName: planningImportFileName,
      }),
    });
    const errors = data.issues.filter((issue) => issue.severity === "error");
    const warnings = data.issues.filter((issue) => issue.severity === "warning");
    const range = data.sourceRange
      ? `${data.sourceRange.from} a ${data.sourceRange.to}`
      : "sin fechas detectadas";
    const details = [...errors, ...warnings]
      .slice(0, 5)
      .map((issue) => `<li>${escapeHtml(issue.message)}</li>`)
      .join("");
    if (preview)
      preview.innerHTML = `<b>${escapeHtml(data.fileName || "Matriz")}</b> · ${range} · ${data.summary.assignments} turnos · ${data.summary.rests} descansos${errors.length ? ` · <b>${errors.length} errores</b>` : warnings.length ? ` · ${warnings.length} advertencias` : " · sin incidencias"}${details ? `<ul class="result-list">${details}</ul>` : ""}`;
    return errors.length === 0;
  } catch (error) {
    if (preview) preview.textContent = error.message;
    showToast(error.message || "No se pudo validar la matriz.", true);
    return false;
  }
}
getElement("#genImportFile")?.addEventListener("change", async (event) => {
  const file = event.target.files?.[0] || null;
  planningImportBase64 = null;
  planningImportFileName = "";
  const preview = getElement("#genImportPreview");
  if (!file) {
    if (preview) preview.textContent = "";
    return;
  }
  if (file.size > 20 * 1024 * 1024) {
    showToast("El archivo supera el límite de 20 MB.", true);
    event.target.value = "";
    return;
  }
  try {
    planningImportBase64 = await fileToBase64(file);
    planningImportFileName = file.name;
    await validatePlanningImport();
  } catch (error) {
    planningImportBase64 = null;
    planningImportFileName = "";
    if (preview) preview.textContent = "No se pudo leer el archivo.";
    showToast(error.message || "No se pudo leer el archivo.", true);
  }
});
getElement("#validatePlanningImportBtn")?.addEventListener("click", () =>
  validatePlanningImport(),
);
getElement("#generatorForm").addEventListener("submit", async (submitEvent) => {
  submitEvent.preventDefault();
  const startDate = getElement("#genStart").value;
  const genMonthsOption = getElement("#genMonths");
  const selectedMonths = Number(genMonthsOption.options[genMonthsOption.selectedIndex].value);
  // Calcular fecha fin basándose en los meses seleccionados
  // Asumimos mes natural: desde el día actual hasta el mismo día del mes N+1
  const start = new Date(startDate);
  const end = new Date(start);
  end.setMonth(start.getMonth() + selectedMonths);
  end.setDate(Math.min(start.getDate(), end.getDate())); // mantener día del mes
  const endDate = toISODate(end);
  // Validación: el rango debe ser de 1 a 3 meses
  const monthDiff =
    (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
  if (monthDiff < 1 || monthDiff > 3) {
    getElement("#generatorMessage").textContent =
      "Genera desde 1 mes hasta 3 meses a partir de la fecha inicial.";
    return;
  }
  const days =
    (new Date(`${endDate}T12:00:00`) - new Date(`${startDate}T12:00:00`)) /
      86400000 +
    1;
  if (days < 1 || days > 90) {
    getElement("#generatorMessage").textContent =
      "Selecciona un período válido de 1 a 90 días.";
    return;
  }
  const submitBtn = submitEvent.target.querySelector("button[type=submit]");
  const originalText = submitBtn?.textContent;
  try {
    getElement("#generatorMessage").textContent = "Generando borradores…";
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "Generando…";
    }
    const generationBody = { startDate, endDate };
    if (planningImportBase64)
      generationBody.import = {
        workbookBase64: planningImportBase64,
        fileName: planningImportFileName,
      };
    const generationResponse = await api("/api/planning/generate", {
      method: "POST",
      body: JSON.stringify(generationBody),
    });
    getElement("#generatorMessage").textContent = "";
    renderGeneration(generationResponse);
    await loadCore();
    await renderGenerationHistory();
  } catch (err) {
    getElement("#generatorMessage").textContent = err.message;
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = originalText;
    }
  }
});
getElement("#genStart").value = toISODate(new Date());
getElement("#genEnd").value = toISODate(addDays(new Date(), 89));
getElement("#refreshPlanningRunsBtn")?.addEventListener("click", () => {
  renderGenerationHistory();
});
getElement("#settingsForm").addEventListener("submit", async (submitEvent) => {
  submitEvent.preventDefault();
  const weeklySlots = {};
  getElements("#slotSettings input").forEach(
    (slotInput) => (weeklySlots[slotInput.name] = Number(slotInput.value)),
  );
  const surcharges = {
    extraDiurna: Number(getElement("#surchargeExtraDiurna").value) / 100,
    extraNocturna: Number(getElement("#surchargeExtraNocturna").value) / 100,
    recargoNocturno: Number(getElement("#surchargeNocturno").value) / 100,
    dominicalFestivo: Number(getElement("#surchargeDominical").value) / 100,
    extraDominicalDiurna:
      Number(getElement("#surchargeExtraDominicalDiurna").value) / 100,
    extraDominicalNocturna:
      Number(getElement("#surchargeExtraDominicalNocturna").value) / 100,
  };
  const overtimeRules = {
    dailyOrdinaryHours: Number(getElement("#dailyOrdinaryHours").value),
    weeklyOrdinaryHours: Number(getElement("#weeklyOrdinaryHours").value),
    nightStart: getElement("#nightStart").value,
    nightEnd: getElement("#nightEnd").value,
    surcharges,
  };
  const holidays = getElement("#holidayDates")
    .value.split(/[\s,;]+/)
    .map((holidayDate) => holidayDate.trim())
    .filter(Boolean);
  const notificationPreferences = {};
  getElements("[data-notification-user]").forEach((preferenceInput) => {
    const userId = preferenceInput.dataset.notificationUser;
    const channel = preferenceInput.dataset.notificationChannel;
    notificationPreferences[userId] ??= { email: false, sms: false };
    notificationPreferences[userId][channel] = preferenceInput.checked;
  });
  try {
    const settingsResponse = await api("/api/settings", {
      method: "PATCH",
      body: JSON.stringify({
        maxWeeklyHours: Number(getElement("#maxWeeklyHours").value),
        minRestHours: Number(getElement("#minRestHours").value),
        maxConsecutiveDays: Number(getElement("#maxConsecutiveDays").value),
        minWeeklyRestDays: Number(getElement("#minWeeklyRestDays").value),
        coverage: {
          night: Number(getElement("#coverageNight")?.value ?? 1),
          afternoon: Number(getElement("#coverageAfternoon")?.value ?? 2),
          morning: "rest",
          saturdayMorning: Number(
            getElement("#coverageSaturdayMorning")?.value ?? 2,
          ),
          sunday: Number(getElement("#coverageSunday")?.value ?? 1),
          holiday: Number(getElement("#coverageHoliday")?.value ?? 1),
        },
        weeklySlots,
        overtimeRules,
        holidays,
        geovictoriaCostCenterId:
          getElement("#geoCostCenter")?.value.trim() || "",
        geovictoriaRestShiftId: getElement("#geoRestShift")?.value.trim() || "",
        directoryHeader: getElement("#directoryHeader")?.value.trim() || "",
        directoryCompany: getElement("#directoryCompany")?.value.trim() || "",
        directoryContract: getElement("#directoryContract")?.value.trim() || "",
        directoryAfterHoursEnabled:
          getElement("#directoryAfterHoursEnabled")?.checked ?? true,
        directoryAfterHoursLabel:
          getElement("#directoryAfterHoursLabel")?.value.trim() || "",
        directoryAfterHoursPhone:
          getElement("#directoryAfterHoursPhone")?.value.trim() || "",
        directoryAfterHoursSchedule:
          getElement("#directoryAfterHoursSchedule")?.value.trim() || "",
        weeklyScheduleEmailEnabled:
          getElement("#weeklyScheduleEmailEnabled")?.checked ?? false,
        weeklyScheduleSendTime:
          getElement("#weeklyScheduleSendTime")?.value || "12:00",
        weeklyScheduleSendDay: Number(
          getElement("#weeklyScheduleSendDay")?.value ?? 6,
        ),
        weeklyScheduleTimezone:
          getElement("#weeklyScheduleTimezone")?.value.trim() || "America/Bogota",
        workflowNotificationsEnabled:
          getElement("#workflowNotificationsEnabled")?.checked ?? false,
        notificationChannels: {
          EMAIL: getElement("#notificationEmailEnabled")?.checked ?? true,
          SMS: getElement("#notificationSmsEnabled")?.checked ?? false,
        },
        notificationPreferences,
      }),
    });
    settings = settingsResponse.settings;
    renderSettings();
    getElement("#settingsMessage").textContent = "Configuración guardada.";
    showToast("Configuración actualizada.");
  } catch (err) {
    getElement("#settingsMessage").textContent = err.message;
  }
});
getElement("#templateList").addEventListener("click", (clickEvent) => {
  const editButton = clickEvent.target.closest("[data-edit-template]");
  if (editButton) openTemplateEditor(editButton.dataset.editTemplate);
});
getElement("#auditFilterBtn")?.addEventListener("click", () => loadAudit());
getElement("#auditRefreshBtn")?.addEventListener("click", () => loadAudit());
getElement("#templateForm").addEventListener("submit", async (submitEvent) => {
  submitEvent.preventDefault();
  const templateForm = submitEvent.currentTarget;
  const templateId = templateForm.elements.templateId.value;
  const sourceIds = {};
  const days = {};
  for (const dayRow of getElements("#templateEditorDays tr")) {
    const dayOfWeek = dayRow.dataset.day;
    const sourceIdInput = dayRow.querySelector("[data-source-id]");
    if (sourceIdInput.value.trim()) {
      const sourceId = Number(sourceIdInput.value);
      if (!Number.isInteger(sourceId)) {
        getElement("#templateMessage").textContent =
          "El ID del Excel debe ser un número entero.";
        sourceIdInput.focus();
        return;
      }
      sourceIds[dayOfWeek] = sourceId;
    }
    const intervals = [];
    for (const periodIndex of [0, 1]) {
      const startTimeInput = dayRow.querySelector(
        `[data-period="${periodIndex}"][data-time="start"]`,
      );
      const endTimeInput = dayRow.querySelector(
        `[data-period="${periodIndex}"][data-time="end"]`,
      );
      const overnightInput = dayRow.querySelector(
        `[data-period="${periodIndex}"][data-overnight]`,
      );
      if (!startTimeInput.value && !endTimeInput.value) continue;
      if (!startTimeInput.value || !endTimeInput.value) {
        getElement("#templateMessage").textContent =
          "Completa la hora de inicio y fin de cada intervalo.";
        (startTimeInput.value ? endTimeInput : startTimeInput).focus();
        return;
      }
      const intervalEnd = `${endTimeInput.value}${overnightInput.checked ? "+1" : ""}`;
      intervals.push([startTimeInput.value, intervalEnd]);
    }
    if (intervals.length) days[dayOfWeek] = intervals;
  }
  try {
    await api(`/api/templates/${encodeURIComponent(templateId)}`, {
      method: "PATCH",
      body: JSON.stringify({
        name: templateForm.elements.name.value,
        description: templateForm.elements.description.value,
        days,
        sourceIds,
      }),
    });
    await loadCore();
    getElement("#templateDialog").close();
    renderSettings();
    fillAssignmentForm();
    showToast("Horario e IDs del turno actualizados.");
  } catch (error) {
    getElement("#templateMessage").textContent = error.message;
  }
});
getElement("#addUserBtn").addEventListener("click", () => {
  const userForm = getElement("#userForm");
  userForm.reset();
  const activeEmployees = employees.filter((employee) => employee.active);
  getElement("#userEmployee").innerHTML = activeEmployees
    .map(
      (employee) =>
        `<option value="${employee.id}">${escapeHtml(employee.name)}</option>`,
    )
    .join("");
  getElement("#userForm [name=id]").value = "";
  getElement("#userForm [name=username]").readOnly = false;
  getElement("#userForm [name=password]").required = true;
  getElement("#userForm [name=password]").placeholder = "Mínimo 8 caracteres";
  getElement("#userForm [name=active]").checked = true;
  getElement("#userEmployeeWrap").classList.remove("hidden");
  getElement("#userDialogTitle").textContent = "Crear usuario";
  getElement("#userSubmitBtn").textContent = "Crear usuario";
  getElement("#userMessage").textContent = "";
  getElement("#userDialog").showModal();
});
getElement("#userForm").addEventListener("change", (changeEvent) => {
  if (changeEvent.target.name === "role")
    getElement("#userEmployeeWrap").classList.toggle(
      "hidden",
      changeEvent.target.value === "ADMIN",
    );
});
getElement("#userForm").addEventListener("submit", async (submitEvent) => {
  submitEvent.preventDefault();
  const userFormData = Object.fromEntries(new FormData(submitEvent.target));
  const userId = userFormData.id;
  delete userFormData.id;
  userFormData.active = getElement("#userForm [name=active]").checked;
  if (userId) {
    if (!userFormData.password) delete userFormData.password;
  }
  if (userFormData.role === "ADMIN") delete userFormData.employeeId;
  if (!userId && userFormData.role === "VIEWER" && !userFormData.employeeId) {
    const message = "Selecciona un colaborador para el usuario de consulta.";
    getElement("#userMessage").textContent = message;
    showToast(message, true);
    return;
  }
  try {
    await api(userId ? `/api/users/${userId}` : "/api/users", {
      method: userId ? "PATCH" : "POST",
      body: JSON.stringify(userFormData),
    });
    getElement("#userDialog").close();
    submitEvent.target.reset();
    await renderUsers();
    showToast(userId ? "Usuario actualizado." : "Usuario creado.");
  } catch (err) {
    getElement("#userMessage").textContent = err.message;
    showToast(err.message, true);
  }
});
getElement("#availabilityForm").addEventListener(
  "submit",
  async (submitEvent) => {
    submitEvent.preventDefault();
    const availabilityRequest = Object.fromEntries(
      new FormData(submitEvent.target),
    );
    if (availabilityRequest.endDate < availabilityRequest.startDate) {
      getElement("#availabilityMessage").textContent =
        "La fecha de finalización debe ser igual o posterior a la inicial.";
      return;
    }
    const submitButton = submitEvent.target.querySelector(
      "button[type=submit]",
    );
    setLoading(submitButton, true, "Enviando…");
    try {
      await api("/api/availability", {
        method: "POST",
        body: JSON.stringify(availabilityRequest),
      });
      submitEvent.target.reset();
      getElement("#availabilityMessage").textContent =
        "Solicitud enviada para aprobación.";
      await loadCore();
      renderAvailability();
      showToast("Solicitud enviada al administrador.");
    } catch (error) {
      getElement("#availabilityMessage").textContent = error.message;
      showToast(error.message, true);
    } finally {
      setLoading(submitButton, false);
    }
  },
);
async function reviewAvailabilityRequest(
  availabilityEventId,
  status,
  options = {},
) {
  try {
    const reviewResponse = await api(
      `/api/availability/${availabilityEventId}`,
      {
        method: "PATCH",
        body: JSON.stringify({ status, ...options }),
      },
    );
    await refreshAfterReviewAction();
    renderAvailability();
    const cancelledAssignments = reviewResponse.cancelledAssignments || 0;
    const suggestionsCreated = reviewResponse.suggestionsCreated || 0;
    showToast(
      status === "APROBADA"
        ? `Ausencia aprobada${cancelledAssignments ? `; se cancelaron ${countLabel(cancelledAssignments, "turno", "turnos")} en conflicto` : "; se excluirá de la planeación"}${suggestionsCreated ? `; se generaron ${countLabel(suggestionsCreated, "sugerencia", "sugerencias")} de reemplazo` : ""}.`
        : "Solicitud rechazada.",
    );
  } catch (error) {
    if (error.status === 409 && status === "APROBADA") {
      const conflicts = error.data?.conflicts || [];
      const conflictText = conflicts
        .slice(0, 12)
        .map(
          (conflict) =>
            `• ${conflict.date} · ${conflict.employeeName} · ${conflict.templateName}${conflict.protected ? " (bloqueado)" : ""}`,
        )
        .join("\n");
      const message = `${error.message}${conflictText ? `\n\n${conflictText}` : ""}\n\n¿Cancelar los turnos en conflicto y aprobar la ausencia?`;
      if (confirm(message)) {
        const force = conflicts.some((conflict) => conflict.protected);
        if (
          force &&
          !confirm(
            "Hay turnos bloqueados en conflicto. ¿Confirmas la cancelación forzada?",
          )
        )
          return;
        return reviewAvailabilityRequest(availabilityEventId, status, {
          resolveConflicts: true,
          force,
        });
      }
      return;
    }
    showToast(error.message, true);
  }
}
function openEdit(assignmentId) {
  const assignment = assignments.find(
    (savedAssignment) => savedAssignment.id === assignmentId,
  );
  if (!assignment) return;
  getElement("#editForm [name=id]").value = assignmentId;
  getElement("#editEmployee").innerHTML = employees
    .filter((employee) => employee.active)
    .map(
      (employee) =>
        `<option value="${employee.id}" ${employee.id === assignment.employeeId ? "selected" : ""}>${escapeHtml(employee.name)}</option>`,
    )
    .join("");
  getElement("#editTemplate").innerHTML = templates
    .map(
      (template) =>
        `<option value="${template.id}" ${template.id === assignment.templateId ? "selected" : ""}>${escapeHtml(templateOptionLabel(template))}</option>`,
    )
    .join("");
  getElement("#editForm [name=date]").value = assignment.date;
  renderTemplateDetail(
    "editTemplateDetail",
    assignment.templateId,
    assignment.date,
  );
  getElement("#editForm [name=status]").value = assignment.status;
  getElement("#editForm [name=reason]").value = "";
  getElement("#editForm [name=confirmProtected]").checked = false;
  getElement("#editMessage").textContent = "";
  getElement("#editDialog").showModal();
}
getElement("#editForm").addEventListener("submit", async (submitEvent) => {
  submitEvent.preventDefault();
  const editForm = submitEvent.target;
  const assignmentChanges = Object.fromEntries(new FormData(editForm));
  const assignmentId = assignmentChanges.id;
  delete assignmentChanges.id;
  assignmentChanges.confirmProtected = getElement(
    "#editForm [name=confirmProtected]",
  ).checked;
  try {
    await api(`/api/assignments/${assignmentId}`, {
      method: "PATCH",
      body: JSON.stringify(assignmentChanges),
    });
    getElement("#editDialog").close();
    await loadCore();
    if (activePage === "schedule") renderSchedule();
    showToast("Asignación actualizada.");
  } catch (err) {
    getElement("#editMessage").textContent = err.message;
    showToast(err.message, true);
  }
});
async function updateAssignment(assignmentId, changes) {
  const updateUrl = `/api/assignments/${assignmentId}`;
  try {
    try {
      await api(updateUrl, {
        method: "PATCH",
        body: JSON.stringify(changes),
      });
    } catch (error) {
      const forcedReason =
        changes?.status === "PUBLICADO"
          ? await resolveForcedPublication(error, "esta asignación")
          : null;
      if (!forcedReason) throw error;
      await api(updateUrl, {
        method: "PATCH",
        body: JSON.stringify({ ...changes, force: true, reason: forcedReason }),
      });
    }
    await loadCore();
    if (activePage === "schedule") renderSchedule();
    showToast("Asignación actualizada.");
  } catch (error) {
    showToast(error.message, true);
  }
}
getElement("#swapForm").addEventListener("submit", async (submitEvent) => {
  submitEvent.preventDefault();
  const swapData = Object.fromEntries(new FormData(submitEvent.target));
  swapData.confirmProtected = getElement(
    "#swapForm [name=confirmProtected]",
  ).checked;
  try {
    const swapResponse = await api("/api/assignments/swap", {
      method: "POST",
      body: JSON.stringify(swapData),
    });
    getElement("#swapDialog").close();
    await loadCore();
    renderSchedule();
    showToast(swapResponse.message || "Cambio de turno realizado.");
  } catch (error) {
    getElement("#swapMessage").textContent = error.message;
    showToast(error.message, true);
  }
});
getElement("#exportScheduleBtn").addEventListener("click", () => {
  const from = getElement("#filterFrom").value;
  const to = getElement("#filterTo").value;
  downloadExport(
    `/api/export/assignments.xlsx?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    "planeacion.xlsx",
  );
});
getElement("#exportCalendarBtn").addEventListener("click", () => {
  const from = getElement("#filterFrom").value;
  const to = getElement("#filterTo").value;
  const params = new URLSearchParams({ from, to });
  if (currentUser.role === "ADMIN") {
    const employeeId = getElement("#scheduleEmployee").value;
    if (!employeeId) {
      showToast("Selecciona un colaborador para exportar su calendario.", true);
      return;
    }
    params.set("employeeId", employeeId);
  }
  downloadExport(`/api/export/calendar.ics?${params}`, "mis-turnos.ics");
});
getElement("#exportEmployeesBtn").addEventListener("click", () =>
  downloadExport("/api/export/employees.xlsx", "colaboradores.xlsx"),
);
getElement("#importEmployeesBtn").addEventListener("click", () =>
  getElement("#employeeCsvFile").click(),
);
getElement("#employeeCsvFile").addEventListener("change", async (changeEvent) => {
  const [file] = changeEvent.target.files || [];
  if (!file) return;
  try {
    if (file.size > 5 * 1024 * 1024)
      throw new Error("El archivo CSV no puede superar 5 MB.");
    const csv = await file.text();
    if (!window.confirm("Se crearán colaboradores nuevos. Los documentos o correos duplicados se omitirán y los existentes no se modificarán. ¿Continuar?"))
      return;
    const result = await api("/api/employees/import", {
      method: "POST",
      body: JSON.stringify({ csv }),
    });
    await loadCore();
    renderEmployees();
    const firstError = result.errors?.[0];
    showToast(
      `Importados: ${result.created}; duplicados: ${result.skipped}; filas con error: ${result.errorCount}.` +
        (firstError ? ` Fila ${firstError.row}: ${firstError.error}` : ""),
      Boolean(result.errorCount),
    );
  } catch (error) {
    showToast(error.message || "No se pudo importar el CSV.", true);
  } finally {
    changeEvent.target.value = "";
  }
});
getElement("#exportAvailabilityBtn").addEventListener("click", () =>
  downloadExport("/api/export/absences.xlsx", "ausencias.xlsx"),
);
if (getElement("#reportPreset")) getElement("#reportPreset").value = "month";
applyPreset("#reportPreset", "#reportFrom", "#reportTo");
if (!getElement("#reportFrom").value)
  getElement("#reportFrom").value = toISODate(startOfMonth(new Date()));
if (!getElement("#reportTo").value)
  getElement("#reportTo").value = toISODate(endOfMonth(new Date()));
const syncWeeklyDirectoryRange = (source = "from") => {
  const fromInput = getElement("#weeklyDirectoryFrom");
  const toInput = getElement("#weeklyDirectoryTo");
  if (!fromInput || !toInput) return;
  const baseValue =
    (source === "to" ? toInput.value : fromInput.value) ||
    fromInput.value ||
    toInput.value ||
    toISODate(new Date());
  const weekStart = startOfWeekMonday(parseISO(baseValue));
  fromInput.value = toISODate(weekStart);
  toInput.value = toISODate(addDays(weekStart, 6));
};
if (getElement("#weeklyDirectoryFrom") || getElement("#weeklyDirectoryTo"))
  syncWeeklyDirectoryRange("from");
getElement("#weeklyDirectoryFrom")?.addEventListener("change", () =>
  syncWeeklyDirectoryRange("from"),
);
getElement("#weeklyDirectoryTo")?.addEventListener("change", () =>
  syncWeeklyDirectoryRange("to"),
);
getElement("#reportPreset")?.addEventListener("change", async () => {
  if (getElement("#reportPreset").value === "custom") return;
  applyPreset("#reportPreset", "#reportFrom", "#reportTo");
  await renderReports();
});
["#reportFrom", "#reportTo"].forEach((sel) =>
  getElement(sel)?.addEventListener("change", () => {
    const preset = getElement("#reportPreset");
    if (preset) preset.value = "custom";
  }),
);
getElement("#reportBtn").addEventListener("click", renderReports);
getElement("#calculateOvertimeBtn")?.addEventListener("click", renderOvertime);
getElement("#exportOvertimeBtn")?.addEventListener("click", () => {
  const from = getElement("#reportFrom").value;
  const to = getElement("#reportTo").value;
  if (!from || !to || to < from) {
    showToast("Selecciona un período válido.", true);
    return;
  }
  downloadExport(
    `/api/export/overtime.xlsx?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    "horas_extras.xlsx",
  );
});
getElement("#savePlanningSnapshotBtn")?.addEventListener(
  "click",
  savePlanningSnapshot,
);
getElement("#exportReportBtn").addEventListener("click", () => {
  const from = getElement("#reportFrom").value;
  const to = getElement("#reportTo").value;
  if (!from || !to) {
    showToast("Selecciona el período del reporte.", true);
    return;
  }
  downloadExport(
    `/api/export/report.xlsx?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    "reporte.xlsx",
  );
});
getElement("#exportReportPlanningBtn").addEventListener("click", () => {
  const from = getElement("#reportFrom").value;
  const to = getElement("#reportTo").value;
  downloadExport(
    `/api/export/assignments.xlsx?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    "planeacion.xlsx",
  );
});
getElement("#refreshMatrixMonthsBtn")?.addEventListener("click", () =>
  loadMatrixMonthOptions(),
);
getElement("#exportMonthlyMatrixBtn")?.addEventListener("click", () => {
  const month = getElement("#matrixMonth")?.value || "all";
  let from;
  let to;
  if (month === "all") {
    if (!matrixPublishedRange) {
      showToast("No hay una generación publicada para exportar.", true);
      return;
    }
    from = matrixPublishedRange.from;
    to = matrixPublishedRange.to;
  } else {
    from = `${month}-01`;
    to = toISODate(endOfMonth(parseISO(from)));
  }
  if (!from || !to || to < from) {
    showToast("No hay una generación publicada para exportar.", true);
    return;
  }
  downloadExport(
    `/api/export/monthly-matrix.xlsx?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    `matriz_mensual_${month}.xlsx`,
  );
});
getElement("#exportReportAbsencesBtn").addEventListener("click", () => {
  const from = getElement("#reportFrom").value;
  const to = getElement("#reportTo").value;
  downloadExport(
    `/api/export/absences.xlsx?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    "ausencias.xlsx",
  );
});
getElement("#exportGeoDailyBtn")?.addEventListener("click", () =>
  exportGeoVictoria("daily", "geovictoria_asignacion.xlsx"),
);
getElement("#exportGeoWeeklyBtn")?.addEventListener("click", () =>
  exportGeoVictoria("weekly", "geovictoria_semanal.xlsx"),
);
getElement("#exportGeoMonthlyBtn")?.addEventListener("click", () =>
  exportGeoVictoria("monthly", "geovictoria_mensual.xlsx"),
);
getElement("#weeklyDirectoryRecipients")?.addEventListener(
  "change",
  (changeEvent) => {
    if (!changeEvent.target.matches("[data-weekly-recipient]")) return;
    weeklyDirectorySelectedEmployeeIds = new Set(
      getElements(
        "#weeklyDirectoryRecipients [data-weekly-recipient]:checked",
      ).map((input) => input.dataset.weeklyRecipient),
    );
    updateWeeklyDirectoryRecipientSummary();
  },
);
getElement("#selectAllWeeklyRecipients")?.addEventListener("click", () => {
  weeklyDirectorySelectedEmployeeIds = new Set(
    getWeeklyDirectoryEmployeesWithEmail().map((employee) => employee.id),
  );
  renderWeeklyDirectoryRecipients();
});
getElement("#clearWeeklyRecipients")?.addEventListener("click", () => {
  weeklyDirectorySelectedEmployeeIds = new Set();
  renderWeeklyDirectoryRecipients();
});
getElement("#exportWeeklyDirectoryBtn")?.addEventListener("click", () => {
  const from = getElement("#weeklyDirectoryFrom")?.value;
  const to = getElement("#weeklyDirectoryTo")?.value;
  if (!from || !to) {
    showToast("Selecciona la fecha inicial y final de la semana.", true);
    return;
  }
  downloadExport(
    `/api/export/weekly-directory.xlsx?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    "horarios_semana.xlsx",
  );
});
getElement("#sendWeeklyDirectoryBtn")?.addEventListener(
  "click",
  async (clickEvent) => {
    const from = getElement("#weeklyDirectoryFrom")?.value;
    const to = getElement("#weeklyDirectoryTo")?.value;
    const employeeIds = getElements(
      "#weeklyDirectoryRecipients [data-weekly-recipient]:checked",
    ).map((input) => input.dataset.weeklyRecipient);
    if (!from || !to) {
      showToast("Selecciona la semana que quieres enviar.", true);
      return;
    }
    if (!employeeIds.length) {
      showToast("Selecciona al menos un colaborador con correo válido.", true);
      return;
    }
    if (
      !confirm(
        `Se enviará el reporte de la semana ${from} a ${to} a ${employeeIds.length} colaborador(es) seleccionado(s). El archivo adjunto contiene los nombres, datos de contacto y horarios publicados de todo el equipo. ¿Confirmas que se comparta esta información?`,
      )
    )
      return;
    const button = clickEvent.currentTarget;
    const originalText = button.textContent;
    button.disabled = true;
    button.textContent = "Enviando…";
    try {
      const result = await api("/api/weekly-schedules/send", {
        method: "POST",
        body: JSON.stringify({ from, to, employeeIds }),
      });
      showToast(
        `Envío semanal: ${result.sent} enviados, ${result.failed} fallidos, ${result.noEmail} sin correo.`,
        result.failed > 0,
      );
    } catch (error) {
      showToast(error.message, true);
    } finally {
      button.disabled = false;
      button.textContent = originalText;
    }
  },
);
getElement("#downloadBackupBtn")?.addEventListener("click", () =>
  downloadExport("/api/backup", "respaldo_gestor_turnos.json"),
);
getElement("#restoreBackupFile")?.addEventListener("change", async (event) => {
  const selectedFile = event.target.files?.[0];
  if (!selectedFile) return;
  if (selectedFile.size > 20 * 1024 * 1024) {
    showToast("El archivo supera el límite de 20 MB.", true);
    event.target.value = "";
    return;
  }
  if (
    !confirm(
      "Restaurar reemplazará los datos actuales. Se guardará una copia previa. ¿Continuar?",
    )
  ) {
    event.target.value = "";
    return;
  }
  try {
    const backup = JSON.parse(await selectedFile.text());
    await api("/api/backup/restore", {
      method: "POST",
      body: JSON.stringify(backup),
    });
    const me = await api("/api/auth/me");
    currentUser = me.user;
    await loadCore();
    showApp();
    showToast("Respaldo restaurado correctamente.");
  } catch (error) {
    showToast(error.message || "No se pudo leer el archivo de respaldo.", true);
  } finally {
    event.target.value = "";
  }
});
getElement("#employeeSearch")?.addEventListener("input", () =>
  renderEmployees(),
);
getElement("#scheduleEmployee")?.addEventListener("change", () =>
  renderSchedule(),
);
getElement("#filterTodayBtn")?.addEventListener("click", async () => {
  const today = toISODate(new Date());
  if (getElement("#filterFrom")) getElement("#filterFrom").value = today;
  if (getElement("#filterTo")) getElement("#filterTo").value = today;
  if (getElement("#schedulePreset"))
    getElement("#schedulePreset").value = "today";
  getElement("#filterBtn")?.click();
});
function openPasswordResetFromLink() {
  const params = new URLSearchParams(window.location.search);
  if (params.get("reset") !== "1") return;
  const identifier = String(params.get("identifier") || "").trim();
  if (!identifier) return;
  const hashParams = new URLSearchParams(
    window.location.hash.replace(/^#/, ""),
  );
  const code = String(hashParams.get("code") || "")
    .replace(/\D/g, "")
    .slice(0, 6);
  window.history.replaceState({}, document.title, window.location.pathname);
  openPasswordResetDialog({ identifier, code });
}
openPasswordResetFromLink();
if (token) bootstrap();
