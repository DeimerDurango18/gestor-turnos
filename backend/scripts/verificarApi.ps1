# Verificación rápida de la API contra la base SQL Server configurada.
# Uso: powershell -NoProfile -ExecutionPolicy Bypass -File backend\scripts\verificarApi.ps1
$ErrorActionPreference = "Stop"
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$serverOut = Join-Path $env:TEMP "gestor-turnos-verify.out"
$serverErr = Join-Path $env:TEMP "gestor-turnos-verify.err"
$base = "http://localhost:3000"

$process = Start-Process node -ArgumentList "backend/src/principal.js" -WorkingDirectory $root -PassThru -NoNewWindow -RedirectStandardOutput $serverOut -RedirectStandardError $serverErr
try {
  $health = $null
  for ($attempt = 0; $attempt -lt 60; $attempt++) {
    try { $health = Invoke-RestMethod "$base/api/health" -TimeoutSec 2; break }
    catch { Start-Sleep -Milliseconds 500 }
  }
  if (-not $health) {
    $detail = Get-Content $serverErr -ErrorAction SilentlyContinue | Select-Object -Last 8
    throw ("El servidor no respondió.`n" + ($detail -join "`n"))
  }

  $login = Invoke-RestMethod -Method Post -Uri "$base/api/auth/login" -ContentType "application/json" -Body (@{ username = "admin"; password = "[REDACTED]" } | ConvertTo-Json)
  $headers = @{ Authorization = "Bearer $($login.token)" }
  $me = Invoke-RestMethod "$base/api/auth/me" -Headers $headers
  $employees = Invoke-RestMethod "$base/api/employees" -Headers $headers
  $templates = Invoke-RestMethod "$base/api/templates" -Headers $headers
  $settings = Invoke-RestMethod "$base/api/settings" -Headers $headers

  $backup = Invoke-RestMethod "$base/api/backup" -Headers $headers
  $restored = Invoke-RestMethod -Method Post -Uri "$base/api/backup/restore" -Headers $headers -ContentType "application/json" -Body ($backup | ConvertTo-Json -Depth 40 -Compress)
  $saved = Invoke-RestMethod -Method Patch -Uri "$base/api/settings" -Headers $headers -ContentType "application/json" -Body (@{ maxWeeklyHours = $settings.settings.maxWeeklyHours } | ConvertTo-Json)

  Write-Output ("health: " + ($health | ConvertTo-Json -Compress))
  Write-Output ("login: " + $me.user.username + " (" + $me.user.role + ")")
  Write-Output ("empleados: " + @($employees.employees).Count + " | turnos: " + @($templates.templates).Count)
  Write-Output ("respaldo/restauración: " + $restored.restored + " | escritura posterior: " + $saved.settings.maxWeeklyHours)
  Write-Output "VERIFICACION OK"
} finally {
  Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 600
}
