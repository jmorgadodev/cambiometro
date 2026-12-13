param(
  [string]$TaskName = "Cambiometro - ETL Personal de Apoyo Senado local",
  [string]$At = "04:30"
)

$ErrorActionPreference = "Stop"

# La tarea permanente ejecuta una copia del runner en el directorio de
# runtime del usuario: nunca depende de un worktree temporal ni del estado
# del checkout de desarrollo. El ETL real se resuelve en cada corrida desde
# origin/main dentro de un worktree aislado (ver el runner).
$canonicalAppRoot = "C:\Users\jorge\Proyectos\cambiometro-public\transparencia-app"
$sourceRunner = Join-Path $canonicalAppRoot "scripts\etl-personal-apoyo-senado-local.mjs"
if (-not (Test-Path $sourceRunner)) {
  $sourceRunner = Join-Path $PSScriptRoot "etl-personal-apoyo-senado-local.mjs"
  Write-Warning "El runner aún no existe en el checkout canónico; se instala la copia de esta ubicación. Actualiza el canónico a origin/main y reinstala para apuntar a la copia fresca."
}
if (-not (Test-Path $sourceRunner)) { throw "No se encontró etl-personal-apoyo-senado-local.mjs" }

$runtimeDir = Join-Path $HOME ".cambiometro\personal-apoyo-senado"
New-Item -ItemType Directory -Force -Path $runtimeDir | Out-Null
$runner = Join-Path $runtimeDir "etl-personal-apoyo-senado-local.mjs"
Copy-Item -Force $sourceRunner $runner
$node = (Get-Command node.exe).Source
if (-not (Test-Path $node)) { $node = "C:\Program Files\nodejs\node.exe" }

& $node $runner --prepare-only
if ($LASTEXITCODE -ne 0) { throw "La validación previa del runner falló: $LASTEXITCODE" }

$identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$workingDirectory = if (Test-Path $canonicalAppRoot) { $canonicalAppRoot } else { $runtimeDir }
$action = New-ScheduledTaskAction -Execute $node -Argument "`"$runner`"" -WorkingDirectory $workingDirectory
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
Write-Output "  Acción: $node `"$runner`" (wd: $workingDirectory)"
Write-Output "  Estado: $($registered.State) | Próxima: $($info.NextRunTime) | WakeToRun: $($registered.Settings.WakeToRun)"
Write-Output "Ejecución diaria $At; si el equipo está apagado o suspendido, se ejecuta al volver a estar disponible."
