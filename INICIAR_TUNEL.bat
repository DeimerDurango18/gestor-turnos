@echo off
title Gestor de Turnos - Cloudflare Tunnel Setup
setlocal

cd /d "%~dp0"

REM ==========================================
REM Verificar Node.js
REM ==========================================
where node >nul 2>nul
if errorlevel 1 (
  echo ERROR: Node.js no encontrado. Instala Node.js 20 o superior.
  pause
  exit /b 1
)

REM ==========================================
REM Verificar version de Node.js
for /f %%V in ('node -p "process.versions.node.split(".")[0]"') do set "NODE_MAJOR=%%V"
echo Node.js version %NODE_MAJOR%
if %NODE_MAJOR% LSS 20 (
  echo WARNING: Se recomienda Node.js 20 o superior.
  pause
)

REM ==========================================
REM Cargar variables de entorno
REM ==========================================
if exist ".env" (
  echo Cargando configuracion .env...
  set "SQLSERVER_PORT=1433"
  set "SQLSERVER_DATABASE=GestorTurnos"
  for /f "usebackq tokens=1,* delims==" %%A in (".env") do (
    if "%%A"=="SQLSERVER_PORT" set "SQLSERVER_PORT=%%B"
    if "%%A"=="SQLSERVER_DATABASE" set "SQLSERVER_DATABASE=%%B"
    if "%%A"=="CLOUDFLARED_TUNNEL_TOKEN" set "CLOUDFLARED_TUNNEL_TOKEN=%%B"
  )
) else (
  echo WARNING: No se encontro archivo .env. Copia .env.example y configura.
)

REM ==========================================
REM Verificar SQL Server (opcional - solo validación)
REM ==========================================
if defined SQLSERVER_PORT (
  echo Verificando conexion a SQL Server ...
  sqlcmd -S "tcp:127.0.0.1,%SQLSERVER_PORT%" -E -C -I -d "%SQLSERVER_DATABASE%" -Q "SELECT 1;" >nul 2>nul
  if errorlevel 1 (
    echo WARNING: SQL Server no responde en este intento. La app puede iniciar igual.
    echo La aplicacion tiene reintentos internos para conectar a SQL.
  ) else (
    echo SQL Server disponible.
  )
)

REM ==========================================
REM Iniciar la aplicacion Node.js en segundo plano
REM ==========================================
if not exist "node_modules\mssql\package.json" (
  echo Instalando dependencias...
  call npm install
  if errorlevel 1 (
    echo ERROR: No se pudieron instalar las dependencias.
    pause
    exit /b 1
  )
)

echo Iniciando servidor Node.js...
if not exist "logs" mkdir "logs"
start "" /b node backend\src\principal.js >> logs\inicio_servidor.log 2>&1

REM ==========================================
REM Iniciar cloudflared tunnel
REM ==========================================
if defined CLOUDFLARED_TUNNEL_TOKEN (
  echo Iniciando Cloudflare Tunnel...
  echo Token Cloudflare configurado.

  REM Verificar que cloudflared este disponible
  where cloudflared >nul 2>nul
  if errorlevel 1 (
    echo cloudflared no encontrado.
    REM En Windows, se puede descargar desde https://developers.cloudflare.com/cloudflared/
    echo Por favor instala cloudflared manualmente o usa Docker Compose.
  ) else (
    echo Ejecutando cloudflared tunnel...
    start "" /b cloudflared tunnel --no-autoupdate run --token "%CLOUDFLARED_TUNNEL_TOKEN%"
  )
) else (
  echo PULSAR PARA CONTINUAR SIN tunnel (la app iniciará sin Cloudflare Tunnel)
  pause
)

echo.
echo ==========================================
echo Aplicacion Node.js en proceso...
echo ==========================================
echo.
echo Para detener: Cierra esta ventana o presiona Ctrl+C
echo.
pause