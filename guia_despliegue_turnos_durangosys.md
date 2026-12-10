# Guía de despliegue del Gestor de Turnos en `turnos.durangosys.com`

**Objetivo:** publicar el Gestor de Turnos en Internet mediante el
subdominio `https://turnos.durangosys.com`, usando Node.js y Microsoft
SQL Server 2022.

> Esta guía es una plantilla operativa. Los nombres reales de la base de
> datos, variables de entorno, comandos de inicio, puertos y rutas deben
> confirmarse en el proyecto antes de ejecutar el despliegue. No copies
> valores de ejemplo como si fueran credenciales reales.

------------------------------------------------------------------------

## 1. Arquitectura objetivo

La arquitectura recomendada es:

``` text
Usuarios de Internet
        |
        v
https://turnos.durangosys.com
        |
        v
DNS: turnos.durangosys.com -> IP pública del VPS
        |
        v
Firewall del VPS (80/443 públicos; SSH restringido)
        |
        v
Nginx + certificado TLS
        |
        v
Aplicación Node.js (puerto interno, por ejemplo 3000)
        |
        v
SQL Server 2022 (red privada; nunca exponer 1433 a Internet)
```

El VPS debe permanecer encendido y conectado a Internet. No se
recomienda que la aplicación en producción dependa de SQL Server
instalado en un computador personal: si ese computador se apaga, pierde
conexión o cambia su IP, el aplicativo dejará de funcionar.

### Decisión importante sobre SQL Server

Antes de contratar el VPS, confirmar:

-   Edición instalada: Express, Developer, Standard u otra.
-   Versión exacta y nivel de actualización de SQL Server 2022.
-   Tamaño de las bases de datos.
-   Requisitos de licencia para producción.
-   Compatibilidad de la edición con el sistema operativo y el método de
    instalación elegidos.

**No asumir que SQL Server Developer puede utilizarse en producción:**
es una edición destinada a desarrollo y pruebas. Express tiene límites
de recursos y tamaño. Standard/Enterprise requieren licenciamiento
aplicable.

Hay dos opciones válidas:

1.  **VPS Windows:** mantener SQL Server 2022 en Windows y ejecutar
    Node.js en el mismo servidor o en otro servidor privado. Es la ruta
    más familiar si la instalación actual depende de componentes propios
    de Windows.
2.  **VPS Linux:** ejecutar Node.js en Linux y SQL Server 2022 en una
    instalación Linux/contenedor compatible, únicamente después de
    verificar la matriz oficial de soporte de Microsoft, la edición y la
    licencia.

Si se separan aplicación y base de datos, utilizar una red privada entre
servidores o una VPN. No publicar SQL Server directamente en Internet.

------------------------------------------------------------------------

## 2. Información que se debe recopilar antes de empezar

### 2.1 Datos del proyecto

Desde la carpeta raíz del proyecto en Windows, recopilar:

``` powershell
Get-Content .\package.json
git remote -v
git status
```

Identificar:

-   URL del repositorio GitHub.
-   Comando de instalación.
-   Comando de compilación, si existe.
-   Comando de inicio de producción.
-   Puerto que utiliza el backend.
-   Carpeta de frontend compilado, si existe.
-   Archivo de configuración de conexión a SQL Server.
-   Variables de entorno requeridas.
-   Si frontend y backend se ejecutan juntos o por separado.

No compartir públicamente archivos `.env`, contraseñas, tokens, claves
ni cadenas de conexión completas.

### 2.2 Identificar SQL Server

Ejecutar en SQL Server Management Studio:

``` sql
SELECT
    @@VERSION AS VersionCompleta,
    SERVERPROPERTY('Edition') AS Edicion,
    SERVERPROPERTY('ProductVersion') AS VersionProducto,
    SERVERPROPERTY('ProductLevel') AS NivelProducto;
```

Listar bases de datos de usuario:

