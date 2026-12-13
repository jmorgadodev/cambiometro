param(
  [string]$TaskName = "Cambiometro - ETL Personal de Apoyo Senado local",
  [string]$At = "04:30"
)

$ErrorActionPreference = "Stop"

# La tarea permanente ejecuta el runner del checkout canónico (igual que las
# demás tareas locales del proyecto); el ETL real corre aislado desde
# origin/main dentro del runner, así que basta actualizar el canónico.
$canonicalAppRoot = "C:\Users\jorge\Proyectos\cambiometro-public\transparencia-app"
$runner = Join-Path $canonicalAppRoot "scripts\etl-personal-apoyo-senado-local.mjs"
if (-not (Test-Path $runner)) {
  $runner = Join-Path $PSScriptRoot "etl-personal-apoyo-senado-local.mjs"
  Write-Warning "El runner aún no existe en el checkout canónico; la tarea apuntará a esta copia. Actualiza el canónico a origin/main y reinstala para apuntar al canónico."
}
if (-not (Test-Path $runner)) { throw "No se encontró etl-personal-apoyo-senado-local.mjs" }
$appRoot = Split-Path (Split-Path $runner -Parent) -Parent
$node = (Get-Command node.exe).Source
if (-not (Test-Path $node)) { $node = "C:\Program Files\nodejs\node.exe" }

& $node $runner --prepare-only
if ($LASTEXITCODE -ne 0) { throw "La validación previa del runner falló: $LASTEXITCODE" }

$identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$action = New-ScheduledTaskAction -Execute $node -Argument "`"$runner`"" -WorkingDirectory $appRoot
$trigger = New-ScheduledTaskTrigger -Daily -At $At
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable `
  -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 2)
try { $settings.WakeToRun = $true } catch { Write-Warning "WakeToRun no aceptado en la configuración previa: $_" }
$principal = New-ScheduledTaskPrincipal -UserId $identity -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
  -Principal $principal -Description "Actualiza Personal de Apoyo de Senado a diario desde la red local (senado.cl bloquea el fetch automatizado desde GitHub Actions); conserva el release R2 si la guarda retiene y no usa D1." -Force | Out-Null

$registered = Get-ScheduledTask -TaskName $TaskName
if (-not $registered.Settings.WakeToRun) {
  try {
    $registered.Settings.WakeToRun = $true
    Set-ScheduledTask -TaskName $TaskName -Settings $registered.Settings | Out-Null
    $registered = Get-ScheduledTask -TaskName $TaskName
  } catch { Write-Warning "WakeToRun no confirmado tras el registro: $_" }
}
$info = $registered | Get-ScheduledTaskInfo
Write-Output "Tarea registrada: $TaskName"
Write-Output "  Acción: $node `"$runner`" (wd: $appRoot)"
Write-Output "  Estado: $($registered.State) | Próxima: $($info.NextRunTime) | WakeToRun: $($registered.Settings.WakeToRun)"
Write-Output "Ejecución diaria $At; si el equipo está apagado o suspendido, se ejecuta al volver a estar disponible."
