@echo off
setlocal
cd /d "%~dp0"
if errorlevel 1 (
  echo No se pudo acceder a la carpeta del proyecto.
  pause
  exit /b 1
)
where node >nul 2>nul
if errorlevel 1 (
  echo No se encontro Node.js. Instala Node.js 20 o superior.
  pause
  exit /b 1
)
for /f %%V in ('node -p "process.versions.node.split('.')[0]"') do set "NODE_MAJOR=%%V"
if not defined NODE_MAJOR (
  echo No se pudo determinar la version de Node.js.
  pause
  exit /b 1
)
if %NODE_MAJOR% LSS 20 (
  echo Se requiere Node.js 20 o superior. Version detectada: %NODE_MAJOR%.
  pause
  exit /b 1
)
if not exist "node_modules\mssql\package.json" (
  echo Instalando dependencias del proyecto...
  call npm install
  if errorlevel 1 (
    echo No se pudieron instalar las dependencias. Revisa tu conexion y vuelve a intentarlo.
    pause
    exit /b 1
  )
)
if not defined PORT set "PORT=3000"

REM Leer configuracion de SQL Server desde .env si existe
set "SQLSERVER_PORT=1433"
set "SQLSERVER_DATABASE=GestorTurnos"
if exist ".env" (
  for /f "usebackq tokens=1,* delims==" %%A in (".env") do (
    if "%%A"=="SQLSERVER_PORT" set "SQLSERVER_PORT=%%B"
    if "%%A"=="SQLSERVER_DATABASE" set "SQLSERVER_DATABASE=%%B"
  )
)

REM Verificar que SQL Server responda antes de arrancar la app
echo Verificando conexion a SQL Server ...
sqlcmd -S "tcp:127.0.0.1,%SQLSERVER_PORT%" -E -C -I -d "%SQLSERVER_DATABASE%" -Q "SELECT 1;" >nul 2>nul
if errorlevel 1 (
  echo ERROR: SQL Server no responde en 127.0.0.1:%SQLSERVER_PORT%.
  echo Inicia el servicio de SQL Server y vuelve a ejecutar este archivo.
  pause
  exit /b 1
)
echo SQL Server disponible.

echo Iniciando Gestor de Turnos en http://127.0.0.1:%PORT% ...
start "Gestor de Turnos - servidor" /D "%~dp0" node backend\src\principal.js
powershell -NoProfile -Command "$url = 'http://127.0.0.1:%PORT%/api/health'; for ($i = 0; $i -lt 30; $i++) { try { $response = Invoke-WebRequest -Uri $url -TimeoutSec 1 -UseBasicParsing; if ($response.StatusCode -eq 200) { Start-Process 'http://127.0.0.1:%PORT%'; exit 0 } } catch { }; Start-Sleep -Seconds 1 }; exit 1"
if errorlevel 1 (
  echo No fue posible iniciar la aplicacion. Revisa la ventana del servidor.
  pause
  exit /b 1
)
echo La aplicacion esta lista. Puedes cerrar esta ventana.
pause