``` sql
SELECT
    name AS BaseDatos,
    state_desc AS Estado,
    recovery_model_desc AS ModeloRecuperacion
FROM sys.databases
WHERE database_id > 4
ORDER BY name;
```

Consultar tamaño:

``` sql
EXEC sp_helpdb;
```

Registrar el nombre de la base de datos que utiliza el Gestor de Turnos
y confirmar que no depende de otras bases, jobs, linked servers,
archivos externos o procedimientos instalados manualmente.

### 2.3 Revisar el dominio

Entrar al panel del proveedor donde se administra `durangosys.com` y
confirmar que se pueden editar los registros DNS.

No modificar los registros existentes del dominio raíz (`@`) ni `www` si
no es necesario. Solo se añadirá el registro del subdominio `turnos`.

------------------------------------------------------------------------

## 3. Preparar el proyecto para producción

### 3.1 Comprobar que funciona localmente

Antes de migrar, probar en Windows:

-   Inicio de sesión.
-   Creación y edición de usuarios.
-   Roles y permisos.
-   Creación, asignación y consulta de turnos.
-   Reglas de rotación y horarios.
-   Persistencia de cambios después de cerrar y abrir sesión.
-   Conexión con SQL Server.

Resolver errores antes del despliegue.

### 3.2 Configurar el puerto

El servidor Node.js debe escuchar en el puerto definido por una variable
de entorno y aceptar conexiones desde el proxy inverso. Patrón habitual:

``` js
const PORT = Number(process.env.PORT || 3000);

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Servidor escuchando en el puerto ${PORT}`);
});
```

Adaptar el ejemplo al framework real del proyecto. No pegarlo en
PowerShell: es código JavaScript que debe ir en el archivo del servidor.

### 3.3 Variables de entorno

La aplicación debe leer la configuración desde variables de entorno, no
desde valores escritos directamente en el código.

Ejemplo ilustrativo:

``` env
NODE_ENV=production
PORT=3000

DB_SERVER=sql
DB_PORT=1433
DB_NAME=NOMBRE_REAL_BASE
DB_USER=USUARIO_APP
DB_PASSWORD=CAMBIAR_POR_UN_SECRETO_LARGO
DB_ENCRYPT=true
DB_TRUST_SERVER_CERTIFICATE=false

