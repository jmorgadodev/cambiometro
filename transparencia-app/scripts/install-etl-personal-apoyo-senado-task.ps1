param(
  [string]$TaskName = "Cambiometro - ETL Personal de Apoyo Senado local",
  [string]$At = "04:30"
)

$ErrorActionPreference = "Stop"
# La tarea permanente apunta al checkout canónico, nunca a un worktree temporal.
$canonicalAppRoot = "C:\Users\jorge\Proyectos\cambiometro-public\transparencia-app"
if (Test-Path (Join-Path $canonicalAppRoot "scripts\etl-personal-apoyo-senado-local.mjs")) {
  $appRoot = $canonicalAppRoot
  $runner = Join-Path $appRoot "scripts\etl-personal-apoyo-senado-local.mjs"
} else {
  $appRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
  $runner = Join-Path $PSScriptRoot "etl-personal-apoyo-senado-local.mjs"
  Write-Warning "El runner aún no existe en el checkout canónico; la tarea apuntará a esta copia temporal. Actualiza el canónico a origin/main y reinstala para apuntar al canónico."
}
$node = (Get-Command node.exe).Source
$existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($null -ne $existing) {
  throw "La tarea '$TaskName' ya existe; no se reemplazó. Revísala antes de modificarla."
}

& $node $runner --prepare-only
if ($LASTEXITCODE -ne 0) { throw "La validación previa del runner falló: $LASTEXITCODE" }

$identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$action = New-ScheduledTaskAction -Execute $node -Argument "`"$runner`"" -WorkingDirectory $appRoot
$trigger = New-ScheduledTaskTrigger -Daily -At $At
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable `
  -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 4)
try { $settings.WakeToRun = $true } catch { Write-Warning "No se pudo activar WakeToRun en la configuración previa: $_" }
$principal = New-ScheduledTaskPrincipal -UserId $identity -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
  -Principal $principal -Description "Actualiza Personal de Apoyo de Senado desde la red local (senado.cl bloquea el fetch automatizado desde GitHub Actions); conserva el release R2 y no usa D1." | Out-Null
# WakeToRun puede requerir re-aplicación sobre la tarea ya registrada.
try {
  $registered = Get-ScheduledTask -TaskName $TaskName
  if (-not $registered.Settings.WakeToRun) {
    $registered.Settings.WakeToRun = $true
    Set-ScheduledTask -TaskName $TaskName -Settings $registered.Settings | Out-Null
  }
} catch { Write-Warning "WakeToRun no confirmado tras el registro: $_" }
Write-Output "Tarea registrada: $TaskName"
Write-Output "Ejecución diaria $At; si el equipo está apagado o suspendido, se ejecuta al volver a estar disponible."
