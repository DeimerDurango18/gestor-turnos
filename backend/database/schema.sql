/*
  ESQUEMA DE REFERENCIA - BASE DE DATOS GestorTurnos (SQL Server)

  La base de datos ya existe en el equipo. La aplicación NO crea las tablas
  principales: usa el esquema relacional existente en español. El script
  ejecutable que agrega las columnas y tablas auxiliares es:

      backend/database/migrate.sql

  Ejecútalo con un usuario administrador cuando el usuario de la aplicación no
  tenga permisos de DDL:

      sqlcmd -S .\SQLEXPRESS -E -C -I -d GestorTurnos -i backend\database\migrate.sql

  El script es idempotente.

  TABLAS PRINCIPALES (esquema existente)
  ---------------------------------------------------------------------------
  Roles
    RolId INT IDENTITY PK, Nombre NVARCHAR(80) UNIQUE, Descripcion NVARCHAR(200)
    Valores iniciales: Administrador, Visor.

  Empleados
    EmpleadoId INT IDENTITY PK, Documento NVARCHAR(60) UNIQUE,
    Nombres NVARCHAR(200), Apellidos NVARCHAR(200), Correo NVARCHAR(200),
    Telefono NVARCHAR(50), FechaIngreso DATE, Activo BIT, FechaCreacion DATETIME2
    Extensiones de la app: ExternalId, NombreCompleto, Cargo, Area,
    CentroCosto, DiasVacaciones, AjusteVacaciones, TurnosExcluidosJson.

  Usuarios
    UsuarioId INT IDENTITY PK, RolId INT FK Roles, EmpleadoId INT FK Empleados,
    NombreUsuario NVARCHAR(120) UNIQUE, PasswordHash NVARCHAR(510),
    NombreCompleto NVARCHAR(200), Correo NVARCHAR(200), Activo BIT,
    DebeCambiarClave BIT, FechaCreacion DATETIME2, UltimoAcceso DATETIME2
    Extensiones de la app: ExternalId, SessionVersion.
    PasswordHash guarda un JSON con { salt, hash } calculado con scrypt.

  TiposTurno
    TipoTurnoId INT IDENTITY PK, Codigo NVARCHAR(60) UNIQUE, Nombre NVARCHAR(120),
    Descripcion NVARCHAR(500), Color NVARCHAR(20), Activo BIT
    Extensiones de la app: ExternalId, Grupo, IDsOrigenJson.
    Los patrones de la app usan Codigo = 'APP_' + id del patrón.

  HorariosTurno
    HorarioTurnoId INT IDENTITY PK, TipoTurnoId INT FK TiposTurno,
    PerfilHorario NVARCHAR(60), DiaSemana TINYINT (1..7, 7 = domingo),
    HoraInicio TIME, HoraFin TIME, DiaFinOffset TINYINT, Activo BIT
    Extensión de la app: Secuencia.
    Cada fila representa un intervalo; un día puede tener hasta dos.

  Planificaciones
    PlanificacionId INT IDENTITY PK, Nombre NVARCHAR(200), FechaInicio DATE,
    FechaFin DATE, Estado NVARCHAR(40), CreadoPor INT FK Usuarios,
    FechaCreacion DATETIME2, FechaPublicacion DATETIME2
    Extensiones de la app: ExternalId, AdvertenciasJson, TotalCreado.
    Estados de corrida admitidos: BORRADOR, PUBLICADA, MIXTO, CERRADA.
    MIXTO indica publicación parcial y no es un estado de asignación.

  AsignacionesTurno
    AsignacionId BIGINT IDENTITY PK, PlanificacionId INT FK Planificaciones,
    EmpleadoId INT FK Empleados, TipoTurnoId INT FK TiposTurno, Fecha DATE,
    PerfilHorario NVARCHAR(60), Estado NVARCHAR(40), Observacion NVARCHAR(600),
    CreadoPor INT FK Usuarios, FechaCreacion DATETIME2
    Extensiones de la app: ExternalId, Protegida, Origen, MinutosTrabajo,
    ActualizadoPor, FechaActualizacion, FechaPublicacion, UltimoCambioJson,
    IntervalosJson, SnapshotOrigenId.
    Índice único filtrado: (EmpleadoId, Fecha) WHERE Estado <> 'CANCELADO'.
    Estados admitidos: ASIGNADO, CONFIRMADO, CANCELADO, BORRADOR, PUBLICADO,
    BLOQUEADO.

  Novedades
    NovedadId BIGINT IDENTITY PK, EmpleadoId INT FK Empleados,
    AsignacionId BIGINT FK AsignacionesTurno, TipoNovedad NVARCHAR(80),
    FechaInicio DATETIME2, FechaFin DATETIME2, Descripcion NVARCHAR(1000),
    Estado NVARCHAR(40), RegistradoPor INT FK Usuarios, FechaRegistro DATETIME2
    Extensiones de la app: ExternalId, SolicitanteNombre, RevisadoPor,
    NombreRevisor, FechaRevision, CanceladoPor, NombreCanceladoPor,
    FechaCancelacion.
    Estados: PENDIENTE, APROBADA, RECHAZADA, CANCELADA.

  Auditoria
    AuditoriaId BIGINT IDENTITY PK, UsuarioId INT FK Usuarios, Accion NVARCHAR(120),
    TablaAfectada NVARCHAR(256), RegistroId NVARCHAR(120), Detalle NVARCHAR(2000),
    FechaEvento DATETIME2, DireccionIP NVARCHAR(64)
    Extensiones de la app: ExternalId, DatosAntesJson, DatosDespuesJson, Motivo,
    UsuarioNombre.

  ExcepcionesHorario
    Tabla existente para excepciones puntuales. La app la conserva y la limpia
    cuando se eliminan asignaciones propias.

  TABLAS AUXILIARES CREADAS POR LA APP
  ---------------------------------------------------------------------------
  Configuracion
    Clave NVARCHAR(100) PK, ValorJson NVARCHAR(MAX), ActualizadoEn DATETIME2
    Guarda la configuración bajo 'settings', la revisión optimista bajo
    '__application_revision' y las sugerencias de reemplazo bajo
    'absence_replacement_suggestions'.

  SolicitudesCambio
    SolicitudCambioId BIGINT IDENTITY PK, ExternalId NVARCHAR(64) UNIQUE,
    Estado, PrimeraAsignacionId, SegundaAsignacionId, EmpleadoSolicitanteId,
    EmpleadoDestinoId, SolicitadoPor, NombreSolicitante, Motivo, FechaCreacion,
    RevisadoPor, NombreRevisor, FechaRevision

  Notificaciones
    NotificacionId BIGINT IDENTITY PK, ExternalId NVARCHAR(64) UNIQUE, Tipo,
    Mensaje, UsuarioId, EmpleadoId, Audiencia, ReferenciaId, LeidaEn, FechaCreacion

  VersionesPlanificacion
    VersionId BIGINT IDENTITY PK, ExternalId NVARCHAR(64) UNIQUE, Nombre,
    FechaDesde, FechaHasta, CreadoPor, NombreCreador, FechaCreacion, TurnosJson

  EnviosPlaneacionSemanal
    Clave NVARCHAR(200) PK (semana + empleado), Estado NVARCHAR(20),
    ExpiraEn DATETIME2, EnviadoEn DATETIME2

  RELACIÓN CON EL MODELO DE LA APLICACIÓN
  ---------------------------------------------------------------------------
  - Cada fila administrada por la app tiene un ExternalId (UUID) que coincide
    con el id usado por el frontend y la API.
  - Las filas sin ExternalId (por ejemplo, datos semilla) no se leen ni se
    modifican.
  - Al guardar, la app sincroniza el estado completo dentro de una transacción:
    elimina sus filas, las vuelve a insertar y conserva los datos ajenos.
  - Una revisión bloqueada en SQL Server detecta escrituras concurrentes entre
    instancias y evita sobrescrituras silenciosas.
  - Los días de la semana se convierten entre el formato de la app (0 = domingo,
    6 = sábado) y el de SQL Server (1 = lunes, 7 = domingo).
*/

-- Consulta de verificación del esquema.
SELECT
  t.name AS Tabla,
  c.name AS Columna,
  ty.name AS Tipo,
  c.max_length AS Longitud,
  c.is_nullable AS PermiteNulo
FROM sys.tables t
JOIN sys.columns c ON c.object_id = t.object_id
JOIN sys.types ty ON ty.user_type_id = c.user_type_id
WHERE t.name IN (
  'Empleados', 'Usuarios', 'Roles', 'TiposTurno', 'HorariosTurno',
  'Planificaciones', 'AsignacionesTurno', 'Novedades', 'Auditoria',
  'ExcepcionesHorario', 'Configuracion', 'SolicitudesCambio',
  'Notificaciones', 'VersionesPlanificacion'
)
ORDER BY t.name, c.column_id;
