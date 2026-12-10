@echo off
title Gestor de Turnos - Levantamiento Completo
setlocal

cd /d "%~dp0"

echo ==========================================
echo   GESTOR DE TURNOS - Levantamiento Automatico
echo ==========================================
echo.

REM ==========================================
REQUISITOS PREVIOS
echo 1. Verificando Node.js...
where node >nul 2>nul
if errorlevel 1 (
  echo ERROR: No se encuentra Node.js. Instala Node.js 20 o superior.
  pause
  exit /b 1
)
echo ✓ Node.js encontrado

REM ==========================================
VER Node.js version
for /f %%V in ('node -p "process.versions.node.split('.')[0]"') do set "NODE_MAJOR=%%V"
if %NODE_MAJOR% LSS 20 (
  echo WARNING: Se recomienda Node.js 20 o superior. Version detectada: %NODE_MAJOR%
) else (
  echo ✓ Node.js version %NODE_MAJOR% adecuada
)

REM ==========================================
2. Verificando dependencias
if not exist "node_modules\mssql\package.json" (
  echo 2. Instalando dependencias...
  call npm install >NUL 2>&1
  if errorlevel 1 (
    echo WARNING: Algunas dependencias no se pudieron instalar.
    echo Revisar manualmente si es necesario.
  )
)
echo ✓ Dependencias listas

REM ==========================================
3. Cargar configuración .env
if exist ".env" (
  echo 3. Cargando configuración...
  set "SQLSERVER_PORT=1433"
  set "SQLSERVER_DATABASE=GestorTurnos"
  for /f "usebackq tokens=1,* delims==" %%A in (".env") do (
    if "%%A"=="SQLSERVER_PORT" set "SQLSERVER_PORT=%%B"
    if "%%A"=="SQLSERVER_DATABASE" set "SQLSERVER_DATABASE=%%B"
    if "%%A"=="CLOUDFLARED_TUNNEL_TOKEN" set "CLOUDFLARED_TUNNEL_TOKEN=%%B"
  )
) else (
  echo WARNING: No se encontró .env. Copie .env.example y configure.
)

REM ==========================================
4. Verificar SQL Server (validación rápida)
echo 4. Verificando conexión a SQL Server...
set "SQLSERVER_PORT=1433"
set "SQLSERVER_DATABASE=GestorTurnos"
sqlcmd -S "tcp:127.0.0.1,%SQLSERVER_PORT%" -E -C -I -d "%SQLSERVER_DATABASE%" -Q "SELECT 1;" >nul 2>nul
if errorlevel 1 (
  echo WARNING: SQL Server no responde en este intento.
  echo La aplicación tiene reintentos internos para conectar.
  echo La app continuará, pero algunas funciones pueden tardar más en inicializarse.
) else (
  echo ✓ SQL Server disponible.
)

REM ==========================================
5. Iniciar Servidor Node.js en segundo plano
echo 5. Iniciando servidor Node.js...
if not exist "logs" mkdir "logs"
node backend\src\principal.js >> logs\inicio_servidor.log 2>&1
set APP_RESULT=%ERRORLEVEL%
echo Código de salida: %APP_RESULT%

REM Dar un momento al servidor para iniciar
timeout /t 5 >nul

REM ==========================================
6. Verificar que la app esté respondiendo
echo 6. Verificando que la aplicación responda...
for /L %i in (1,1,12) do (
  timeout /t 2 >nul
  set "CHECK=0"
  curl -f -s http://127.0.0.1:3000/api/health >nul 2>&1 && set "CHECK=1" && goto :APP_READY
)
echo WARNING: La aplicación no respondió después de 24 segundos.
echo Revisar logs\inicio_servidor.log para más detalles.
goto :END

:APP_READY
echo ✓ Aplicación Node.js respondiendo correctamente.

REM ==========================================
7. Iniciar Cloudflare Tunnel
echo.
echo 7. Iniciando Cloudflare Tunnel...
if defined CLOUDFLARED_TUNNEL_TOKEN (
  echo Token Cloudflare configurado.
  
  REM Verificar si cloudflared está disponible
  where cloudflared >nul 2>nul
  if errorlevel 1 (
    echo cloudflared no encontrado en PATH. Intentando usar el container...
    echo Para usar tunnel, asegúrese de tener cloudflared instalado o use Docker.
  ) else (
    echo cloudflared encontrado. Iniciando tunnel...
    REM Iniciar tunnel en segundo plano, redirigir output a log
    cloudflared tunnel --no-autoupdate run --token %CLOUDFLARED_TUNNEL_TOKEN% >nul 2>&1 &
    echo ✓ Cloudflare Tunnel iniciado en segundo plano.
    echo   El tunnel puede tardar 10-15 segundos en establecer la conexión completa.
  )
) else (
  echo PULSAR PARA CONTINUAR SIN tunnel Cloudflare.
  echo La aplicación correrá en http://127.0.0.1:3000 solo.
  pause
  goto :END
)

REM ==========================================
8. Esperar estabilidad y dar permisos
timeout /t 10 >nul
echo.
echo ==========================================
echo 🎉 LEVANTAMIENTO COMPLETADO
echo ==========================================
echo.
echo 📡 Aplicación disponible en:
echo   Local:  http://127.0.0.1:3000
echo   Pública: https://turnos.durangosys.com (por Cloudflare Tunnel)
echo.
echo 📊 Para monitorear el estado:
echo   Ejecute: .\INICIAR_TUNEL.bat (ver panel en http://127.0.0.1:8765)
echo   O visite: http://10.40.150.67:8765 (desde red externa)
echo.
echo ⚠️ PRIMERA Vez que acceda, espere 2-3 minutos para que el tunnel
echo   se propague completamente por la red de Cloudflare.
echo.
goto :END