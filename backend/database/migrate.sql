/*
  Migración de esquema para la base de datos GestorTurnos.

  La aplicación usa las tablas relacionales existentes (Empleados, Usuarios,
  TiposTurno, HorariosTurno, Planificaciones, AsignacionesTurno, Novedades,
  Auditoria) y agrega columnas de enlace (ExternalId) y tablas auxiliares.

  Ejecuta este script con un usuario administrador de SQL Server, por ejemplo:

    sqlcmd -S .\SQLEXPRESS -E -C -I -d GestorTurnos -i backend\database\migrate.sql

  El script es idempotente: puede ejecutarse varias veces sin duplicar cambios.
*/

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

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
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Empleados_ExternalId' AND object_id = OBJECT_ID(N'dbo.Empleados'))
  CREATE UNIQUE INDEX UX_Empleados_ExternalId ON dbo.Empleados(ExternalId) WHERE ExternalId IS NOT NULL;
GO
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
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Empleados_Documento' AND object_id = OBJECT_ID(N'dbo.Empleados'))
  CREATE UNIQUE INDEX UX_Empleados_Documento ON dbo.Empleados(Documento)
    WHERE Documento IS NOT NULL AND Documento <> N'';
GO
IF COL_LENGTH(N'dbo.Usuarios', N'ExternalId') IS NULL
  ALTER TABLE dbo.Usuarios ADD ExternalId NVARCHAR(64) NULL;
GO
IF COL_LENGTH(N'dbo.Usuarios', N'SessionVersion') IS NULL
  ALTER TABLE dbo.Usuarios ADD SessionVersion INT NOT NULL DEFAULT 0;
GO
IF COL_LENGTH(N'dbo.Usuarios', N'Telefono') IS NULL
  ALTER TABLE dbo.Usuarios ADD Telefono NVARCHAR(50) NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Usuarios_ExternalId' AND object_id = OBJECT_ID(N'dbo.Usuarios'))
  CREATE UNIQUE INDEX UX_Usuarios_ExternalId ON dbo.Usuarios(ExternalId) WHERE ExternalId IS NOT NULL;
GO
IF COL_LENGTH(N'dbo.TiposTurno', N'ExternalId') IS NULL
BEGIN
  ALTER TABLE dbo.TiposTurno
    ADD ExternalId NVARCHAR(64) NULL,
        Grupo NVARCHAR(80) NULL,
        IDsOrigenJson NVARCHAR(MAX) NULL;
END;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_TiposTurno_ExternalId' AND object_id = OBJECT_ID(N'dbo.TiposTurno'))
  CREATE UNIQUE INDEX UX_TiposTurno_ExternalId ON dbo.TiposTurno(ExternalId) WHERE ExternalId IS NOT NULL;
GO
IF COL_LENGTH(N'dbo.HorariosTurno', N'Secuencia') IS NULL
  ALTER TABLE dbo.HorariosTurno ADD Secuencia TINYINT NOT NULL DEFAULT 0;
GO
IF EXISTS (SELECT 1 FROM sys.key_constraints WHERE name = N'UQ_Horarios_PerfilDia' AND parent_object_id = OBJECT_ID(N'dbo.HorariosTurno'))
  ALTER TABLE dbo.HorariosTurno DROP CONSTRAINT UQ_Horarios_PerfilDia;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Horarios_TipoDia' AND object_id = OBJECT_ID(N'dbo.HorariosTurno'))
  CREATE INDEX IX_Horarios_TipoDia ON dbo.HorariosTurno(TipoTurnoId, DiaSemana, Secuencia);
GO
IF COL_LENGTH(N'dbo.Planificaciones', N'ExternalId') IS NULL
BEGIN
  ALTER TABLE dbo.Planificaciones
    ADD ExternalId NVARCHAR(64) NULL,
        AdvertenciasJson NVARCHAR(MAX) NULL,
        TotalCreado INT NULL;
END;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Planificaciones_ExternalId' AND object_id = OBJECT_ID(N'dbo.Planificaciones'))
  CREATE UNIQUE INDEX UX_Planificaciones_ExternalId ON dbo.Planificaciones(ExternalId) WHERE ExternalId IS NOT NULL;
GO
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
GO
ALTER TABLE dbo.AsignacionesTurno ALTER COLUMN PlanificacionId INT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Asignaciones_ExternalId' AND object_id = OBJECT_ID(N'dbo.AsignacionesTurno'))
  CREATE UNIQUE INDEX UX_Asignaciones_ExternalId ON dbo.AsignacionesTurno(ExternalId) WHERE ExternalId IS NOT NULL;
GO
-- La aplicación maneja estados propios (BORRADOR, PUBLICADO, BLOQUEADO) que se
-- suman a los estados originales del esquema.
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_Asign_Estado' AND parent_object_id = OBJECT_ID(N'dbo.AsignacionesTurno'))
  ALTER TABLE dbo.AsignacionesTurno DROP CONSTRAINT CK_Asign_Estado;
GO
ALTER TABLE dbo.AsignacionesTurno WITH CHECK
  ADD CONSTRAINT CK_Asign_Estado CHECK (
    Estado IN (N'ASIGNADO', N'CONFIRMADO', N'CANCELADO', N'BORRADOR', N'PUBLICADO', N'BLOQUEADO')
  );
GO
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
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Novedades_ExternalId' AND object_id = OBJECT_ID(N'dbo.Novedades'))
  CREATE UNIQUE INDEX UX_Novedades_ExternalId ON dbo.Novedades(ExternalId) WHERE ExternalId IS NOT NULL;
GO
IF COL_LENGTH(N'dbo.Auditoria', N'ExternalId') IS NULL
BEGIN
  ALTER TABLE dbo.Auditoria
    ADD ExternalId NVARCHAR(64) NULL,
        DatosAntesJson NVARCHAR(MAX) NULL,
        DatosDespuesJson NVARCHAR(MAX) NULL,
        Motivo NVARCHAR(500) NULL,
        UsuarioNombre NVARCHAR(200) NULL;
END;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Auditoria_ExternalId' AND object_id = OBJECT_ID(N'dbo.Auditoria'))
  CREATE UNIQUE INDEX UX_Auditoria_ExternalId ON dbo.Auditoria(ExternalId) WHERE ExternalId IS NOT NULL;
GO
IF OBJECT_ID(N'dbo.Configuracion', N'U') IS NULL
  CREATE TABLE dbo.Configuracion (
    Clave NVARCHAR(100) NOT NULL PRIMARY KEY,
    ValorJson NVARCHAR(MAX) NOT NULL,
    ActualizadoEn DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
  );
GO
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
GO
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
GO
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
GO
IF OBJECT_ID(N'dbo.EnviosPlaneacionSemanal', N'U') IS NULL
  CREATE TABLE dbo.EnviosPlaneacionSemanal (
    Clave NVARCHAR(200) NOT NULL PRIMARY KEY,
    Estado NVARCHAR(20) NOT NULL,
    ExpiraEn DATETIME2 NULL,
    EnviadoEn DATETIME2 NULL
  );
GO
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
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Restablecimientos_Usuario' AND object_id = OBJECT_ID(N'dbo.RestablecimientosPassword'))
  CREATE INDEX IX_Restablecimientos_Usuario ON dbo.RestablecimientosPassword(UsuarioExternalId, UsadoEn, ExpiraEn);
GO