SESSION_SECRET=CAMBIAR_POR_UN_SECRETO_ALEATORIO_LARGO
```

Los nombres dependen de cómo esté programado el proyecto. Si utiliza una
variable única como `DATABASE_URL` o una cadena `SQL_CONNECTION_STRING`,
conservar el formato que espera el código.

Recomendaciones:

-   Crear secretos únicos para producción.
-   No subir `.env` al repositorio.
-   Añadir `.env`, archivos de certificados y respaldos a `.gitignore`.
-   Crear un `.env.example` sin secretos para documentar las variables
    necesarias.
-   No reutilizar contraseñas de usuarios personales o administrativos.

### 3.4 Revisar `.gitignore`

Como mínimo, revisar que excluya:

``` gitignore
node_modules/
.env
.env.*
!.env.example
*.log
logs/
backups/
*.bak
```

No borrar reglas que el proyecto necesite. Verificar que ningún secreto
haya sido subido anteriormente al repositorio; si se publicó, rotar la
credencial.

### 3.5 Preparar GitHub

Guardar los cambios y subirlos a la rama de despliegue acordada:

``` powershell
git add .
git commit -m "Preparar Gestor de Turnos para producción"
git push origin main
```

Confirmar que el repositorio sea accesible desde el VPS mediante SSH o
un token de acceso de alcance mínimo. No incrustar tokens en URLs ni
comandos que queden en el historial.

------------------------------------------------------------------------

## 4. Contratar y preparar el VPS

### 4.1 Dimensionamiento inicial

Como punto de partida para una aplicación pequeña:

-   2 a 4 vCPU.
-   8 GB de RAM si se alojarán aplicación y base de datos en el mismo
    servidor.
-   Disco SSD/NVMe con espacio suficiente para sistema, aplicación, base
    de datos y respaldos.
-   IPv4 pública estática.
-   Acceso administrativo.
-   Copias de seguridad del proveedor, si están disponibles.

El tamaño final depende del número de usuarios concurrentes, tamaño de
la base, consultas y edición de SQL Server. Si se alojan SQL Server y
Node.js en el mismo VPS, 8 GB puede ser solo un punto de partida y no
una garantía de capacidad.

Proveedores posibles: Hetzner, Hostinger, DigitalOcean u otro proveedor
confiable. Comparar precio de renovación, impuestos, ubicación, ancho de
banda, snapshots, soporte y costo de licencias Windows/SQL Server.

### 4.2 Sistema operativo

Elegir el sistema operativo según la decisión de arquitectura:

-   Para SQL Server 2022 en Linux, seleccionar una distribución y
    versión que Microsoft indique expresamente como compatible para esa
    versión y actualización de SQL Server.
-   Para conservar una instalación Windows de SQL Server, contratar
    Windows Server y comprobar el costo/licencia de Windows y SQL
    Server.

No instalar una versión de Ubuntu o SQL Server basándose únicamente en
que sea la más reciente: validar primero la documentación oficial de
soporte de Microsoft.

### 4.3 Seguridad inicial

-   Crear un usuario administrativo individual.
-   Usar autenticación SSH por clave cuando corresponda.
-   Desactivar el acceso remoto directo de root después de validar el
    acceso administrativo alternativo.
-   Aplicar actualizaciones del sistema.
-   Activar firewall.
-   Permitir solo los puertos necesarios.
-   Restringir SSH a IPs de administración cuando sea viable.
-   Habilitar autenticación multifactor en el panel del proveedor.

Puertos públicos habituales:

  Puerto     Uso                              Exposición
  ---------- -------------------------------- ---------------------------------
  22/TCP     SSH                              Restringido a IP administrativa
  80/TCP     HTTP y validación/redirect TLS   Público
  443/TCP    HTTPS                            Público
  1433/TCP   SQL Server                       **No público**
  3000/TCP   Node.js de ejemplo               **No público**

Si el proveedor usa una consola web o SSH en otro puerto, ajustar la
regla correspondiente.

------------------------------------------------------------------------

## 5. Configurar DNS del subdominio

En el panel DNS de `durangosys.com`, crear:

  Campo             Valor
  ----------------- ---------------------------
  Tipo              A
  Nombre/Host       `turnos`
  Dirección/Valor   IP pública del VPS
  TTL               Automático o 300 segundos

El resultado debe ser:

``` text
turnos.durangosys.com -> IP_PUBLICA_DEL_VPS
```

No cambiar el registro A del dominio raíz ni los registros de correo
(MX, SPF, DKIM, DMARC).

Si se utiliza IPv6, crear un registro AAAA únicamente si el VPS tiene
IPv6 funcional y el firewall está configurado.

Comprobar desde Windows:

``` powershell
nslookup turnos.durangosys.com
```

La respuesta debe mostrar la IP pública del VPS. La propagación puede
tardar según el TTL y los servidores DNS.

------------------------------------------------------------------------

## 6. Preparar el servidor de aplicaciones

Los siguientes pasos aplican a un VPS Ubuntu compatible con la
arquitectura seleccionada. Si se eligió Windows Server, usar el
procedimiento equivalente para Windows; no ejecutar estos comandos
Linux.

Conectarse:

``` powershell
ssh usuario@IP_PUBLICA_DEL_VPS
```

Actualizar el sistema:

``` bash
sudo apt update
sudo apt upgrade -y
```

Crear carpeta de despliegue:

``` bash
sudo mkdir -p /opt/gestor-turnos
sudo chown -R "$USER":"$USER" /opt/gestor-turnos
```

Instalar Git:

``` bash
sudo apt install -y git
```

Instalar Docker Engine y Docker Compose siguiendo la guía oficial
vigente de Docker para Ubuntu. No usar scripts de instalación
descargados de fuentes desconocidas.

Comprobar:

``` bash
docker --version
docker compose version
```

Configurar el usuario para Docker solo si se entiende que pertenecer al
grupo `docker` concede privilegios equivalentes a administrador:

``` bash
sudo usermod -aG docker "$USER"
```

Cerrar sesión y volver a entrar para aplicar el grupo.

------------------------------------------------------------------------

## 7. Desplegar el código desde GitHub

En `/opt/gestor-turnos`, clonar el repositorio real:

``` bash
cd /opt/gestor-turnos
git clone URL_REAL_DEL_REPOSITORIO .
```

Si el repositorio ya está clonado:

``` bash
cd /opt/gestor-turnos
git pull origin main
```

No escribir la URL de ejemplo literalmente: sustituirla por la URL del
repositorio del proyecto.

Revisar el `package.json` en el servidor y confirmar scripts
disponibles. No asumir que existe `npm run build` o `npm start`;
utilizar los scripts reales del proyecto.

Si el proyecto no tiene Dockerfile, crear uno adecuado a su estructura y
versión de Node.js. Ejemplo orientativo para un backend Node.js que
inicia con `npm start`:

``` dockerfile
FROM node:20-bookworm-slim

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

