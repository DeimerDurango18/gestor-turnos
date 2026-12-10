
@echo off
setlocal

REM ==========================================
REM GESTOR DE TURNOS - INICIO AUTOMATICO
REM ==========================================

cd /d "%~dp0"

REM Puerto del servidor
if not defined PORT set "PORT=3000"

REM Crear carpeta de registros
if not exist "logs" mkdir "logs"

set "LOGFILE=%~dp0logs\inicio_servidor.log"

echo. >> "%LOGFILE%"
echo ========================================== >> "%LOGFILE%"
echo [%date% %time%] Iniciando Gestor de Turnos >> "%LOGFILE%"
echo ========================================== >> "%LOGFILE%"

REM Verificar Node.js
where node >nul 2>&1

if errorlevel 1 (
    echo [%date% %time%] ERROR: Node.js no encontrado >> "%LOGFILE%"
    exit /b 1
)

REM Verificar dependencias
if not exist "node_modules\mssql\package.json" (
    echo [%date% %time%] Instalando dependencias... >> "%LOGFILE%"
    call npm install >> "%LOGFILE%" 2>&1

    if errorlevel 1 (
        echo [%date% %time%] ERROR instalando dependencias >> "%LOGFILE%"
        exit /b 1
    )
)

REM Iniciar servidor en primer plano
echo [%date% %time%] Iniciando servidor en puerto %PORT% >> "%LOGFILE%"

node backend\src\principal.js >> "%LOGFILE%" 2>&1

REM Registrar si el servidor se detuvo
set "EXIT_CODE=%ERRORLEVEL%"

echo [%date% %time%] El servidor se detuvo. Codigo: %EXIT_CODE% >> "%LOGFILE%"

exit /b %EXIT_CODE%
