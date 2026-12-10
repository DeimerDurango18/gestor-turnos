# Gestor de Turnos

Aplicación web para administrar colaboradores, configurar jornadas y planificar turnos rotativos. Incluye generación de borradores, gestión de ausencias, reportes y exportaciones compatibles con GeoVictoria.

El proyecto está organizado en dos áreas principales: **backend** (API y lógica de negocio) y **frontend** (interfaz web). El backend utiliza Node.js, NestJS y SQL Server; la interfaz combina React y Vite con módulos existentes que se están migrando gradualmente.

> **Estado:** MVP en desarrollo. Valida las reglas de operación y la normativa laboral con tu organización antes de usar las planificaciones como definitivas.

## Funcionalidades principales

- Administración de colaboradores, usuarios, jornadas y asignaciones.
- Generación y publicación de planificaciones de hasta 90 días.
- Solicitudes y revisión de vacaciones, permisos y otras ausencias.
- Validación de cobertura, reportes y exportación a Excel, calendario `.ics` y GeoVictoria.
- Notificaciones por correo SMTP y SMS con Twilio o un webhook.
- Control de acceso por roles y persistencia en SQL Server.

## Requisitos

- Node.js 20 o superior y npm.
- SQL Server accesible y una base de datos `GestorTurnos`.
- Un navegador actualizado.

## Inicio rápido

1. Abre una terminal en la raíz del proyecto.
2. Crea tu configuración local a partir de la plantilla:

```powershell
Copy-Item .env.example .env
```

3. Edita `.env` con los datos de conexión a SQL Server, un `JWT_SECRET` seguro y la configuración del administrador inicial.
4. Instala dependencias e inicia la aplicación:

```bash
npm ci
npm start
```

5. Abre `http://127.0.0.1:3000`.

En Windows también puedes iniciar el servidor con `INICIAR.bat`. No agregues `.env` al repositorio ni compartas sus valores.

### Configuración del administrador inicial

No se publican credenciales de acceso en este README. Antes de inicializar una base de datos nueva, configura `INITIAL_ADMIN_USERNAME`, `INITIAL_ADMIN_NAME` y `INITIAL_ADMIN_PASSWORD` en `.env`; la contraseña debe tener al menos 16 caracteres. `INITIAL_ADMIN_EMAIL` y `INITIAL_ADMIN_PHONE` son opcionales. Guarda las credenciales de forma segura y no las incluyas en capturas, documentación ni commits.

## Contenido