CMD ["npm", "start"]
```

Este Dockerfile es solo una base: ajustar la versión de Node.js a la que
soporte el proyecto, añadir el paso de compilación si existe y adaptar
el comando de inicio real. Si se necesita compilar TypeScript o
frontend, usar un build multi-stage o el proceso propio del proyecto.

------------------------------------------------------------------------

## 8. Instalar y configurar SQL Server

Esta fase debe ejecutarse solo después de decidir dónde residirá SQL
Server y verificar soporte/licencia.

### 8.1 Crear respaldo en el servidor actual

Desde SQL Server Management Studio:

1.  Clic derecho sobre la base de datos del Gestor de Turnos.
2.  Tasks / Tareas.
3.  Back Up / Copia de seguridad.
4.  Tipo Full / Completa.
5.  Guardar el archivo `.bak` en una ubicación segura.
6.  Verificar el respaldo con `RESTORE VERIFYONLY`.

Ejemplo SQL, sustituyendo la ruta por una ruta accesible para el
servicio SQL Server:

``` sql
BACKUP DATABASE [NOMBRE_REAL_BASE]
TO DISK = N'RUTA_SEGURA\GestorTurnos.bak'
WITH COPY_ONLY, CHECKSUM, INIT, STATS = 10;
```

Verificar:

``` sql
RESTORE VERIFYONLY
FROM DISK = N'RUTA_SEGURA\GestorTurnos.bak'
WITH CHECKSUM;
```

El respaldo debe copiarse al VPS mediante un canal seguro. No guardarlo
en una carpeta pública ni en el repositorio Git.

### 8.2 Restaurar la base

En la instancia de producción:

1.  Restaurar el `.bak`.
2.  Comprobar que la base quede `ONLINE`.
3.  Revisar usuarios y logins.
4.  Corregir usuarios huérfanos si los hubiera.
5.  Revisar compatibilidad, collation, jobs, procedimientos y permisos.
6.  Probar las consultas de la aplicación.

No sobrescribir una base de producción sin confirmar el destino y tener
un respaldo reciente.

### 8.3 Crear usuario de aplicación

Crear un login exclusivo para Node.js y otorgar solo los permisos
requeridos. No utilizar `sa` ni una cuenta administradora desde el
backend.

Ejemplo conceptual (reemplazar nombres y secreto; revisar permisos
reales antes de ejecutarlo):

``` sql
CREATE LOGIN [gestor_turnos_app]
WITH PASSWORD = 'REEMPLAZAR_POR_UN_SECRETO_FUERTE';

