import "dotenv/config";
import crypto from "node:crypto";
import sql from "mssql";
import { SHIFT_TEMPLATES } from "./turnos.js";

const SQLSERVER_SERVER = process.env.SQLSERVER_SERVER || "127.0.0.1";
const SQLSERVER_DATABASE = process.env.SQLSERVER_DATABASE || "GestorTurnos";
const SQLSERVER_USER = process.env.SQLSERVER_USER;
const SQLSERVER_PASSWORD = process.env.SQLSERVER_PASSWORD;
const SETTINGS_KEY = "settings";
const REVISION_KEY = "__application_revision";
const SUGGESTIONS_KEY = "absence_replacement_suggestions";

export function toSqlPlanningStatus(status) {
  if (status === "MIXTO") return "MIXTO";
  if (status === "PUBLICADO") return "PUBLICADA";
  if (status === "CERRADA") return "CERRADA";
  return "BORRADOR";
}

export function toAppPlanningStatus(status) {
  if (status === "PUBLICADA") return "PUBLICADO";
  if (status === "MIXTO") return "MIXTO";
  if (status === "CERRADA") return "CERRADA";
  return "BORRADOR";
}

let pool;
let writeQueue = Promise.resolve();
const stateRevisions = new WeakMap();

const createId = () => crypto.randomUUID();
const getCurrentTimestamp = () => new Date().toISOString();
const hashPassword = (password, salt = crypto.randomBytes(16).toString("hex")) => ({
  salt,
  hash: crypto.scryptSync(password, salt, 64).toString("hex"),
});

const DIRECTORY_SETTINGS_DEFAULTS = {
  directoryHeader: "PERSONAL DE SISTEMAS SOPORTE TECNICO NACIONAL",
  directoryCompany: "Empresa de prueba",
  directoryContract: "Contrato de prueba",
  directoryAfterHoursEnabled: true,
  directoryAfterHoursLabel: "Línea única de soporte horas no hábiles",
  directoryAfterHoursPhone: "+1-202-555-0100",
  directoryAfterHoursSchedule: "Lunes a viernes de 6:00 pm hasta las 6:00 am del día siguiente - sábado a partir de la 1:00 pm - domingos y festivos",
};

function clone(value) {
  return value === undefined ? value : JSON.parse(JSON.stringify(value));
}

function parseJson(value, fallback) {
  if (value === null || value === undefined || value === "") return clone(fallback);
  try {
    return JSON.parse(value);
  } catch {
    return clone(fallback);
  }
}

function jsonOrNull(value) {
  return value === undefined || value === null ? null : JSON.stringify(value);
}