- [Funcionalidades implementadas](#funcionalidades-implementadas)
- [Arquitectura](#arquitectura-actual-y-migración-gradual)
- [Configuración](#configuración)
- [API principal](#api-principal)
- [SQL Server](#sql-server)
- [Recuperación de contraseña](#recuperación-de-contraseña)
- [Comprobación y pruebas](#comprobación)
- [Pendientes antes de producción](#pendientes-antes-de-producción)

## Funcionalidades implementadas

- Inicio de sesión con dos roles.
- Contraseñas almacenadas mediante `scrypt`.
- API con control de permisos en backend.
- Dashboard con indicadores y próximos turnos.
- Alta y desactivación de colaboradores.
- Importación masiva CSV con validación y omisión segura de duplicados.
- Catálogo de jornadas basado en los turnos y códigos del Excel de planificación.
- Asignación manual por empleado, fecha y tipo de jornada.
- Calendario tabular con filtros de fecha.
- Generación automática de borradores de hasta 90 días.
- Configuración de cantidad semanal de puestos por patrón.
- Edición administrativa del nombre, horario por día, hasta dos intervalos diarios e IDs de Excel de cada turno.
- Distribución heurística que considera carga horaria acumulada, noches y domingos.
- Protección contra sobrescritura: el generador agrega asignaciones libres y no reemplaza las existentes.
- Los turnos bloqueados requieren confirmación explícita para modificarse o desbloquearse.
- Publicación de borradores.
- Envío automático por SMTP del mismo reporte semanal que se exporta, cada sábado a la hora y zona configuradas.
- Envío manual del reporte semanal a una selección de colaboradores activos con correo válido. El archivo adjunto incluye el directorio completo del equipo, sus datos de contacto y asignaciones publicadas de mañana y tarde; omite noches y colaboradores asignados exclusivamente a ellas.
- Exportación de calendario `.ics` personal compatible con Outlook, Google Calendar y Apple Calendar.
- Bloqueo/desbloqueo y edición de asignaciones.
- Intercambio de turnos de un mismo día entre dos colaboradores.
- Edición individual de colaborador, fecha, turno y estado de una asignación.
- Registro básico de modificaciones.
- Creación, edición y eliminación de usuarios administradores y usuarios de solo consulta. Los administradores pueden modificar cualquier cuenta; siempre debe quedar al menos un administrador activo.
- Recuperación de contraseña autoservicio con código de 6 dígitos enviado únicamente al correo o celular registrado del usuario. El código vence en 10 minutos, admite 5 intentos y las solicitudes tienen rate limiting.
- Solicitudes de vacaciones, permisos, incapacidades, licencias, días compensatorios y otras ausencias.
- Revisión de solicitudes por un administrador, con prevención y resolución de conflictos con turnos existentes.
- Las ausencias aprobadas bloquean la asignación manual y automática; las pendientes no bloquean la planeación.
- Los colaboradores solo reciben asignaciones publicadas y no pueden escribir turnos; sí pueden solicitar y consultar sus propias ausencias.
- Reportes por período con resumen por colaborador, cobertura diaria, rollups semanales/mensuales y alertas.
- Exportación real a `.xlsx` de planeación, ausencias, colaboradores, reporte y ficha individual.
- Exportación en los tres formatos de carga masiva de GeoVictoria (diario, semanal y mensual).
- Reportes de cobertura, carga y equidad con alertas por período.
- Revocación de sesiones al cerrar sesión o cambiar una contraseña; los tokens expiran a las 12 horas.
- Control optimista de concurrencia en SQL Server para detectar ediciones hechas por otra instancia.

## Jornadas basadas en `Planificacion_Turnos_Noviembre.xlsx`

Los intervalos están guardados como segmentos independientes para representar almuerzos y pausas.

| Patrón | Horario resumido |
|---|---|
| Mañana 1 | Lunes 06:00–12:00 y 13:00–15:00; martes-viernes 06:00–12:00 y 13:00–14:30; sábado 06:00–10:00. |
| Mañana 2 | Lunes 07:30–13:00 y 14:00–16:30; martes-viernes 07:30–13:00 y 14:00–16:00; sábado 07:30–11:30. |
| Mañana 3 | Lunes-viernes como Mañana 2; sábado 09:00–13:00. |
| Jornada completa con domingo | Lunes-viernes como Mañana 2; sábado 13:00–17:00; domingo 07:00–13:00 y 14:00–22:00. |
| Turno sin sábado | Lunes-viernes como Mañana 2. |
| Tarde | Lunes 13:00–18:00 y 19:00–22:00; martes-viernes 13:00–18:00 y 19:00–21:30; sábado 17:00–21:00. |
| Tarde 1 | Lunes-viernes como Tarde; sábado 09:00–13:00. |
| Noche | Sábado 21:00–06:00 del día siguiente abre el ciclo; domingo y lunes-viernes 21:00–06:00. Cierra el sábado siguiente a las 06:00 (7 noches). |

La configuración también conserva los códigos ID del archivo de planificación: 197/620/565 para Mañana 1; 2/33/225 para Mañana 2; 2/33/16 para Mañana 3; 2/33/528/-1 para la jornada dominical; 468/573/1039 para Tarde; y 1539 para Noche. Los códigos aparecen en Configuración junto a cada patrón.

**Tarde:** se precargan dos puestos: `Tarde` y `Tarde 1`, para respetar que deben existir dos personas en el turno de tarde. Sus sábados son diferentes según el Excel.

**Noche (ciclo de sábado a sábado):** se modela como jornada 21:00–06:00 del día siguiente. El ciclo real son **7 noches consecutivas**: inicia el sábado a las 21:00, sigue el domingo y las noches de lunes a viernes, y termina el sábado siguiente a las 06:00. En ese momento otra persona inicia el ciclo con las noches de sábado y domingo.

Quien va a iniciar la noche ese sábado trabaja las mañanas de lunes a viernes de la semana previa con el turno **`sin-sábado`** y no cubre el sábado de día. Al cerrar el ciclo descansa el fin de semana y en la semana siguiente pasa a la tarde (transición obligatoria noche → tarde). El generador precalcula la rotación para todo el período, evita repetir al mismo nocturno en ciclos consecutivos y acumula la equidad noche sin reiniciarla. Las noches del ciclo son una excepción de negocio: no disparan avisos de descanso semanal, días consecutivos ni horas límite. El directorio semanal de líneas de atención no muestra turnos nocturnos ni incluye a quienes solo tengan asignaciones de noche.

En **Configuración > Horarios e IDs de los turnos**, selecciona **Editar horario e IDs** para modificar nombre, descripción, ID del Excel y horario de cada día. Cada día admite hasta dos intervalos, por ejemplo `07:30–13:00` y `14:00–16:00`; deja las horas vacías para indicar un día libre. Para jornadas que terminan después de medianoche, marca **+1 día** en el intervalo correspondiente. Los cambios se guardan en SQL Server y se utilizan tanto en asignaciones manuales como en la generación automática.

## Exportación e integración con GeoVictoria

La aplicación mantiene su propio modelo de planeación, pero los archivos de salida replican las plantillas de carga masiva de GeoVictoria. Se soportan tres formatos:

| Formato | Columnas | Uso |
|---|---|---|
| Asignación masiva de turnos | `Rut`, `ID Turno`, `Día`, `Mes`, `Año`, `ID Centro de Costo` | Asignar turnos día por día. |
| Carga masiva de planificación semanal | `ID`, `Fecha de inicio`, `L`, `M`, `Mi`, `J`, `V`, `S`, `D` | Planificar semanas completas desde el lunes. |
| Carga masiva de planificaciones mensual | `DNI`, `1` … `31` | Planificar un mes completo por colaborador. |

Reglas de generación:

- El **RUT/DNI** se toma del campo `document` del colaborador y se normaliza quitando puntos, guiones y espacios (`12.345.678-9` → `123456789`). Debe cargarse el RUT real; los documentos `DEMO-001` solo sirven para pruebas.
- El **ID Turno** se toma del ID configurado para el día de la semana en **Configuración → Horarios e IDs**. Un turno sin ID para ese día no se exporta y se reporta como incidencia.
- El **ID Centro de Costo** se toma del colaborador (`costCenterId`) y, si está vacío, del valor global configurado en **Configuración → Integración con GeoVictoria**.
- El **turno de descanso** es opcional. Si se configura, se usa en los días sin asignación de las exportaciones semanal y mensual.
- La exportación semanal de líneas de atención usa la plantilla `HORARIOS`, conserva el formato verde y los iconos de llamada y WhatsApp, comienza en lunes y muestra las asignaciones publicadas de mañana y tarde. Omite las noches y a quienes solo tienen asignaciones nocturnas. La exportación mensual genera una fila por colaborador y mes, con 31 columnas de día.
- Los archivos de importación no llevan fila de título: el encabezado queda en la fila 1. Si hay incidencias, se agrega una hoja adicional `Incidencias` sin alterar la primera hoja.
- El panel **Reportes → Exportación para GeoVictoria** muestra filas exportables, turnos del período, colaboradores activos y advertencias antes de descargar.

## Reglas importantes de planeación

- El rango de generación admite entre 1 y 90 días desde el formulario (el motor acepta hasta 180 días para procesos internos).
- La generación crea asignaciones `BORRADOR` agrupadas en una ejecución visible en el **Historial de borradores generados**.
- **Cobertura obligatoria:** 1 persona en noche de lunes a viernes, el sábado normal y el domingo normal; 2 en tarde de lunes a viernes; el resto del personal disponible se distribuye en los turnos de mañana. El sábado se asignan las mañanas según el patrón semanal, el acompañamiento adicional 09:00–13:00 (`Mañana 3`), la segunda persona de tarde 09:00–13:00 (`Tarde 1`), el bloque 17:00–21:00 de quien vuelve de noche y la franja 13:00–17:00 del responsable del domingo. Las dos personas de 09:00–13:00 deben ser distintas. Los colaboradores disponibles participan el sábado salvo las excepciones del relevo nocturno; las ausencias y restricciones no se fuerzan y se notifican. Los domingos normales y los festivos operativos tienen **un único responsable especial** de 14 horas; el festivo operativo no lleva noche. Todo es configurable en **Configuración → Cobertura diaria obligatoria**.
- **Ciclo nocturno y rotación:** el ciclo inicia el sábado a las 21:00 y termina el sábado siguiente a las 06:00. Quien lo inicia trabaja `sin-sábado` de lunes a viernes en la semana previa y no cubre el sábado de día; quien cierra no recibe otro turno el sábado y pasa a tarde la semana siguiente. La equidad considera el historial de mañanas 1 y 2, tardes, noches, sábados, domingos, festivos y cada bloque sabatino especial.
- **Sábados:** Mañana 1 trabaja 06:00–10:00 y los demás puestos de mañana siguen el patrón semanal 07:30–11:30. Se asigna un acompañamiento adicional 09:00–13:00 a una persona distinta de la segunda persona de tarde (`Tarde 1`), quien también trabaja 09:00–13:00. El responsable del domingo, elegido del patrón de mañana 07:30, trabaja 13:00–17:00; quien vuelve de noche trabaja 17:00–21:00. Quien inicia la noche tiene solo su turno nocturno desde las 21:00. Los turnos respetan ausencias, exclusiones y la rotación histórica.
- **Domingos y festivos:** si el festivo no opera, el día queda cerrado y no genera turnos. Si opera, se asigna un solo responsable con la jornada especial (`lunes-festivo` o `domingo-especial`). Si un lunes festivo sigue al domingo asignado, ambas jornadas se asignan al mismo colaborador; si no está disponible el lunes, no se rota a otra persona y se informa la incidencia.
- No reemplaza asignaciones existentes ni modifica las publicadas o bloqueadas; las descuenta de la cobertura y busca otras personas para completarla.
- La generación solo agrega combinaciones empleado/fecha que estén libres y es idempotente: repetir el mismo período no duplica turnos.
- Si un turno publicado se cruza con una ausencia aprobada, no cuenta como cobertura: se reporta como conflicto y se genera un reemplazo si hay personal disponible.
- El historial de generaciones muestra el rango cubierto por cada borrador en formato día/mes/año y permite **Publicar**, **Desactivar** (devuelve los turnos publicados a borrador), **Ver** (descarga el Excel de la programación de esa generación, con una hoja por mes basada en `backend/data/monthly_report_template.xlsx` y una hoja de notas) y **Borrar**. El Excel omite los bloques semanales completamente fuera del rango; en las semanas parciales, los días fuera del rango quedan en blanco. Al borrar una generación se eliminan también todos sus turnos asignados a colaboradores, incluidos los publicados, bloqueados o protegidos: la interfaz pide confirmación mostrando esas cantidades, el servidor exige `cascade: true` para ejecutarlo y la eliminación de turnos publicados queda registrada en el historial y se notifica al personal.
- El turno de tarde tiene dos puestos precargados (`Tarde` y `Tarde 1`).
- El algoritmo es heurístico y no constituye una garantía matemática de equidad ni de cumplimiento legal.
- **Sin reserva de descansos:** el generador solo asigna horarios. No deja de asignar por descanso entre jornadas, días consecutivos, descanso semanal ni horas máximas, y no reserva días libres por trabajar el domingo. Los valores de `maxWeeklyHours`, `minRestHours`, `maxConsecutiveDays` y `minWeeklyRestDays` son de referencia y solo producen avisos no críticos; el administrador ajusta descansos y ausencias manualmente.
- Si no hay personal suficiente, se generan alertas de cobertura.
- **Validación de publicación:** antes de publicar (por generación, por selección, masiva o por cambio de estado), el servidor ejecuta `validateCoverage` sobre el rango afectado. Si hay incidencias críticas (noche/tarde incompletas, domingo sin responsable, día cerrado con turnos, ausencia ignorada, doble turno, solapamiento nocturno, etc.) responde `409` y no publica. Un administrador puede forzar la publicación indicando `force: true` y un motivo de al menos 5 caracteres; el motivo queda registrado en el historial de cada asignación. Los avisos no críticos (horas, descansos, días consecutivos) no bloquean.

## Roles

### Administrador

Puede administrar empleados, usuarios, horarios, configuración, asignaciones, generar planeaciones, publicar borradores, bloquear turnos y consultar el calendario completo.

### Colaborador (solo consulta)

Puede consultar la planeación publicada y enviar solicitudes de ausencia para el colaborador asociado a su cuenta. Las solicitudes quedan pendientes hasta que un administrador las revise. No puede modificar turnos ni acceder a operaciones administrativas.

## Arquitectura actual y migración gradual

El punto de entrada de producción ahora es NestJS y el inicio de sesión nuevo está en React. Para conservar las funciones existentes durante el traslado, la API y las pantallas que aún no se han migrado usan un adaptador temporal hacia la implementación anterior. Todo el código nuevo está escrito en JavaScript/JSX:

```text
gestor-turnos/
├── backend/
│   ├── data/                 # Plantillas e imágenes usadas por el backend
│   ├── database/             # Migraciones y referencia del esquema SQL Server
│   ├── scripts/              # Verificación de API y generación de migraciones
│   ├── src/
│   │   ├── legacy/           # Módulos y servidor anterior, en migración gradual
│   │   ├── modulos/          # Estado, ciclo de vida y adaptador temporal
│   │   └── principal.js      # Arranque NestJS y montaje de la interfaz
│   └── test/                 # Pruebas con node:test
├── frontend/
│   ├── legacy/               # Pantallas operativas anteriores, pendientes de migrar
│   ├── scripts/              # Auditoría de la interfaz anterior
│   └── src/                  # React + Vite e inicio de sesión
├── .env.example
├── INICIAR.bat
├── package.json
└── README.md
```

`npm start` levanta NestJS en el puerto `3000` (o el valor de `PORT`). Las rutas actuales, la persistencia SQL Server y las pantallas anteriores continúan funcionando a través del adaptador de compatibilidad. React se sirve en `/interfaz/` después de compilarla; su inicio de sesión comparte el token con las pantallas anteriores. El planificador, colaboradores, ausencias, reportes y demás vistas todavía deben migrarse a módulos NestJS y pantallas React; el adaptador se retirará conforme se trasladen.

Para desarrollar la nueva interfaz, inicia API y Vite en terminales separadas:

```bash
npm run dev:api       # NestJS y API compatible en http://localhost:3000
npm run dev:interfaz  # React/Vite en http://localhost:5173/interfaz/
```

Vite reenvía `/api` al servidor NestJS. `npm run build:interfaz` genera el paquete optimizado de React para `/interfaz/`. `npm run start:legacy` queda disponible para arrancar el servidor anterior por separado cuando se necesite.

Nodemailer conserva el envío SMTP existente. Los SMS configurados con `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` y `TWILIO_FROM_NUMBER` se envían ahora con el SDK oficial de Twilio; el webhook documentado sigue disponible como alternativa.

## Configuración

Copia `.env.example` a `.env` y ajusta los valores. Una base de datos nueva requiere configurar `INITIAL_ADMIN_USERNAME`, `INITIAL_ADMIN_NAME` y una contraseña de al menos 16 caracteres. Variables principales:

- `PORT`: puerto HTTP (predeterminado `3000`).
- `APP_BASE_URL`: URL base usada en los enlaces de recuperación de contraseña (por ejemplo `https://turnos.ejemplo.com`). En local puede ser `http://localhost:3000`.
- `JWT_SECRET`: clave privada para firmar tokens. Debe cambiarse antes de despliegue.
- `INITIAL_ADMIN_USERNAME`, `INITIAL_ADMIN_NAME`, `INITIAL_ADMIN_PASSWORD`: cuenta administradora inicial; son obligatorios al inicializar una base de datos nueva y la contraseña debe tener al menos 16 caracteres.
- `SQLSERVER_SERVER`: servidor o IP (por ejemplo `127.0.0.1`).
- `SQLSERVER_PORT`: puerto TCP (por defecto `1433`).
- `SQLSERVER_DATABASE`: nombre de la base (por defecto `GestorTurnos`).
- `SQLSERVER_USER`: usuario de SQL Server.
- `SQLSERVER_PASSWORD`: contraseña de SQL Server.
- `SQLSERVER_ENCRYPT` y `SQLSERVER_TRUST_SERVER_CERTIFICATE`: ajustes TLS.
- `SQLSERVER_INSTANCE`: nombre de instancia (por ejemplo `SQLEXPRESS`). Si se usa, omite `SQLSERVER_PORT`.
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`: servidor y cuenta para los correos semanales y para los códigos de recuperación de contraseña. Sin SMTP configurado, la aplicación inicia normalmente, pero no envía correos.
- `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`: envío de códigos de recuperación por SMS mediante Twilio.
- `SMS_WEBHOOK_URL`, `SMS_WEBHOOK_TOKEN`: alternativa a Twilio; recibe un `POST` JSON con `{ "to": "...", "message": "..." }`.
- `INITIAL_ADMIN_EMAIL`, `INITIAL_ADMIN_PHONE`: contactos iniciales del administrador creado en el primer arranque (opcionales).

Ejemplo en PowerShell:

```powershell
$env:PORT=3000
$env:JWT_SECRET="una-clave-larga-y-aleatoria"
npm start
```

## API principal

| Método | Endpoint | Acceso |
|---|---|---|
| POST | `/api/auth/login` | Público |
| GET | `/api/auth/me` | Autenticado |
| POST | `/api/auth/password-reset/request` | Público: envía código al contacto registrado |
| POST | `/api/auth/password-reset/confirm` | Público: valida código y cambia la contraseña |
| GET | `/api/employees` | Autenticado |
| POST | `/api/employees` | Administrador |
| POST | `/api/employees/import` | Administrador: CSV, máximo 1.000 filas y 5 MB |
| PATCH | `/api/employees/:id` | Administrador |
| GET | `/api/templates` | Autenticado |
| PATCH | `/api/templates/:id` | Administrador: editar nombre, horarios e IDs |
| GET/PATCH | `/api/settings` | Lectura autenticada / administrador |
| GET/POST | `/api/availability` | Usuario: propias / administrador: todas; crear solicitud autenticada |
| PATCH | `/api/availability/:id` | Administrador: aprobar o rechazar |
| GET | `/api/assignments` | Admin: todas; colaborador: publicadas |
| POST | `/api/assignments` | Administrador |
| PATCH/DELETE | `/api/assignments/:id` | Administrador |
| POST | `/api/assignments/swap` | Administrador: intercambio del mismo día |
| GET | `/api/reports/summary?from=&to=` | Administrador |
| GET | `/api/reports/geovictoria?from=&to=` | Administrador: diagnóstico de exportación |
| GET | `/api/export/assignments.xlsx?from=&to=` | Autenticado (según visibilidad) |
| GET | `/api/export/absences.xlsx?from=&to=` | Autenticado (según visibilidad) |
| GET | `/api/export/employees.xlsx` | Autenticado |
| GET | `/api/export/employee/:id.xlsx` | Administrador |
| GET | `/api/export/calendar.ics?from=&to=&employeeId=` | Autenticado; colaborador propio o administrador seleccionado |
| GET | `/api/export/report.xlsx?from=&to=` | Administrador |
| GET | `/api/export/geovictoria/daily.xlsx?from=&to=` | Administrador |
| GET | `/api/export/geovictoria/weekly.xlsx?from=&to=` | Administrador |
| GET | `/api/export/geovictoria/monthly.xlsx?from=&to=` | Administrador |
| POST | `/api/planning/generate` | Administrador |
| POST | `/api/planning/publish` | Administrador |
| GET/POST | `/api/users` | Administrador |
| PATCH | `/api/users/:id` | Administrador |

Las rutas protegidas reciben `Authorization: Bearer <token>`.

## SQL Server

La aplicación usa las tablas relacionales existentes en la base `GestorTurnos`:

| Tabla | Uso en la aplicación |
|---|---|
| `Roles` | Perfiles `Administrador` y `Visor`. |
| `Empleados` | Colaboradores. |
| `Usuarios` | Cuentas de acceso, rol, contraseña (`scrypt` en JSON) y versión de sesión. |
| `TiposTurno` | Patrones de jornada. |
| `HorariosTurno` | Intervalos por día de cada patrón. |
| `Planificaciones` | Ejecuciones del generador. |
| `AsignacionesTurno` | Turnos asignados por colaborador y fecha. |
| `Novedades` | Vacaciones, permisos, incapacidades y demás ausencias. |
| `Auditoria` | Historial de modificaciones de asignaciones. |
| `Configuracion` | Configuración general en formato JSON. |
| `SolicitudesCambio` | Intercambios de turnos. |
| `Notificaciones` | Avisos internos. |
| `VersionesPlanificacion` | Copias de seguridad de la planeación. |

Para enlazar el modelo de la aplicación con el esquema relacional se agrega una columna `ExternalId` a las tablas principales y algunas columnas de detalle (por ejemplo, intervalos y protegido). La aplicación intenta aplicar estos cambios automáticamente al iniciar. Si el usuario de SQL Server no tiene permisos de DDL, ejecuta una vez con un usuario administrador:

```bash
sqlcmd -S .\SQLEXPRESS -E -C -I -d GestorTurnos -i backend\database\migrate.sql
```

El script `backend/database/migrate.sql` es idempotente. `backend/database/schema.sql` describe el modelo de referencia.

En **Configuración > Envío semanal por correo** activa el envío y define la hora y zona horaria IANA (por ejemplo `America/Bogota`). La programación debe estar publicada para que aparezca en el archivo. El servidor debe estar ejecutándose ese sábado y tener SMTP configurado en `.env`; se envía el mismo directorio semanal exportado a cada colaborador activo que tenga correo válido. El archivo incluye nombres, área, teléfono, correo, turnos publicados e iconos de contacto, sin asignaciones nocturnas ni colaboradores que solo cubran noche. La aplicación registra entregas por semana para evitar duplicados. El asunto y el archivo cubren de lunes a domingo de la semana siguiente.

En **Colaboradores > Importar CSV** se admiten separadores coma o punto y coma y encabezados como `Nombre`, `Nombres`, `Apellidos`, `Documento`, `Correo`, `Teléfono`, `Área`, `Cargo` y `Centro de costo`. Las filas duplicadas por documento o correo se omiten, los existentes no se modifican. Para el calendario, filtra las fechas y, si eres administrador, selecciona un colaborador antes de descargar `.ics`.

La tabla `Usuarios.PasswordHash` no acepta una contraseña en texto plano: almacena JSON con `salt` y `hash` calculados con `scrypt`. Para restablecerla directamente en SQL, genera ese hash con una herramienta de confianza y actualiza también `SessionVersion = SessionVersion + 1`; así se invalidan tokens emitidos previamente.

## Recuperación de contraseña

En la pantalla de inicio de sesión, **¿Olvidaste tu contraseña?** inicia el flujo autoservicio:

1. El usuario escribe su usuario, correo o celular.
2. La aplicación busca una cuenta activa y resuelve el contacto registrado: primero `Usuarios.Correo`/`Usuarios.Telefono` y, si no existen, `Empleados.Correo`/`Empleados.Telefono` del colaborador enlazado.
3. Envía un código de 6 dígitos por correo (SMTP) o SMS (Twilio o webhook). Nunca se envía a una dirección o número escrito en el formulario. El correo incluye además un enlace que abre directamente el formulario para crear la nueva contraseña.
4. El usuario ingresa el código y su nueva contraseña, o abre el enlace recibido y completa el formulario. El código vence a los 10 minutos, admite 5 intentos y se invalida al usarse o al solicitar uno nuevo. Al cambiarla se incrementa `SessionVersion`, por lo que se cierran las sesiones anteriores.

Las solicitudes tienen rate limiting por IP e identificador. Los códigos se guardan como hash HMAC en `RestablecimientosPassword`, nunca en texto plano. Los contactos se administran en **Usuarios > Editar** (correo y celular).

Para envío real configure `SMTP_*` para correo y, para SMS, `TWILIO_*` o `SMS_WEBHOOK_URL`/`SMS_WEBHOOK_TOKEN`. Sin transporte configurado, en desarrollo el código se imprime en la consola del servidor y la respuesta lo indica; en producción el endpoint responde 503.

### Microsoft 365 rechaza la autenticación SMTP

Si el servidor registra `535 5.7.139 Authentication unsuccessful ... Contact your administrator`, Microsoft 365 no está aceptando autenticación básica o SMTP AUTH para esa cuenta. El formulario y el enlace de recuperación funcionan; lo que falla es la entrega del correo. Para habilitarla, un administrador de Microsoft 365 debe:

1. Abrir **Microsoft 365 admin center > Usuarios > Usuarios activos**, seleccionar la cuenta, entrar en **Correo > Aplicaciones de correo** y habilitar **SMTP autenticado**.
2. O ejecutar en Exchange Online PowerShell: `Set-CASMailbox -Identity cuenta@dominio.com -SmtpClientAuthenticationDisabled $false`.
3. Usar `SMTP_HOST=smtp.office365.com`, `SMTP_PORT=587` y `SMTP_SECURE=false`.

Si la organización exige MFA/OAuth o bloquea la autenticación básica, solicite a TI una cuenta de servicio con SMTP AUTH, un relay autorizado o una API de correo transaccional con el dominio verificado. No se debe desactivar MFA para hacer funcionar el envío.

## Seguridad y entrega

- No incluyas `.env`, `.git`, `node_modules`, la carpeta `backups/` ni archivos temporales (`.zip`, `tmp-*`, `test_*.txt`) en paquetes de entrega. `.gitignore` y `.dockerignore` ya los excluyen.
- `.env.example` contiene únicamente valores ficticios. Si un `.env` real se compartió por error, rota la contraseña de SQL Server, el `JWT_SECRET`, la contraseña del administrador inicial y las credenciales SMTP/SMS.
- Las credenciales reales deben configurarse en el servidor, nunca en el repositorio ni en capturas o diagnósticos.

## Pendientes antes de producción

1. (Opcional) Definir límites de referencia de carga laboral (`maxWeeklyHours`, `minRestHours`, `maxConsecutiveDays`, `minWeeklyRestDays`); el generador no los aplica, solo generan avisos para la revisión manual.
2. Validar si la jornada especial dominical y sus recargos están correctamente parametrizados por la organización.
3. Validar envíos SMTP en el servidor y dominio reales de la organización.
4. Ejecutar pruebas de concurrencia contra la instancia real de SQL Server.
5. Validar con el administrador de GeoVictoria los IDs de turno, centros de costo y el tratamiento de ausencias en la carga masiva.
6. Validar reglas de noches, cobertura, descansos y normativa laboral con operación y nómina.
7. Agregar exportación PDF y validar con seguridad de la información la entrega real de correos/SMS y la política de contraseñas.

## Comprobación

```bash
npm run check
npm test
node backend/scripts/_coverage_audit.mjs --from=2026-11-09 --to=2026-11-22
npm start
```

`npm test` ejecuta las pruebas del motor de planeación, el validador de cobertura, utilidades de calendario, escritor XLSX, reportes generales y exportaciones GeoVictoria.

`backend/scripts/_coverage_audit.mjs` valida la cobertura de la base de datos (por defecto la semana actual) con las mismas reglas del servidor. Termina con código 1 si hay incidencias críticas y muestra los avisos no bloqueantes.

La aplicación es una base funcional para pruebas controladas. No se recomienda utilizar la planeación automática como programación laboral definitiva hasta validar las reglas nocturnas, cobertura, descansos y restricciones legales con el responsable de operación.