USE [NOMBRE_REAL_BASE];

CREATE USER [gestor_turnos_app]
FOR LOGIN [gestor_turnos_app];

-- Conceder solo los permisos requeridos por la aplicación.
-- Evitar db_owner si no es estrictamente necesario.
```

Si la aplicación ejecuta migraciones que requieren crear o modificar
objetos, realizar esas tareas con una cuenta controlada de despliegue y
mantener la cuenta de ejecución con permisos mínimos.

### 8.4 Red de SQL Server

-   Permitir conexiones solo desde el servidor de aplicaciones o red
    privada.
-   No abrir 1433 a `0.0.0.0/0`.
-   Usar VPN o red privada si la aplicación y SQL Server están en
    servidores distintos.
-   Activar cifrado TLS y validar el certificado del servidor.
-   Si se usa Docker, ubicar ambos servicios en una red interna y no
    publicar el puerto de SQL Server al host público.

------------------------------------------------------------------------

## 9. Configurar conexión Node.js a SQL Server

La aplicación debe usar las variables de entorno que realmente espera su
módulo de base de datos.

Ejemplo conceptual:

``` env
DB_SERVER=sql
DB_PORT=1433
DB_NAME=NOMBRE_REAL_BASE
DB_USER=gestor_turnos_app
DB_PASSWORD=SECRETO_REAL
DB_ENCRYPT=true
DB_TRUST_SERVER_CERTIFICATE=false
```

El nombre `sql` solo funcionaría como hostname si el servicio SQL Server
está en la misma red Docker y se llama `sql`. Si SQL Server está en otro
servidor, usar su hostname/IP privada.

Revisar el driver utilizado (`mssql`, `tedious` u otro) y confirmar cómo
interpreta las opciones `encrypt` y `trustServerCertificate`. En
producción se debe validar el certificado TLS; no dejar desactivada la
validación como solución permanente.

------------------------------------------------------------------------

## 10. Configurar Docker Compose

El siguiente esquema es orientativo para una aplicación Node.js. No
incluye un servicio SQL Server deliberadamente, porque el contenedor de
base de datos debe definirse solo después de validar edición, licencia,
soporte, persistencia y recursos.

Archivo `docker-compose.yml` de ejemplo:

``` yaml
services:
  app:
    build: .
    container_name: gestor-turnos-app
    restart: unless-stopped
    env_file:
      - .env
    expose:
      - "3000"
    networks:
      - turnos-interna

networks:
  turnos-interna:
    driver: bridge