function toDateOnly(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

function toIso(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function toSqlDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

/* -------------------------------------------------------------------------- */
/*  Conexión y esquema                                                        */
/* -------------------------------------------------------------------------- */

async function ensureConnected() {
  if (pool?.connected) return pool;
  if (!SQLSERVER_USER || !SQLSERVER_PASSWORD) {
    throw new Error(
      "Configura SQLSERVER_USER y SQLSERVER_PASSWORD en el archivo .env para conectar con SQL Server.",
    );
  }
  const instanceName = process.env.SQLSERVER_INSTANCE;
  const config = {
    server: SQLSERVER_SERVER,
    ...(instanceName ? {} : { port: Number(process.env.SQLSERVER_PORT || 1433) }),
    user: SQLSERVER_USER,
    password: SQLSERVER_PASSWORD,
    database: SQLSERVER_DATABASE,
    options: {
      encrypt: process.env.SQLSERVER_ENCRYPT !== "false",
      trustServerCertificate: process.env.SQLSERVER_TRUST_SERVER_CERTIFICATE === "true",
      ...(instanceName ? { instanceName } : {}),
    },
    pool: { max: 10, min: 0, idleTimeoutMillis: 30000 },
  };
  pool = await new sql.ConnectionPool(config).connect();
  await ensureSchema(pool);
  return pool;
}

// La app usa las tablas relacionales existentes. Este bloque agrega de forma
// idempotente las columnas que el modelo de la aplicación necesita y las
// tablas auxiliares (configuración, versiones, notificaciones e intercambios).
const SCHEMA_EXTENSION_SQL = `
IF COL_LENGTH(N'dbo.Empleados', N'ExternalId') IS NULL
BEGIN
  ALTER TABLE dbo.Empleados
    ADD ExternalId NVARCHAR(64) NULL,
        NombreCompleto NVARCHAR(300) NULL,
        Cargo NVARCHAR(120) NULL,
        Area NVARCHAR(120) NULL,
        CentroCosto NVARCHAR(60) NULL,
        DiasVacaciones INT NULL,
        AjusteVacaciones INT NULL,
        TurnosExcluidosJson NVARCHAR(MAX) NULL;
END;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Empleados_ExternalId' AND object_id = OBJECT_ID(N'dbo.Empleados'))
  CREATE UNIQUE INDEX UX_Empleados_ExternalId ON dbo.Empleados(ExternalId) WHERE ExternalId IS NOT NULL;

-- La aplicación permite varios colaboradores sin documento. SQL Server solo
-- admite un NULL por restricción UNIQUE, así que se reemplaza por un índice
-- único filtrado que ignora los documentos vacíos.
IF EXISTS (
  SELECT 1
  FROM sys.key_constraints kc
  JOIN sys.index_columns ic
    ON ic.object_id = kc.parent_object_id AND ic.index_id = kc.unique_index_id
  JOIN sys.columns c
    ON c.object_id = ic.object_id AND c.column_id = ic.column_id
  WHERE kc.parent_object_id = OBJECT_ID(N'dbo.Empleados')
    AND kc.type = N'U'
    AND c.name = N'Documento'
)
BEGIN
  DECLARE @documentConstraint SYSNAME;
  SELECT @documentConstraint = kc.name
  FROM sys.key_constraints kc
  JOIN sys.index_columns ic
    ON ic.object_id = kc.parent_object_id AND ic.index_id = kc.unique_index_id
  JOIN sys.columns c
    ON c.object_id = ic.object_id AND c.column_id = ic.column_id
  WHERE kc.parent_object_id = OBJECT_ID(N'dbo.Empleados')
    AND kc.type = N'U'
    AND c.name = N'Documento';
  EXEC(N'ALTER TABLE dbo.Empleados DROP CONSTRAINT [' + @documentConstraint + N']');
END;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Empleados_Documento' AND object_id = OBJECT_ID(N'dbo.Empleados'))
  CREATE UNIQUE INDEX UX_Empleados_Documento ON dbo.Empleados(Documento)
    WHERE Documento IS NOT NULL AND Documento <> N'';

IF COL_LENGTH(N'dbo.Usuarios', N'ExternalId') IS NULL
  ALTER TABLE dbo.Usuarios ADD ExternalId NVARCHAR(64) NULL;
IF COL_LENGTH(N'dbo.Usuarios', N'SessionVersion') IS NULL
  ALTER TABLE dbo.Usuarios ADD SessionVersion INT NOT NULL DEFAULT 0;
IF COL_LENGTH(N'dbo.Usuarios', N'Telefono') IS NULL
  ALTER TABLE dbo.Usuarios ADD Telefono NVARCHAR(50) NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Usuarios_ExternalId' AND object_id = OBJECT_ID(N'dbo.Usuarios'))
  CREATE UNIQUE INDEX UX_Usuarios_ExternalId ON dbo.Usuarios(ExternalId) WHERE ExternalId IS NOT NULL;

IF COL_LENGTH(N'dbo.TiposTurno', N'ExternalId') IS NULL
BEGIN
  ALTER TABLE dbo.TiposTurno
    ADD ExternalId NVARCHAR(64) NULL,
        Grupo NVARCHAR(80) NULL,
        IDsOrigenJson NVARCHAR(MAX) NULL;
END;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_TiposTurno_ExternalId' AND object_id = OBJECT_ID(N'dbo.TiposTurno'))
  CREATE UNIQUE INDEX UX_TiposTurno_ExternalId ON dbo.TiposTurno(ExternalId) WHERE ExternalId IS NOT NULL;

IF COL_LENGTH(N'dbo.HorariosTurno', N'Secuencia') IS NULL
  ALTER TABLE dbo.HorariosTurno ADD Secuencia TINYINT NOT NULL DEFAULT 0;
IF EXISTS (SELECT 1 FROM sys.key_constraints WHERE name = N'UQ_Horarios_PerfilDia' AND parent_object_id = OBJECT_ID(N'dbo.HorariosTurno'))
  ALTER TABLE dbo.HorariosTurno DROP CONSTRAINT UQ_Horarios_PerfilDia;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Horarios_TipoDia' AND object_id = OBJECT_ID(N'dbo.HorariosTurno'))
  CREATE INDEX IX_Horarios_TipoDia ON dbo.HorariosTurno(TipoTurnoId, DiaSemana, Secuencia);

IF COL_LENGTH(N'dbo.Planificaciones', N'ExternalId') IS NULL
BEGIN
  ALTER TABLE dbo.Planificaciones
    ADD ExternalId NVARCHAR(64) NULL,
        AdvertenciasJson NVARCHAR(MAX) NULL,
        TotalCreado INT NULL;
END;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Planificaciones_ExternalId' AND object_id = OBJECT_ID(N'dbo.Planificaciones'))
  CREATE UNIQUE INDEX UX_Planificaciones_ExternalId ON dbo.Planificaciones(ExternalId) WHERE ExternalId IS NOT NULL;

IF COL_LENGTH(N'dbo.AsignacionesTurno', N'ExternalId') IS NULL
BEGIN
  ALTER TABLE dbo.AsignacionesTurno
    ADD ExternalId NVARCHAR(64) NULL,
        Protegida BIT NOT NULL DEFAULT 0,
        Origen NVARCHAR(40) NULL,
        MinutosTrabajo INT NULL,
        ActualizadoPor INT NULL,
        FechaActualizacion DATETIME2 NULL,
        FechaPublicacion DATETIME2 NULL,
        UltimoCambioJson NVARCHAR(MAX) NULL,
        IntervalosJson NVARCHAR(MAX) NULL,
        SnapshotOrigenId NVARCHAR(64) NULL;
END;
ALTER TABLE dbo.AsignacionesTurno ALTER COLUMN PlanificacionId INT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Asignaciones_ExternalId' AND object_id = OBJECT_ID(N'dbo.AsignacionesTurno'))
  CREATE UNIQUE INDEX UX_Asignaciones_ExternalId ON dbo.AsignacionesTurno(ExternalId) WHERE ExternalId IS NOT NULL;

-- La aplicación maneja estados propios (BORRADOR, PUBLICADO, BLOQUEADO) que se
-- suman a los estados originales del esquema.
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_Asign_Estado' AND parent_object_id = OBJECT_ID(N'dbo.AsignacionesTurno'))
  ALTER TABLE dbo.AsignacionesTurno DROP CONSTRAINT CK_Asign_Estado;
ALTER TABLE dbo.AsignacionesTurno WITH CHECK
  ADD CONSTRAINT CK_Asign_Estado CHECK (
    Estado IN (N'ASIGNADO', N'CONFIRMADO', N'CANCELADO', N'BORRADOR', N'PUBLICADO', N'BLOQUEADO')
  );

IF COL_LENGTH(N'dbo.Novedades', N'ExternalId') IS NULL
BEGIN
  ALTER TABLE dbo.Novedades
    ADD ExternalId NVARCHAR(64) NULL,
        SolicitanteNombre NVARCHAR(200) NULL,
        RevisadoPor INT NULL,
        NombreRevisor NVARCHAR(200) NULL,
        FechaRevision DATETIME2 NULL,
        CanceladoPor INT NULL,
        NombreCanceladoPor NVARCHAR(200) NULL,
        FechaCancelacion DATETIME2 NULL;
END;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Novedades_ExternalId' AND object_id = OBJECT_ID(N'dbo.Novedades'))
  CREATE UNIQUE INDEX UX_Novedades_ExternalId ON dbo.Novedades(ExternalId) WHERE ExternalId IS NOT NULL;

IF COL_LENGTH(N'dbo.Auditoria', N'ExternalId') IS NULL
BEGIN
  ALTER TABLE dbo.Auditoria
    ADD ExternalId NVARCHAR(64) NULL,
        DatosAntesJson NVARCHAR(MAX) NULL,
        DatosDespuesJson NVARCHAR(MAX) NULL,
        Motivo NVARCHAR(500) NULL,
        UsuarioNombre NVARCHAR(200) NULL;
END;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Auditoria_ExternalId' AND object_id = OBJECT_ID(N'dbo.Auditoria'))
  CREATE UNIQUE INDEX UX_Auditoria_ExternalId ON dbo.Auditoria(ExternalId) WHERE ExternalId IS NOT NULL;

IF OBJECT_ID(N'dbo.Configuracion', N'U') IS NULL
  CREATE TABLE dbo.Configuracion (
    Clave NVARCHAR(100) NOT NULL PRIMARY KEY,
    ValorJson NVARCHAR(MAX) NOT NULL,
    ActualizadoEn DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
  );

IF OBJECT_ID(N'dbo.SolicitudesCambio', N'U') IS NULL
  CREATE TABLE dbo.SolicitudesCambio (
    SolicitudCambioId BIGINT IDENTITY(1,1) PRIMARY KEY,
    ExternalId NVARCHAR(64) NOT NULL UNIQUE,
    Estado NVARCHAR(40) NOT NULL,
    PrimeraAsignacionId NVARCHAR(64) NULL,
    SegundaAsignacionId NVARCHAR(64) NULL,
    EmpleadoSolicitanteId INT NULL,
    EmpleadoDestinoId INT NULL,
    SolicitadoPor INT NULL,
    NombreSolicitante NVARCHAR(200) NULL,
    Motivo NVARCHAR(500) NULL,
    FechaCreacion DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    RevisadoPor INT NULL,
    NombreRevisor NVARCHAR(200) NULL,
    FechaRevision DATETIME2 NULL
  );

IF OBJECT_ID(N'dbo.Notificaciones', N'U') IS NULL
  CREATE TABLE dbo.Notificaciones (
    NotificacionId BIGINT IDENTITY(1,1) PRIMARY KEY,
    ExternalId NVARCHAR(64) NOT NULL UNIQUE,
    Tipo NVARCHAR(80) NOT NULL,
    Mensaje NVARCHAR(1000) NOT NULL,
    UsuarioId INT NULL,
    EmpleadoId INT NULL,
    Audiencia NVARCHAR(40) NULL,
    ReferenciaId NVARCHAR(64) NULL,
    LeidaEn DATETIME2 NULL,
    FechaCreacion DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
  );

IF OBJECT_ID(N'dbo.VersionesPlanificacion', N'U') IS NULL
  CREATE TABLE dbo.VersionesPlanificacion (
    VersionId BIGINT IDENTITY(1,1) PRIMARY KEY,
    ExternalId NVARCHAR(64) NOT NULL UNIQUE,
    Nombre NVARCHAR(200) NOT NULL,
    FechaDesde DATE NOT NULL,
    FechaHasta DATE NOT NULL,
    CreadoPor INT NULL,
    NombreCreador NVARCHAR(200) NULL,
    FechaCreacion DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    TurnosJson NVARCHAR(MAX) NOT NULL
  );

IF OBJECT_ID(N'dbo.EnviosPlaneacionSemanal', N'U') IS NULL
  CREATE TABLE dbo.EnviosPlaneacionSemanal (
    Clave NVARCHAR(200) NOT NULL PRIMARY KEY,
    Estado NVARCHAR(20) NOT NULL,
    ExpiraEn DATETIME2 NULL,
    EnviadoEn DATETIME2 NULL
  );

-- Códigos de recuperación de contraseña. Se guarda el hash del código, nunca el
-- código en claro. UsuarioExternalId sobrevive a las reescrituras de saveDb.
IF OBJECT_ID(N'dbo.RestablecimientosPassword', N'U') IS NULL
  CREATE TABLE dbo.RestablecimientosPassword (
    RestablecimientoId BIGINT IDENTITY(1,1) PRIMARY KEY,
    UsuarioExternalId NVARCHAR(64) NOT NULL,
    Canal NVARCHAR(20) NOT NULL,
    Destino NVARCHAR(200) NOT NULL,
    CodigoHash CHAR(64) NOT NULL,
    Intentos INT NOT NULL DEFAULT 0,
    SolicitadoEn DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    ExpiraEn DATETIME2 NOT NULL,
    UsadoEn DATETIME2 NULL,
    IpSolicitante NVARCHAR(64) NULL
  );
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Restablecimientos_Usuario' AND object_id = OBJECT_ID(N'dbo.RestablecimientosPassword'))
  CREATE INDEX IX_Restablecimientos_Usuario ON dbo.RestablecimientosPassword(UsuarioExternalId, UsadoEn, ExpiraEn);
`;

// Cada sentencia se ejecuta en un lote independiente: SQL Server compila el
// lote completo antes de ejecutarlo, así que una columna recién agregada no
// puede usarse en el mismo lote donde se creó.
function splitSqlStatements(text) {
  const statements = [];
  let current = "";
  let depth = 0;
  let inString = false;
  for (let index = 0; index < text.length; ) {
    const char = text[index];
    if (char === "'") {
      if (inString && text[index + 1] === "'") {
        current += "''";
        index += 2;
        continue;
      }
      inString = !inString;
      current += char;
      index++;
      continue;
    }
    if (!inString && /[A-Za-z_]/.test(char)) {
      let end = index;
      while (end < text.length && /[A-Za-z_]/.test(text[end])) end++;
      const word = text.slice(index, end);
      if (/^BEGIN$/i.test(word)) depth++;
      else if (/^END$/i.test(word)) depth = Math.max(0, depth - 1);
      current += word;
      index = end;
      continue;
    }
    current += char;
    if (!inString && char === ";" && depth === 0) {
      if (current.trim()) statements.push(current.trim());
      current = "";
    }
    index++;
  }
  if (current.trim()) statements.push(current.trim());
  return statements;
}

const SCHEMA_EXTENSION_STATEMENTS = splitSqlStatements(SCHEMA_EXTENSION_SQL);

async function schemaNeedsMigration(database) {
  const result = await database.request().query(`
    SELECT CASE
      WHEN COL_LENGTH(N'dbo.Empleados', N'ExternalId') IS NULL THEN 1
      WHEN COL_LENGTH(N'dbo.Usuarios', N'ExternalId') IS NULL THEN 1
      WHEN COL_LENGTH(N'dbo.Usuarios', N'SessionVersion') IS NULL THEN 1
      WHEN COL_LENGTH(N'dbo.Usuarios', N'Telefono') IS NULL THEN 1
      WHEN COL_LENGTH(N'dbo.TiposTurno', N'ExternalId') IS NULL THEN 1
      WHEN COL_LENGTH(N'dbo.HorariosTurno', N'Secuencia') IS NULL THEN 1
      WHEN COL_LENGTH(N'dbo.Planificaciones', N'ExternalId') IS NULL THEN 1
      WHEN COL_LENGTH(N'dbo.AsignacionesTurno', N'ExternalId') IS NULL THEN 1
      WHEN COL_LENGTH(N'dbo.AsignacionesTurno', N'IntervalosJson') IS NULL THEN 1
      WHEN EXISTS (
        SELECT 1 FROM sys.check_constraints
        WHERE name = N'CK_Asign_Estado'
          AND parent_object_id = OBJECT_ID(N'dbo.AsignacionesTurno')
          AND definition NOT LIKE N'%PUBLICADO%'
      ) THEN 1
      WHEN COL_LENGTH(N'dbo.Novedades', N'ExternalId') IS NULL THEN 1
      WHEN COL_LENGTH(N'dbo.Auditoria', N'ExternalId') IS NULL THEN 1
      WHEN OBJECT_ID(N'dbo.Configuracion', N'U') IS NULL THEN 1
      WHEN OBJECT_ID(N'dbo.SolicitudesCambio', N'U') IS NULL THEN 1
      WHEN OBJECT_ID(N'dbo.Notificaciones', N'U') IS NULL THEN 1
      WHEN OBJECT_ID(N'dbo.VersionesPlanificacion', N'U') IS NULL THEN 1
      WHEN OBJECT_ID(N'dbo.EnviosPlaneacionSemanal', N'U') IS NULL THEN 1
      WHEN OBJECT_ID(N'dbo.RestablecimientosPassword', N'U') IS NULL THEN 1
      ELSE 0 END AS needsMigration;`);
  return Boolean(result.recordset[0]?.needsMigration);
}

async function ensureSchema(database) {
  if (!(await schemaNeedsMigration(database))) return;
  for (const statement of SCHEMA_EXTENSION_STATEMENTS) {
    try {
      await database.request().batch(statement);
    } catch (error) {
      if ([229, 262, 1088].includes(error.number)) {
        throw new Error(
          "El usuario de SQL Server no tiene permisos para actualizar el esquema. " +
            "Ejecuta backend/database/migrate.sql con un usuario administrador y vuelve a iniciar la aplicación.",
        );
      }
      throw new Error(
        `Error aplicando el esquema SQL Server (${statement.slice(0, 120).replace(/\s+/g, " ")}...): ${error.message}`,
      );
    }
  }
}

/* -------------------------------------------------------------------------- */
/*  Estado inicial y normalización                                            */
/* -------------------------------------------------------------------------- */

function createInitialDb() {
  const productionMode = process.env.NODE_ENV === "production";
  const initialAdminPassword = productionMode
    ? process.env.INITIAL_ADMIN_PASSWORD
    : "[REDACTED]";
  const initialAdminUsername = productionMode
    ? process.env.INITIAL_ADMIN_USERNAME
    : "admin";
  const initialAdminName = productionMode
    ? process.env.INITIAL_ADMIN_NAME
    : "Administrador";
  if (
    productionMode &&
    (!initialAdminUsername || !initialAdminName || !initialAdminPassword || initialAdminPassword.length < 16)
  )
    throw new Error(
      "En producción configura INITIAL_ADMIN_USERNAME, INITIAL_ADMIN_NAME y una INITIAL_ADMIN_PASSWORD de al menos 16 caracteres antes del primer inicio.",
    );
  const admin = {
    id: createId(),
    username: initialAdminUsername,
    name: initialAdminName,
    role: "ADMIN",
    employeeId: null,
    email: process.env.INITIAL_ADMIN_EMAIL || "",
    phone: process.env.INITIAL_ADMIN_PHONE || "",
    password: hashPassword(initialAdminPassword),
    active: true,
    sessionVersion: 0,
  };
  const users = [admin];
  const employees = [];
  if (!productionMode) {
    const deimerEmployee = {
      id: createId(),
      name: "Colaborador de prueba",
      firstName: "Colaborador",
      lastName: "de prueba",
      document: "[REDACTED]",
      email: "administracion@example.com",
      phone: "",
      area: "",
      position: "Administrador",
      costCenterId: "",
      vacationDaysPerYear: 15,
      vacationDaysAdjustment: 0,
      excludedTemplateIds: [],
      active: true,
      createdAt: getCurrentTimestamp(),
    };
    const deimerUser = {
      id: createId(),
      username: "Colaborador de prueba",
      name: "Colaborador de prueba",
      role: "ADMIN",
      employeeId: deimerEmployee.id,
      email: deimerEmployee.email,
      phone: deimerEmployee.phone,
      password: hashPassword("[REDACTED]"),
      active: true,
      sessionVersion: 0,
    };
    users.push(deimerUser);
    employees.push(deimerEmployee);
  }
  const initialDatabase = {
    users,
    employees,
    templates: clone(SHIFT_TEMPLATES),
    assignments: [],
    availabilityEvents: [],
    planningRuns: [],
    settings: {
      maxWeeklyHours: 0,
      minRestHours: 0,
      maxConsecutiveDays: 0,
      minWeeklyRestDays: 0,
      coverage: {
        night: 1,
        afternoon: 2,
        morning: "rest",
        saturdayMorning: 2,
        sunday: 1,
        holiday: 1,
      },
      ...DIRECTORY_SETTINGS_DEFAULTS,
      weeklyScheduleEmailEnabled: false,
      weeklyScheduleSendTime: "12:00",
      weeklyScheduleSendDay: 6,
      weeklyScheduleTimezone: process.env.WEEKLY_SCHEDULE_TIMEZONE || "America/Bogota",
      weeklyScheduleDeliveries: {},
      workflowNotificationsEnabled: false,
      notificationChannels: { EMAIL: true, SMS: false },
      notificationPreferences: { "role:ADMIN": { email: true, sms: false } },
      workflowNotificationEvents: {},
      weeklySlots: Object.fromEntries(SHIFT_TEMPLATES.map((template) => [template.id, 1])),
      overtimeRules: {
        dailyOrdinaryHours: 8,
        weeklyOrdinaryHours: 44,
        nightStart: "21:00",
        nightEnd: "06:00",
        surcharges: { extraDiurna: 0.25, extraNocturna: 0.75, recargoNocturno: 0.35, dominicalFestivo: 0.75, extraDominicalDiurna: 1.0, extraDominicalNocturna: 1.5 },
      },
    },
    sessions: [],
    history: [],
    swapRequests: [],
    notifications: [],
    planningSnapshots: [],
    absenceReplacementSuggestions: [],
  };
  initialDatabase.settings.weeklySlots["tarde"] = 1;
  initialDatabase.settings.weeklySlots["tarde-1"] = 1;
  return initialDatabase;
}

function normalizeDb(db) {
  db.users ??= [];
  db.employees ??= [];
  db.templates ??= clone(SHIFT_TEMPLATES);
  db.assignments ??= [];
  db.availabilityEvents ??= [];
  db.planningRuns ??= [];
  db.sessions ??= [];
  db.history ??= [];
  db.swapRequests ??= [];
  db.notifications ??= [];
  db.planningSnapshots ??= [];
  db.absenceReplacementSuggestions ??= [];
  db.settings ??= {};
  db.settings.maxWeeklyHours ??= 0;
  db.settings.minRestHours ??= 0;
  db.settings.maxConsecutiveDays ??= 0;
  db.settings.minWeeklyRestDays ??= 0;
  db.settings.coverage ??= {
    night: 1,
    afternoon: 2,
    morning: "rest",
    saturdayMorning: 2,
    sunday: 1,
    holiday: 1,
  };
  const legacyCoverage =
    db.settings.coverage &&
    db.settings.coverage.night === 2 &&
    db.settings.coverage.saturdayMorning === undefined &&
    db.settings.coverage.sunday === undefined &&
    db.settings.coverage.holiday === undefined;
  db.settings.coverage = {
    night: 1,
    afternoon: 2,
    morning: "rest",
    saturdayMorning: 2,
    sunday: 1,
    holiday: 1,
    ...db.settings.coverage,
    ...(legacyCoverage ? { night: 1 } : {}),
  };
  db.settings.weeklySlots ??= Object.fromEntries((db.templates || SHIFT_TEMPLATES).map((t) => [t.id, 1]));
  db.settings.overtimeRules ??= {
    dailyOrdinaryHours: 8, weeklyOrdinaryHours: 44, nightStart: "21:00", nightEnd: "06:00",
    surcharges: { extraDiurna: 0.25, extraNocturna: 0.75, recargoNocturno: 0.35, dominicalFestivo: 0.75, extraDominicalDiurna: 1.0, extraDominicalNocturna: 1.5 },
  };
  for (const [settingName, settingValue] of Object.entries(DIRECTORY_SETTINGS_DEFAULTS))
    db.settings[settingName] ??= settingValue;
  const normalizeDirectoryText = (value) =>
    String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  if (
    [
      "Linea única de soporte horas no habiles",
      "Linea única de soporte técnico horas no hábiles",
    ].some(
      (legacy) =>
        normalizeDirectoryText(db.settings.directoryAfterHoursLabel) ===
        normalizeDirectoryText(legacy),
    )
  )
    db.settings.directoryAfterHoursLabel = DIRECTORY_SETTINGS_DEFAULTS.directoryAfterHoursLabel;
  if (
    [
      "lunes a viernes de 6:00 pm hasta las 6:00 am del dia siguiente - sabado a partir de la 1:00 pm - domingos y festivos",
      "Lunes a Viernes desde 6:00 pm hasta las 6:00 am del día siguiente - Sábados a partir de la 1:00 pm - Domingos y Festivos",
    ].some(
      (legacy) =>
        normalizeDirectoryText(db.settings.directoryAfterHoursSchedule) ===
        normalizeDirectoryText(legacy),
    )
  )
    db.settings.directoryAfterHoursSchedule = DIRECTORY_SETTINGS_DEFAULTS.directoryAfterHoursSchedule;
  db.settings.weeklyScheduleEmailEnabled ??= false;
  db.settings.weeklyScheduleSendTime ??= "12:00";
  db.settings.weeklyScheduleSendDay ??= 6;
  db.settings.weeklyScheduleTimezone ??= process.env.WEEKLY_SCHEDULE_TIMEZONE || "America/Bogota";
  db.settings.weeklyScheduleDeliveries ??= {};
  db.settings.workflowNotificationsEnabled ??= false;
  db.settings.notificationChannels ??= { EMAIL: true, SMS: false };
  db.settings.notificationPreferences ??= {
    "role:ADMIN": { email: true, sms: false },
  };
  db.settings.workflowNotificationEvents ??= {};
  for (const notification of db.notifications) {
    notification.delivery ??= {
      status: "OMITIDA",
      attempts: 0,
      channels: [],
      error: "Notificación creada antes de la entrega configurable.",
      sentAt: null,
    };
  }
  return db;
}

/* -------------------------------------------------------------------------- */
/*  Lectura                                                                   */
/* -------------------------------------------------------------------------- */

function roleFromName(roleName) {
  return /admin/i.test(String(roleName || "")) ? "ADMIN" : "VIEWER";
}

async function readState() {
  const database = await ensureConnected();

  const [
    employeeResult,
    userResult,
    templateResult,
    intervalResult,
    planningResult,
    assignmentResult,
    novedadResult,
    auditResult,
    swapResult,
    notificationResult,
    snapshotResult,
    settingsResult,
    suggestionsResult,
  ] = await Promise.all([
    database.request().query(`
      SELECT EmpleadoId, ExternalId, NombreCompleto, Nombres, Apellidos, Documento, Correo, Telefono,
             FechaIngreso, Activo, FechaCreacion, Cargo, Area, CentroCosto, DiasVacaciones,
             AjusteVacaciones, TurnosExcluidosJson
      FROM dbo.Empleados WHERE ExternalId IS NOT NULL ORDER BY EmpleadoId;`),
    database.request().query(`
            SELECT u.UsuarioId, u.ExternalId, u.NombreUsuario, u.PasswordHash, u.NombreCompleto, u.Correo, u.Telefono,
              u.Activo, u.EmpleadoId, u.SessionVersion, r.Nombre AS RolNombre
      FROM dbo.Usuarios u
      LEFT JOIN dbo.Roles r ON r.RolId = u.RolId
      WHERE u.ExternalId IS NOT NULL ORDER BY u.UsuarioId;`),
    database.request().query(`
      SELECT TipoTurnoId, ExternalId, Codigo, Nombre, Descripcion, Grupo, IDsOrigenJson, Activo
      FROM dbo.TiposTurno WHERE ExternalId IS NOT NULL ORDER BY TipoTurnoId;`),
    database.request().query(`
      SELECT h.TipoTurnoId, h.DiaSemana, h.Secuencia,
             CONVERT(VARCHAR(5), h.HoraInicio, 108) AS HoraInicio,
             CONVERT(VARCHAR(5), h.HoraFin, 108) AS HoraFin,
             h.DiaFinOffset
      FROM dbo.HorariosTurno h
      INNER JOIN dbo.TiposTurno t ON t.TipoTurnoId = h.TipoTurnoId
      WHERE t.ExternalId IS NOT NULL
      ORDER BY h.TipoTurnoId, h.DiaSemana, h.Secuencia, h.HoraInicio;`),
    database.request().query(`
      SELECT PlanificacionId, ExternalId, Nombre, FechaInicio, FechaFin, Estado, CreadoPor,
             FechaCreacion, FechaPublicacion, AdvertenciasJson, TotalCreado
      FROM dbo.Planificaciones WHERE ExternalId IS NOT NULL ORDER BY PlanificacionId;`),
    database.request().query(`
      SELECT AsignacionId, ExternalId, PlanificacionId, EmpleadoId, TipoTurnoId, Fecha, PerfilHorario,
             Estado, Observacion, CreadoPor, FechaCreacion, Protegida, Origen, MinutosTrabajo,
             ActualizadoPor, FechaActualizacion, FechaPublicacion, UltimoCambioJson, IntervalosJson,
             SnapshotOrigenId
      FROM dbo.AsignacionesTurno WHERE ExternalId IS NOT NULL ORDER BY AsignacionId;`),
    database.request().query(`
      SELECT NovedadId, ExternalId, EmpleadoId, TipoNovedad, FechaInicio, FechaFin, Descripcion,
             Estado, RegistradoPor, SolicitanteNombre, FechaRegistro, RevisadoPor, NombreRevisor,
             FechaRevision, CanceladoPor, NombreCanceladoPor, FechaCancelacion
      FROM dbo.Novedades WHERE ExternalId IS NOT NULL ORDER BY NovedadId;`),
    database.request().query(`
      SELECT AuditoriaId, ExternalId, UsuarioId, UsuarioNombre, Accion, TablaAfectada, RegistroId,
             Detalle, Motivo, DatosAntesJson, DatosDespuesJson, FechaEvento
      FROM dbo.Auditoria WHERE ExternalId IS NOT NULL ORDER BY AuditoriaId;`),
    database.request().query(`
      SELECT SolicitudCambioId, ExternalId, Estado, PrimeraAsignacionId, SegundaAsignacionId,
             EmpleadoSolicitanteId, EmpleadoDestinoId, SolicitadoPor, NombreSolicitante, Motivo,
             FechaCreacion, RevisadoPor, NombreRevisor, FechaRevision
      FROM dbo.SolicitudesCambio ORDER BY SolicitudCambioId;`),
    database.request().query(`
      SELECT NotificacionId, ExternalId, Tipo, Mensaje, UsuarioId, EmpleadoId, Audiencia,
             ReferenciaId, LeidaEn, FechaCreacion
      FROM dbo.Notificaciones ORDER BY NotificacionId;`),
    database.request().query(`
      SELECT VersionId, ExternalId, Nombre, FechaDesde, FechaHasta, CreadoPor, NombreCreador,
             FechaCreacion, TurnosJson
      FROM dbo.VersionesPlanificacion ORDER BY VersionId;`),
    database.request()
      .input("clave", sql.NVarChar(100), SETTINGS_KEY)
      .query("SELECT ValorJson FROM dbo.Configuracion WHERE Clave = @clave;"),
    database.request()
      .input("clave", sql.NVarChar(100), SUGGESTIONS_KEY)
      .query("SELECT ValorJson FROM dbo.Configuracion WHERE Clave = @clave;"),
  ]);

  const employeeExtByPk = new Map();
  const employeeNameByPk = new Map();
  const employees = employeeResult.recordset.map((row) => {
    const id = row.ExternalId;
    const name =
      row.NombreCompleto ||
      [row.Nombres, row.Apellidos].filter(Boolean).join(" ").trim();
    employeeExtByPk.set(row.EmpleadoId, id);
    employeeNameByPk.set(row.EmpleadoId, name);
    return {
      id,
      name,
      firstName: row.Nombres || "",
      lastName: row.Apellidos || "",
      document: row.Documento || "",
      email: row.Correo || "",
      phone: row.Telefono || "",
      area: row.Area || "",
      position: row.Cargo || "",
      costCenterId: row.CentroCosto || "",
      vacationDaysPerYear: row.DiasVacaciones ?? 15,
      vacationDaysAdjustment: row.AjusteVacaciones ?? 0,
      excludedTemplateIds: parseJson(row.TurnosExcluidosJson, []),
      active: Boolean(row.Activo),
      createdAt: toIso(row.FechaCreacion),
    };
  });

  const userExtByPk = new Map();
  const users = userResult.recordset.map((row) => {
    const id = row.ExternalId;
    userExtByPk.set(row.UsuarioId, id);
    return {
      id,
      username: row.NombreUsuario,
      name: row.NombreCompleto || row.NombreUsuario,
      role: roleFromName(row.RolNombre),
      employeeId: employeeExtByPk.get(row.EmpleadoId) || null,
      password: parseJson(row.PasswordHash, null),
      email: row.Correo || "",
      phone: row.Telefono || "",
      sessionVersion: row.SessionVersion || 0,
      active: Boolean(row.Activo),
    };
  });

  const templateExtByPk = new Map();
  const templateNameByPk = new Map();
  const intervalsByTemplate = new Map();
  for (const row of intervalResult.recordset) {
    if (!intervalsByTemplate.has(row.TipoTurnoId)) intervalsByTemplate.set(row.TipoTurnoId, []);
    intervalsByTemplate.get(row.TipoTurnoId).push(row);
  }
  const templates = templateResult.recordset.map((row) => {
    const id = row.ExternalId;
    templateExtByPk.set(row.TipoTurnoId, id);
    templateNameByPk.set(row.TipoTurnoId, row.Nombre);
    const days = {};
    for (const interval of intervalsByTemplate.get(row.TipoTurnoId) || []) {
      const dayKey = String(interval.DiaSemana === 7 ? 0 : interval.DiaSemana);
      days[dayKey] ??= [];
      days[dayKey].push([
        interval.HoraInicio,
        `${interval.HoraFin}${interval.DiaFinOffset ? "+1" : ""}`,
      ]);
    }
    return {
      id,
      name: row.Nombre,
      group: row.Grupo || "",
      description: row.Descripcion || "",
      sourceIds: parseJson(row.IDsOrigenJson, {}),
      days,
    };
  });

  const planningExtByPk = new Map();
  const planningRuns = planningResult.recordset.map((row) => {
    const id = row.ExternalId;
    planningExtByPk.set(row.PlanificacionId, id);
    return {
      id,
      name: row.Nombre || `Planeación ${toDateOnly(row.FechaInicio)} a ${toDateOnly(row.FechaFin)}`,
      startDate: toDateOnly(row.FechaInicio),
      endDate: toDateOnly(row.FechaFin),
      status: toAppPlanningStatus(row.Estado),
      createdAt: toIso(row.FechaCreacion),
      publishedAt: toIso(row.FechaPublicacion),
      createdBy: userExtByPk.get(row.CreadoPor) || null,
      created: row.TotalCreado ?? 0,
      warnings: parseJson(row.AdvertenciasJson, []),
    };
  });

  const assignments = assignmentResult.recordset.map((row) => {
    const assignment = {
      id: row.ExternalId,
      employeeId: employeeExtByPk.get(row.EmpleadoId) || null,
      employeeName: employeeNameByPk.get(row.EmpleadoId) || "",
      templateId: templateExtByPk.get(row.TipoTurnoId) || null,
      templateName: templateNameByPk.get(row.TipoTurnoId) || "",
      group: row.PerfilHorario || "",
      date: toDateOnly(row.Fecha),
      intervals: parseJson(row.IntervalosJson, []),
      workMinutes: row.MinutosTrabajo ?? 0,
      status: row.Estado,
      source: row.Origen || "MANUAL",
      protected: Boolean(row.Protegida),
      createdAt: toIso(row.FechaCreacion),
      createdBy: userExtByPk.get(row.CreadoPor) || null,
    };
    if (row.PlanificacionId) assignment.planningRunId = planningExtByPk.get(row.PlanificacionId) || null;
    if (row.ActualizadoPor) assignment.updatedBy = userExtByPk.get(row.ActualizadoPor) || null;
    if (row.FechaActualizacion) assignment.updatedAt = toIso(row.FechaActualizacion);
    if (row.FechaPublicacion) assignment.publishedAt = toIso(row.FechaPublicacion);
    if (row.UltimoCambioJson) assignment.lastChange = parseJson(row.UltimoCambioJson, null);
    if (row.SnapshotOrigenId) assignment.restoredFromSnapshotId = row.SnapshotOrigenId;
    return assignment;
  });

  const availabilityEvents = novedadResult.recordset.map((row) => {
    const event = {
      id: row.ExternalId,
      employeeId: employeeExtByPk.get(row.EmpleadoId) || null,
      employeeName: employeeNameByPk.get(row.EmpleadoId) || "",
      type: row.TipoNovedad,
      startDate: toDateOnly(row.FechaInicio),
      endDate: toDateOnly(row.FechaFin),
      description: row.Descripcion || "",
      status: row.Estado,
      requestedBy: userExtByPk.get(row.RegistradoPor) || null,
      requesterName: row.SolicitanteNombre || "",
      createdAt: toIso(row.FechaRegistro),
      reviewedBy: userExtByPk.get(row.RevisadoPor) || null,
      reviewedAt: toIso(row.FechaRevision),
      cancelledBy: userExtByPk.get(row.CanceladoPor) || null,
      cancelledAt: toIso(row.FechaCancelacion),
    };
    if (row.NombreRevisor) event.reviewerName = row.NombreRevisor;
    if (row.NombreCanceladoPor) event.cancelledByName = row.NombreCanceladoPor;
    return event;
  });

  const history = auditResult.recordset.map((row) => ({
    id: row.ExternalId,
    action: row.Accion || "MODIFICACION_ASIGNACION",
    entityType: row.TablaAfectada === "AsignacionesTurno" ? "assignment" : row.TablaAfectada || "assignment",
    entityId: row.RegistroId || null,
    assignmentId:
      row.TablaAfectada === "AsignacionesTurno"
        ? row.RegistroId || null
        : null,
    userId: userExtByPk.get(row.UsuarioId) || null,
    userName: row.UsuarioNombre || "",
    at: toIso(row.FechaEvento),
    before: parseJson(row.DatosAntesJson, null),
    after: parseJson(row.DatosDespuesJson, null),
    reason: row.Motivo || row.Detalle || "",
  }));

  const swapRequests = swapResult.recordset.map((row) => ({
    id: row.ExternalId,
    status: row.Estado,
    firstAssignmentId: row.PrimeraAsignacionId || null,
    secondAssignmentId: row.SegundaAsignacionId || null,
    requesterEmployeeId: employeeExtByPk.get(row.EmpleadoSolicitanteId) || null,
    targetEmployeeId: employeeExtByPk.get(row.EmpleadoDestinoId) || null,
    requestedBy: userExtByPk.get(row.SolicitadoPor) || null,
    requesterName: row.NombreSolicitante || "",
    reason: row.Motivo || "",
    createdAt: toIso(row.FechaCreacion),
    reviewedBy: userExtByPk.get(row.RevisadoPor) || null,
    reviewedAt: toIso(row.FechaRevision),
  }));

  const notifications = notificationResult.recordset.map((row) => ({
    id: row.ExternalId,
    type: row.Tipo,
    message: row.Mensaje,
    userId: userExtByPk.get(row.UsuarioId) || null,
    employeeId: employeeExtByPk.get(row.EmpleadoId) || null,
    audience: row.Audiencia || null,
    relatedId: row.ReferenciaId || null,
    createdAt: toIso(row.FechaCreacion),
    readAt: toIso(row.LeidaEn),
  }));

  const planningSnapshots = snapshotResult.recordset.map((row) => ({
    id: row.ExternalId,
    name: row.Nombre,
    from: toDateOnly(row.FechaDesde),
    to: toDateOnly(row.FechaHasta),
    createdAt: toIso(row.FechaCreacion),
    createdBy: userExtByPk.get(row.CreadoPor) || null,
    creatorName: row.NombreCreador || "",
    assignments: parseJson(row.TurnosJson, []),
  }));

  const settings = settingsResult.recordset[0]
    ? parseJson(settingsResult.recordset[0].ValorJson, {})
    : undefined;
  const absenceReplacementSuggestions = suggestionsResult.recordset[0]
    ? parseJson(suggestionsResult.recordset[0].ValorJson, [])
    : [];

  return normalizeDb({
    users,
    employees,
    templates,
    assignments,
    availabilityEvents,
    planningRuns,
    settings,
    sessions: [],
    history,
    swapRequests,
    notifications,
    planningSnapshots,
    absenceReplacementSuggestions,
  });
}

async function readStateRevision(database) {
  const result = await database.request()
    .input("clave", sql.NVarChar(100), REVISION_KEY)
    .query("SELECT ValorJson FROM dbo.Configuracion WHERE Clave = @clave;");
  const revision = Number(parseJson(result.recordset[0]?.ValorJson, 0));
  return Number.isSafeInteger(revision) && revision >= 0 ? revision : 0;
}

/* -------------------------------------------------------------------------- */
/*  Escritura                                                                 */
/* -------------------------------------------------------------------------- */

function inferType(value) {
  if (typeof value === "boolean") return sql.Bit;
  if (typeof value === "number") return Number.isInteger(value) ? sql.Int : sql.Float;
  if (value instanceof Date) return sql.DateTime2;
  return sql.NVarChar(sql.MAX);
}

async function insertBatches(transaction, table, columns, rows, options = {}) {
  if (!rows.length) return [];
  const outputColumns = options.output || [];
  const types = options.types || {};
  const maxParameters = 1800;
  const rowsPerBatch = Math.max(
    1,
    Math.min(rows.length, Math.floor(maxParameters / columns.length)),
  );
  const records = [];
  for (let start = 0; start < rows.length; start += rowsPerBatch) {
    const batch = rows.slice(start, start + rowsPerBatch);
    const request = new sql.Request(transaction);
    let parameterIndex = 0;
    const valuesSql = batch
      .map(
        (row) =>
          `(${columns
            .map((column) => {
              const name = `p${parameterIndex++}`;
              const value = row[column] === undefined ? null : row[column];
              request.input(name, types[column] || inferType(value), value);
              return `@${name}`;
            })
            .join(", ")})`,
      )
      .join(", ");
    const outputSql = outputColumns.length
      ? `OUTPUT ${outputColumns.map((column) => `INSERTED.${column}`).join(", ")}`
      : "";
    const result = await request.query(`
      INSERT INTO dbo.${table} (${columns.map((column) => `[${column}]`).join(", ")})
      ${outputSql}
      VALUES ${valuesSql};`);
    if (outputColumns.length) records.push(...(result.recordset || []));
  }
  return records;
}

const DELETE_APP_STATE_SQL = `
DELETE FROM dbo.ExcepcionesHorario
 WHERE AsignacionId IN (SELECT AsignacionId FROM dbo.AsignacionesTurno WHERE ExternalId IS NOT NULL);
DELETE FROM dbo.Novedades WHERE ExternalId IS NOT NULL;
DELETE FROM dbo.Auditoria WHERE ExternalId IS NOT NULL;
DELETE FROM dbo.AsignacionesTurno WHERE ExternalId IS NOT NULL;
DELETE FROM dbo.Planificaciones WHERE ExternalId IS NOT NULL;
DELETE FROM dbo.HorariosTurno
 WHERE TipoTurnoId IN (SELECT TipoTurnoId FROM dbo.TiposTurno WHERE ExternalId IS NOT NULL);
DELETE FROM dbo.TiposTurno WHERE ExternalId IS NOT NULL;
DELETE FROM dbo.Usuarios WHERE ExternalId IS NOT NULL;
DELETE FROM dbo.Empleados WHERE ExternalId IS NOT NULL;
DELETE FROM dbo.SolicitudesCambio;
DELETE FROM dbo.Notificaciones;
DELETE FROM dbo.VersionesPlanificacion;
DELETE FROM dbo.Configuracion WHERE Clave = N'absence_replacement_suggestions';
`;

export async function loadDb() {
  const database = await ensureConnected();
  const existing = await database
    .request()
    .query("SELECT COUNT(*) AS total FROM dbo.Usuarios WHERE ExternalId IS NOT NULL;");
  const revision = await readStateRevision(database);
  if (!existing.recordset[0]?.total) {
    const initial = createInitialDb();
    stateRevisions.set(initial, revision);
    try {
      await saveDb(initial);
    } catch (error) {
      if (error.code !== "SQL_STATE_CONFLICT") throw error;
      return loadDb();
    }
    return normalizeDb(initial);
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const revisionBefore = await readStateRevision(database);
    const state = await readState();
    const revisionAfter = await readStateRevision(database);
    if (revisionBefore === revisionAfter) {
      stateRevisions.set(state, revisionAfter);
      return state;
    }
  }
  const error = new Error("Los datos cambiaron durante la lectura. Vuelve a cargar la aplicación.");
  error.code = "SQL_STATE_CONFLICT";
  throw error;
}

async function writeDbSnapshot(db, data) {
  data.sessions = [];
  const database = await ensureConnected();
  const transaction = new sql.Transaction(database);
  await transaction.begin();
  try {
    const revisionResult = await new sql.Request(transaction)
      .input("clave", sql.NVarChar(100), REVISION_KEY)
      .query("SELECT ValorJson FROM dbo.Configuracion WITH (UPDLOCK, HOLDLOCK) WHERE Clave = @clave;");
    const currentRevision = Number(parseJson(revisionResult.recordset[0]?.ValorJson, 0));
    const knownRevision = stateRevisions.get(db);
    // Un estado que nunca pasó por el adaptador (por ejemplo, un respaldo que
    // se acaba de restaurar) adopta la revisión actual en lugar de bloquearse.
    if (knownRevision !== undefined && currentRevision !== knownRevision) {
      const error = new Error("Otro proceso modificó los datos. Se recargó el estado; revisa y vuelve a intentar.");
      error.code = "SQL_STATE_CONFLICT";
      throw error;
    }
    await new sql.Request(transaction).batch(DELETE_APP_STATE_SQL);

    const roleResult = await new sql.Request(transaction)
      .query("SELECT RolId, Nombre FROM dbo.Roles;");
    const adminRoleId =
      roleResult.recordset.find((role) => /admin/i.test(role.Nombre))?.RolId ?? 1;
    const viewerRoleId =
      roleResult.recordset.find((role) => /vis|consult/i.test(role.Nombre))?.RolId ?? 2;

    // Empleados
    const employeeRows = data.employees.map((employee) => ({
      ExternalId: employee.id,
      NombreCompleto: employee.name || "",
      Nombres: employee.firstName || employee.name || "",
      Apellidos: employee.lastName || "",
      Documento: String(employee.document || "").trim() || null,
      Correo: employee.email || null,
      Telefono: employee.phone || null,
      FechaIngreso: toDateOnly(employee.startDate),
      Activo: employee.active !== false,
      FechaCreacion: toSqlDate(employee.createdAt) || new Date(),
      Cargo: employee.position || null,
      Area: employee.area || null,
      CentroCosto: employee.costCenterId || null,
      DiasVacaciones: Number.isFinite(Number(employee.vacationDaysPerYear))
        ? Number(employee.vacationDaysPerYear)
        : 15,
      AjusteVacaciones: Number.isFinite(Number(employee.vacationDaysAdjustment))
        ? Number(employee.vacationDaysAdjustment)
        : 0,
      TurnosExcluidosJson: jsonOrNull(employee.excludedTemplateIds || []),
    }));
    const employeeInserted = await insertBatches(
      transaction,
      "Empleados",
      [
        "ExternalId", "NombreCompleto", "Nombres", "Apellidos", "Documento", "Correo",
        "Telefono", "FechaIngreso", "Activo", "FechaCreacion", "Cargo", "Area",
        "CentroCosto", "DiasVacaciones", "AjusteVacaciones", "TurnosExcluidosJson",
      ],
      employeeRows,
      { output: ["EmpleadoId", "ExternalId"] },
    );
    const employeePkByExternal = new Map(
      employeeInserted.map((row) => [row.ExternalId, row.EmpleadoId]),
    );

    // Tipos de turno y sus intervalos
    const templateRows = data.templates.map((template) => ({
      ExternalId: template.id,
      Codigo: `APP_${template.id}`,
      Nombre: template.name,
      Descripcion: template.description || null,
      Grupo: template.group || null,
      IDsOrigenJson: jsonOrNull(template.sourceIds || {}),
      Activo: true,
    }));
    const templateInserted = await insertBatches(
      transaction,
      "TiposTurno",
      ["ExternalId", "Codigo", "Nombre", "Descripcion", "Grupo", "IDsOrigenJson", "Activo"],
      templateRows,
      { output: ["TipoTurnoId", "ExternalId"] },
    );
    const templatePkByExternal = new Map(
      templateInserted.map((row) => [row.ExternalId, row.TipoTurnoId]),
    );
    const intervalRows = [];
    for (const template of data.templates) {
      const typeId = templatePkByExternal.get(template.id);
      if (!typeId) continue;
      for (const [dayKey, dayIntervals] of Object.entries(template.days || {})) {
        const dayOfWeek = Number(dayKey);
        if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) continue;
        (dayIntervals || []).forEach((interval, index) => {
          const [startTime, rawEndTime] = interval;
          if (!startTime || !rawEndTime) return;
          const endsNextDay = String(rawEndTime).endsWith("+1");
          intervalRows.push({
            TipoTurnoId: typeId,
            PerfilHorario: template.group || "NORMAL",
            // SQL Server usa 1..7 (7 = domingo); la app usa 0..6 (0 = domingo).
            DiaSemana: dayOfWeek === 0 ? 7 : dayOfWeek,
            Secuencia: index,
            HoraInicio: String(startTime),
            HoraFin: String(rawEndTime).replace("+1", ""),
            DiaFinOffset: endsNextDay ? 1 : 0,
            Activo: true,
          });
        });
      }
    }
    await insertBatches(
      transaction,
      "HorariosTurno",
      ["TipoTurnoId", "PerfilHorario", "DiaSemana", "Secuencia", "HoraInicio", "HoraFin", "DiaFinOffset", "Activo"],
      intervalRows,
    );

    // Usuarios
    const userRows = data.users.map((user) => ({
      ExternalId: user.id,
      RolId: user.role === "ADMIN" ? adminRoleId : viewerRoleId,
      EmpleadoId: employeePkByExternal.get(user.employeeId) ?? null,
      NombreUsuario: user.username,
      PasswordHash: jsonOrNull(user.password || {}),
      NombreCompleto: user.name || user.username,
      Correo: user.email || null,
      Telefono: user.phone || null,
      Activo: user.active !== false,
      SessionVersion: Number.isSafeInteger(user.sessionVersion) ? user.sessionVersion : 0,
      DebeCambiarClave: false,
      FechaCreacion: toSqlDate(user.createdAt) || new Date(),
      UltimoAcceso: toSqlDate(user.lastLoginAt),
    }));
    await insertBatches(
      transaction,
      "Usuarios",
      ["ExternalId", "RolId", "EmpleadoId", "NombreUsuario", "PasswordHash", "NombreCompleto", "Correo", "Telefono", "Activo", "SessionVersion", "DebeCambiarClave", "FechaCreacion", "UltimoAcceso"],
      userRows,
      { output: ["UsuarioId", "ExternalId"] },
    );
    const userPkByExternal = new Map(
      (await new sql.Request(transaction)
        .query("SELECT UsuarioId, ExternalId FROM dbo.Usuarios WHERE ExternalId IS NOT NULL;"))
        .recordset.map((row) => [row.ExternalId, row.UsuarioId]),
    );

    // Planificaciones
    const planningRows = data.planningRuns.map((run) => ({
      ExternalId: run.id,
      Nombre: run.name || `Planeación ${run.startDate} a ${run.endDate}`,
      FechaInicio: toDateOnly(run.startDate),
      FechaFin: toDateOnly(run.endDate),
      Estado: toSqlPlanningStatus(run.status),
      CreadoPor: userPkByExternal.get(run.createdBy) ?? null,
      FechaCreacion: toSqlDate(run.createdAt) || new Date(),
      FechaPublicacion: toSqlDate(run.publishedAt),
      AdvertenciasJson: jsonOrNull(run.warnings || []),
      TotalCreado: Number.isFinite(Number(run.created)) ? Number(run.created) : 0,
    }));
    const planningInserted = await insertBatches(
      transaction,
      "Planificaciones",
      ["ExternalId", "Nombre", "FechaInicio", "FechaFin", "Estado", "CreadoPor", "FechaCreacion", "FechaPublicacion", "AdvertenciasJson", "TotalCreado"],
      planningRows,
      { output: ["PlanificacionId", "ExternalId"] },
    );
    const planningPkByExternal = new Map(
      planningInserted.map((row) => [row.ExternalId, row.PlanificacionId]),
    );

    // Asignaciones
    const assignmentRows = data.assignments
      .filter(
        (assignment) =>
          employeePkByExternal.has(assignment.employeeId) &&
          templatePkByExternal.has(assignment.templateId),
      )
      .map((assignment) => ({
        ExternalId: assignment.id,
        PlanificacionId: planningPkByExternal.get(assignment.planningRunId) ?? null,
        EmpleadoId: employeePkByExternal.get(assignment.employeeId),
        TipoTurnoId: templatePkByExternal.get(assignment.templateId),
        Fecha: toDateOnly(assignment.date),
        PerfilHorario: assignment.group || "NORMAL",
        Estado: assignment.status || "BORRADOR",
        Observacion: assignment.notes || null,
        CreadoPor: userPkByExternal.get(assignment.createdBy) ?? null,
        FechaCreacion: toSqlDate(assignment.createdAt) || new Date(),
        Protegida: Boolean(assignment.protected),
        Origen: assignment.source || "MANUAL",
        MinutosTrabajo: Number.isFinite(Number(assignment.workMinutes))
          ? Number(assignment.workMinutes)
          : 0,
        ActualizadoPor: userPkByExternal.get(assignment.updatedBy) ?? null,
        FechaActualizacion: toSqlDate(assignment.updatedAt),
        FechaPublicacion: toSqlDate(assignment.publishedAt),
        UltimoCambioJson: jsonOrNull(assignment.lastChange),
        IntervalosJson: jsonOrNull(assignment.intervals || []),
        SnapshotOrigenId: assignment.restoredFromSnapshotId || null,
      }));
    await insertBatches(
      transaction,
      "AsignacionesTurno",
      ["ExternalId", "PlanificacionId", "EmpleadoId", "TipoTurnoId", "Fecha", "PerfilHorario", "Estado", "Observacion", "CreadoPor", "FechaCreacion", "Protegida", "Origen", "MinutosTrabajo", "ActualizadoPor", "FechaActualizacion", "FechaPublicacion", "UltimoCambioJson", "IntervalosJson", "SnapshotOrigenId"],
      assignmentRows,
    );

    // Ausencias / novedades
    const novedadRows = data.availabilityEvents
      .filter((event) => employeePkByExternal.has(event.employeeId))
      .map((event) => ({
        ExternalId: event.id,
        EmpleadoId: employeePkByExternal.get(event.employeeId),
        AsignacionId: null,
        TipoNovedad: event.type,
        FechaInicio: toSqlDate(event.startDate) || new Date(),
        FechaFin: toSqlDate(event.endDate) || toSqlDate(event.startDate) || new Date(),
        Descripcion: event.description || "",
        Estado: event.status || "PENDIENTE",
        RegistradoPor: userPkByExternal.get(event.requestedBy) ?? null,
        SolicitanteNombre: event.requesterName || null,
        FechaRegistro: toSqlDate(event.createdAt) || new Date(),
        RevisadoPor: userPkByExternal.get(event.reviewedBy) ?? null,
        NombreRevisor: event.reviewerName || null,
        FechaRevision: toSqlDate(event.reviewedAt),
        CanceladoPor: userPkByExternal.get(event.cancelledBy) ?? null,
        NombreCanceladoPor: event.cancelledByName || null,
        FechaCancelacion: toSqlDate(event.cancelledAt),
      }));
    await insertBatches(
      transaction,
      "Novedades",
      ["ExternalId", "EmpleadoId", "AsignacionId", "TipoNovedad", "FechaInicio", "FechaFin", "Descripcion", "Estado", "RegistradoPor", "SolicitanteNombre", "FechaRegistro", "RevisadoPor", "NombreRevisor", "FechaRevision", "CanceladoPor", "NombreCanceladoPor", "FechaCancelacion"],
      novedadRows,
    );

    // Historial de cambios
    const auditRows = data.history.map((entry) => ({
      ExternalId: entry.id,
      UsuarioId: userPkByExternal.get(entry.userId) ?? null,
      UsuarioNombre: entry.userName || null,
      Accion: entry.action || "MODIFICACION_ASIGNACION",
      TablaAfectada:
        entry.entityType === "assignment"
          ? "AsignacionesTurno"
          : entry.entityType || "AsignacionesTurno",
      RegistroId: entry.entityId || entry.assignmentId || null,
      Detalle: String(entry.reason || "").slice(0, 2000),
      Motivo: String(entry.reason || "").slice(0, 500),
      DatosAntesJson: jsonOrNull(entry.before),
      DatosDespuesJson: jsonOrNull(entry.after),
      FechaEvento: toSqlDate(entry.at) || new Date(),
    }));
    await insertBatches(
      transaction,
      "Auditoria",
      ["ExternalId", "UsuarioId", "UsuarioNombre", "Accion", "TablaAfectada", "RegistroId", "Detalle", "Motivo", "DatosAntesJson", "DatosDespuesJson", "FechaEvento"],
      auditRows,
    );

    // Solicitudes de intercambio
    const swapRows = data.swapRequests.map((request) => ({
      ExternalId: request.id,
      Estado: request.status || "PENDIENTE",
      PrimeraAsignacionId: request.firstAssignmentId || null,
      SegundaAsignacionId: request.secondAssignmentId || null,
      EmpleadoSolicitanteId: employeePkByExternal.get(request.requesterEmployeeId) ?? null,
      EmpleadoDestinoId: employeePkByExternal.get(request.targetEmployeeId) ?? null,
      SolicitadoPor: userPkByExternal.get(request.requestedBy) ?? null,
      NombreSolicitante: request.requesterName || null,
      Motivo: String(request.reason || "").slice(0, 500),
      FechaCreacion: toSqlDate(request.createdAt) || new Date(),
      RevisadoPor: userPkByExternal.get(request.reviewedBy) ?? null,
      NombreRevisor: request.reviewerName || null,
      FechaRevision: toSqlDate(request.reviewedAt),
    }));
    await insertBatches(
      transaction,
      "SolicitudesCambio",
      ["ExternalId", "Estado", "PrimeraAsignacionId", "SegundaAsignacionId", "EmpleadoSolicitanteId", "EmpleadoDestinoId", "SolicitadoPor", "NombreSolicitante", "Motivo", "FechaCreacion", "RevisadoPor", "NombreRevisor", "FechaRevision"],
      swapRows,
    );

    // Notificaciones
    const notificationRows = data.notifications.map((notification) => ({
      ExternalId: notification.id,
      Tipo: notification.type || "AVISO",
      Mensaje: String(notification.message || "").slice(0, 1000),
      UsuarioId: userPkByExternal.get(notification.userId) ?? null,
      EmpleadoId: employeePkByExternal.get(notification.employeeId) ?? null,
      Audiencia: notification.audience || null,
      ReferenciaId: notification.relatedId || null,
      LeidaEn: toSqlDate(notification.readAt),
      FechaCreacion: toSqlDate(notification.createdAt) || new Date(),
    }));
    await insertBatches(
      transaction,
      "Notificaciones",
      ["ExternalId", "Tipo", "Mensaje", "UsuarioId", "EmpleadoId", "Audiencia", "ReferenciaId", "LeidaEn", "FechaCreacion"],
      notificationRows,
    );

    // Versiones de la planeación
    const snapshotRows = data.planningSnapshots.map((snapshot) => ({
      ExternalId: snapshot.id,
      Nombre: String(snapshot.name || "").slice(0, 200) || "Versión de planeación",
      FechaDesde: toDateOnly(snapshot.from),
      FechaHasta: toDateOnly(snapshot.to),
      CreadoPor: userPkByExternal.get(snapshot.createdBy) ?? null,
      NombreCreador: snapshot.creatorName || null,
      FechaCreacion: toSqlDate(snapshot.createdAt) || new Date(),
      TurnosJson: jsonOrNull(snapshot.assignments || []),
    }));
    await insertBatches(
      transaction,
      "VersionesPlanificacion",
      ["ExternalId", "Nombre", "FechaDesde", "FechaHasta", "CreadoPor", "NombreCreador", "FechaCreacion", "TurnosJson"],
      snapshotRows,
    );

    // Configuración general
    await new sql.Request(transaction)
      .input("clave", sql.NVarChar(100), SETTINGS_KEY)
      .input("valor", sql.NVarChar(sql.MAX), JSON.stringify(data.settings || {}))
      .query(`
        MERGE dbo.Configuracion WITH (HOLDLOCK) AS target
        USING (SELECT @clave AS Clave, @valor AS ValorJson) AS source
          ON target.Clave = source.Clave
        WHEN MATCHED THEN
          UPDATE SET ValorJson = source.ValorJson, ActualizadoEn = SYSUTCDATETIME()
        WHEN NOT MATCHED THEN
          INSERT (Clave, ValorJson) VALUES (source.Clave, source.ValorJson);`);

    await new sql.Request(transaction)
      .input("clave", sql.NVarChar(100), SUGGESTIONS_KEY)
      .input("valor", sql.NVarChar(sql.MAX), JSON.stringify(data.absenceReplacementSuggestions || []))
      .query(`
        MERGE dbo.Configuracion WITH (HOLDLOCK) AS target
        USING (SELECT @clave AS Clave, @valor AS ValorJson) AS source
          ON target.Clave = source.Clave
        WHEN MATCHED THEN
          UPDATE SET ValorJson = source.ValorJson, ActualizadoEn = SYSUTCDATETIME()
        WHEN NOT MATCHED THEN
          INSERT (Clave, ValorJson) VALUES (source.Clave, source.ValorJson);`);

    const nextRevision = currentRevision + 1;
    await new sql.Request(transaction)
      .input("clave", sql.NVarChar(100), REVISION_KEY)
      .input("valor", sql.NVarChar(sql.MAX), JSON.stringify(nextRevision))
      .query(`
        MERGE dbo.Configuracion WITH (HOLDLOCK) AS target
        USING (SELECT @clave AS Clave, @valor AS ValorJson) AS source
          ON target.Clave = source.Clave
        WHEN MATCHED THEN
          UPDATE SET ValorJson = source.ValorJson, ActualizadoEn = SYSUTCDATETIME()
        WHEN NOT MATCHED THEN
          INSERT (Clave, ValorJson) VALUES (source.Clave, source.ValorJson);`);

    await transaction.commit();
    stateRevisions.set(db, nextRevision);
  } catch (error) {
    try {
      await transaction.rollback();
    } catch {}
    throw error;
  }
}

export function saveDb(db) {
  const snapshot = normalizeDb(clone(db));
  const pendingWrite = writeQueue.then(() => writeDbSnapshot(db, snapshot));
  writeQueue = pendingWrite.catch(() => {});
  return pendingWrite;
}

export async function claimWeeklyScheduleDelivery(deliveryKey, now = new Date()) {
  const database = await ensureConnected();
  const transaction = new sql.Transaction(database);
  await transaction.begin();
  try {
    const request = new sql.Request(transaction)
      .input("clave", sql.NVarChar(200), deliveryKey)
      .input("now", sql.DateTime2, now);
    const result = await request.query(`
      SELECT Estado, ExpiraEn
      FROM dbo.EnviosPlaneacionSemanal WITH (UPDLOCK, HOLDLOCK)
      WHERE Clave = @clave;`);
    const existing = result.recordset[0];
    if (existing?.Estado === "ENVIADO" ||
      (existing?.Estado === "ENVIANDO" && existing.ExpiraEn > now)) {
      await transaction.commit();
      return false;
    }
    await new sql.Request(transaction)
      .input("clave", sql.NVarChar(200), deliveryKey)
      .input("expiresAt", sql.DateTime2, new Date(now.getTime() + 10 * 60 * 1000))
      .query(`
        MERGE dbo.EnviosPlaneacionSemanal WITH (HOLDLOCK) AS target
        USING (SELECT @clave AS Clave) AS source
          ON target.Clave = source.Clave
        WHEN MATCHED THEN
          UPDATE SET Estado = N'ENVIANDO', ExpiraEn = @expiresAt, EnviadoEn = NULL
        WHEN NOT MATCHED THEN
          INSERT (Clave, Estado, ExpiraEn) VALUES (source.Clave, N'ENVIANDO', @expiresAt);`);
    await transaction.commit();
    return true;
  } catch (error) {
    try { await transaction.rollback(); } catch {}
    throw error;
  }
}

export async function finishWeeklyScheduleDelivery(deliveryKey, sentAt = new Date()) {
  const database = await ensureConnected();
  await database.request()
    .input("clave", sql.NVarChar(200), deliveryKey)
    .input("sentAt", sql.DateTime2, sentAt)
    .query(`
      UPDATE dbo.EnviosPlaneacionSemanal
      SET Estado = N'ENVIADO', ExpiraEn = NULL, EnviadoEn = @sentAt
      WHERE Clave = @clave;`);
}

export async function releaseWeeklyScheduleDelivery(deliveryKey) {
  const database = await ensureConnected();
  await database.request()
    .input("clave", sql.NVarChar(200), deliveryKey)
    .query(`
      UPDATE dbo.EnviosPlaneacionSemanal
      SET Estado = N'FALLIDO', ExpiraEn = NULL
      WHERE Clave = @clave AND Estado = N'ENVIANDO';`);
}

/* -------------------------------------------------------------------------- */
/*  Recuperación de contraseña                                                */
/* -------------------------------------------------------------------------- */

export async function createPasswordReset({
  userId,
  channel,
  destination,
  codeHash,
  ip = null,
  ttlMinutes = 10,
}) {
  const database = await ensureConnected();
  await database
    .request()
    .input("usuario", sql.NVarChar(64), userId)
    .query(`
      UPDATE dbo.RestablecimientosPassword
      SET UsadoEn = SYSUTCDATETIME()
      WHERE UsuarioExternalId = @usuario AND UsadoEn IS NULL;`);
  await database.request().query(`
    DELETE FROM dbo.RestablecimientosPassword
    WHERE SolicitadoEn < DATEADD(DAY, -2, SYSUTCDATETIME())
       OR (UsadoEn IS NOT NULL AND UsadoEn < DATEADD(DAY, -2, SYSUTCDATETIME()));`);
  const result = await database
    .request()
    .input("usuario", sql.NVarChar(64), userId)
    .input("canal", sql.NVarChar(20), channel)
    .input("destino", sql.NVarChar(200), destination)
    .input("codigo", sql.Char(64), codeHash)
    .input("minutos", sql.Int, Math.max(1, Math.min(60, Number(ttlMinutes) || 10)))
    .input("ip", sql.NVarChar(64), ip)
    .query(`
      INSERT INTO dbo.RestablecimientosPassword
        (UsuarioExternalId, Canal, Destino, CodigoHash, ExpiraEn, IpSolicitante)
      OUTPUT INSERTED.RestablecimientoId
      VALUES (@usuario, @canal, @destino, @codigo, DATEADD(MINUTE, @minutos, SYSUTCDATETIME()), @ip);`);
  return result.recordset[0]?.RestablecimientoId ?? null;
}

export async function getActivePasswordReset(userId) {
  const database = await ensureConnected();
  const result = await database
    .request()
    .input("usuario", sql.NVarChar(64), userId)
    .query(`
      SELECT TOP 1 RestablecimientoId, Canal, Destino, CodigoHash, Intentos, SolicitadoEn, ExpiraEn
      FROM dbo.RestablecimientosPassword
      WHERE UsuarioExternalId = @usuario
        AND UsadoEn IS NULL
        AND ExpiraEn > SYSUTCDATETIME()
      ORDER BY RestablecimientoId DESC;`);
  return result.recordset[0] || null;
}

export async function incrementPasswordResetAttempts(resetId) {
  const database = await ensureConnected();
  await database
    .request()
    .input("id", sql.BigInt, resetId)
    .query(`
      UPDATE dbo.RestablecimientosPassword
      SET Intentos = Intentos + 1
      WHERE RestablecimientoId = @id;`);
}

export async function consumePasswordReset(resetId) {
  const database = await ensureConnected();
  await database
    .request()
    .input("id", sql.BigInt, resetId)
    .query(`
      UPDATE dbo.RestablecimientosPassword
      SET UsadoEn = SYSUTCDATETIME()
      WHERE RestablecimientoId = @id;`);
}

export async function invalidatePasswordResets(userId) {
  const database = await ensureConnected();
  await database
    .request()
    .input("usuario", sql.NVarChar(64), userId)
    .query(`
      UPDATE dbo.RestablecimientosPassword
      SET UsadoEn = SYSUTCDATETIME()
      WHERE UsuarioExternalId = @usuario AND UsadoEn IS NULL;`);
}

export async function clearAll() {
  const database = await ensureConnected();
  const transaction = new sql.Transaction(database);
  await transaction.begin();
  try {
    await new sql.Request(transaction).batch(DELETE_APP_STATE_SQL);
    await new sql.Request(transaction)
      .input("clave", sql.NVarChar(100), SETTINGS_KEY)
      .query("DELETE FROM dbo.Configuracion WHERE Clave = @clave;");
    await transaction.commit();
  } catch (error) {
    try {
      await transaction.rollback();
    } catch {}
    throw error;
  }
}

export async function closeDb() {
  if (pool) {
    await pool.close();
    pool = null;
  }
}

export function getDbInfo() {
  const instanceName = process.env.SQLSERVER_INSTANCE;
  return {
    server: instanceName ? `${SQLSERVER_SERVER}\\${instanceName}` : `${SQLSERVER_SERVER},${process.env.SQLSERVER_PORT || 1433}`,
    dbName: SQLSERVER_DATABASE,
    driver: "sqlserver",
  };
}