```

Asegurar que el backend escuche en `0.0.0.0` dentro del contenedor.
`expose` no publica el puerto en Internet; Nginx se conectará a la
aplicación por una red interna o mediante una configuración de proxy
adecuada.

Crear el `.env` en el VPS con permisos restringidos:

``` bash
chmod 600 .env
```

Construir y levantar:

``` bash
docker compose build
docker compose up -d
docker compose ps
docker compose logs -f app
```

No ejecutar comandos destructivos como `docker compose down -v` en
producción: pueden eliminar volúmenes y datos.

------------------------------------------------------------------------

## 11. Configurar Nginx como proxy inverso

Instalar Nginx:

``` bash
sudo apt install -y nginx
```

Crear un archivo de sitio, por ejemplo:

``` bash
sudo nano /etc/nginx/sites-available/turnos.durangosys.com
```

Configuración orientativa:

``` nginx
server {
    listen 80;
    server_name turnos.durangosys.com;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;

        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Esta variante supone que el puerto 3000 de la aplicación está enlazado
solo a `127.0.0.1` del VPS. Si la aplicación solo está en una red
Docker, configurar Nginx para alcanzar el nombre del servicio mediante
una red compartida; no publicar el puerto de la aplicación a todas las
interfaces.

Activar el sitio:

``` bash
sudo ln -s /etc/nginx/sites-available/turnos.durangosys.com /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
```

Antes de activar HTTPS, verificar que el DNS apunte al VPS y que el
puerto 80 sea accesible.

------------------------------------------------------------------------

## 12. Activar HTTPS con Let's Encrypt

Instalar Certbot siguiendo la documentación oficial de Certbot para
Ubuntu y el método de instalación recomendado actualmente.

Con el DNS resuelto y Nginx funcionando:

``` bash
sudo certbot --nginx -d turnos.durangosys.com
```

Elegir la opción para redirigir HTTP a HTTPS cuando el asistente la
ofrezca.

Verificar renovación:

``` bash
sudo certbot renew --dry-run
```

El resultado esperado es:

``` text
https://turnos.durangosys.com
```

No activar HSTS hasta confirmar que HTTPS funciona correctamente y que
todos los subdominios que pudieran verse afectados también tienen HTTPS
configurado.

------------------------------------------------------------------------

## 13. Pruebas funcionales y de seguridad

Probar desde una conexión externa, por ejemplo datos móviles:

-   [ ] `https://turnos.durangosys.com` carga correctamente.
-   [ ] El certificado HTTPS es válido.
-   [ ] Inicio y cierre de sesión.
-   [ ] Roles y permisos.
-   [ ] Creación y edición de usuarios.
-   [ ] Creación y asignación de turnos.
-   [ ] Reglas de turnos rotativos, noches, domingos y descansos.
-   [ ] Consultas y guardado en SQL Server.
-   [ ] Recarga de página sin pérdida de datos.
-   [ ] Errores controlados cuando SQL Server no está disponible.
-   [ ] No se muestran secretos ni trazas internas al usuario.
-   [ ] SQL Server no es accesible desde Internet.
-   [ ] Node.js no tiene su puerto publicado directamente.
-   [ ] Los logs no guardan contraseñas ni tokens.

Revisar:

``` bash
docker compose ps
docker compose logs --tail=200 app
sudo systemctl status nginx
sudo nginx -t
```

------------------------------------------------------------------------

## 14. Respaldos y recuperación

Definir una política de respaldo antes de poner el aplicativo en uso:

-   Copia completa diaria de SQL Server, según volumen y ventana de
    mantenimiento.
-   Copias de logs de transacciones si el modelo de recuperación y el
    objetivo de recuperación lo requieren.
-   Retención definida (por ejemplo, diaria/semanal/mensual según
    necesidad).
-   Copia cifrada fuera del VPS.
-   Respaldo de archivos de configuración sin secretos expuestos.
-   Snapshot del VPS como complemento, nunca como sustituto del backup
    SQL.
-   Prueba periódica de restauración en un entorno separado.

No considerar un backup válido hasta haber probado su restauración.

------------------------------------------------------------------------

## 15. Actualizar el aplicativo

Flujo de actualización sugerido:

1.  Probar los cambios en desarrollo.
2.  Subir los cambios a GitHub.
3.  Realizar respaldo de base de datos antes de migraciones.
4.  Conectarse al VPS.
5.  Entrar a `/opt/gestor-turnos`.
6.  Descargar los cambios de la rama aprobada.
7.  Ejecutar migraciones controladas, si existen.
8.  Reconstruir la imagen.
9.  Recrear el contenedor.
10. Revisar logs y realizar pruebas funcionales.

Ejemplo:

``` bash
cd /opt/gestor-turnos
git pull origin main
docker compose build app
docker compose up -d app
docker compose logs --tail=100 app
```

No ejecutar migraciones destructivas sin respaldo, revisión y plan de
reversión.

------------------------------------------------------------------------

## 16. Problemas frecuentes

  -----------------------------------------------------------------------
  Problema                            Qué revisar
  ----------------------------------- -----------------------------------
  El subdominio no abre               Registro DNS A, IP pública,
                                      firewall y propagación

  Error 502 Bad Gateway               Estado de Node.js, puerto y
                                      `proxy_pass` de Nginx

  Error de conexión SQL               Host, puerto interno, credenciales,
                                      firewall y TLS

  Certificado no se emite             DNS, puerto 80, Nginx y validación
                                      de Let's Encrypt

  La aplicación funciona local pero   Variables de entorno, rutas
  no en VPS                           sensibles a mayúsculas, versión de
                                      Node y dependencias

  Se pierden datos al reiniciar       Persistencia de SQL Server y
                                      volúmenes/discos

  La aplicación no inicia             `docker compose logs`, scripts
                                      reales de `package.json` y
                                      variables faltantes
  -----------------------------------------------------------------------

------------------------------------------------------------------------

## 17. Orden de ejecución y lista de control

Completar en este orden:

1.  [ ] Confirmar repositorio, scripts, puertos y variables del
    proyecto.
2.  [ ] Confirmar edición, actualización y tamaño de SQL Server 2022.
3.  [ ] Verificar licencia y compatibilidad de producción.
4.  [ ] Elegir VPS y sistema operativo.
5.  [ ] Contratar VPS con IP pública.
6.  [ ] Configurar DNS `turnos` hacia la IP del VPS.
7.  [ ] Asegurar el VPS y configurar firewall.
8.  [ ] Instalar Git, Docker y Docker Compose si se eligió Linux.
9.  [ ] Crear respaldo verificable de SQL Server.
10. [ ] Migrar y restaurar la base de datos.
11. [ ] Crear login de aplicación con permisos mínimos.
12. [ ] Configurar variables de entorno.
13. [ ] Desplegar Node.js.
14. [ ] Configurar Nginx.
15. [ ] Emitir y probar certificado HTTPS.
16. [ ] Ejecutar pruebas funcionales y de seguridad.
17. [ ] Configurar backups externos y probar restauración.
18. [ ] Documentar el procedimiento de actualización y reversión.

------------------------------------------------------------------------

## 18. Información que falta completar para adaptar esta guía al proyecto real

Antes de ejecutar los comandos definitivos, completar:

  Dato                                    Valor
  --------------------------------------- -----------
  URL del repositorio GitHub              Pendiente
  Rama de producción                      Pendiente
  Nombre real de la base de datos         Pendiente
  Edición de SQL Server 2022              Pendiente
  Tamaño de la base de datos              Pendiente
  Puerto real de Node.js                  Pendiente
  Script real de inicio                   Pendiente
  Script de compilación del frontend      Pendiente
  Proveedor DNS del dominio               Pendiente
  Proveedor y sistema operativo del VPS   Pendiente
  Ubicación de SQL Server en producción   Pendiente

## 19. Documentación oficial

Consultar siempre la documentación vigente antes de instalar o
actualizar:

-   Docker Engine para Ubuntu:
    https://docs.docker.com/engine/install/ubuntu/
-   Docker Compose: https://docs.docker.com/compose/
-   SQL Server en Linux:
    https://learn.microsoft.com/sql/linux/sql-server-linux-overview
-   SQL Server en contenedores:
    https://learn.microsoft.com/sql/linux/quickstart-install-connect-docker
-   Compatibilidad de SQL Server:
    https://learn.microsoft.com/sql/sql-server/install/hardware-and-software-requirements-for-installing-sql-server
-   Nginx: https://nginx.org/en/docs/
-   Certbot: https://certbot.eff.org/
-   Let's Encrypt: https://letsencrypt.org/docs/

------------------------------------------------------------------------

**Resultado esperado:** el Gestor de Turnos estará disponible en
`https://turnos.durangosys.com`, con Node.js ejecutándose en el VPS, SQL
Server 2022 alojado en una infraestructura de producción compatible,
conexión protegida, HTTPS y un procedimiento de respaldo y
actualización.

**Nota:** esta guía no presupone que el VPS ya esté contratado ni que el
DNS, la base de datos o el proyecto estén preparados. Primero se deben
completar las verificaciones y sustituir todos los valores de ejemplo
por los datos reales.
