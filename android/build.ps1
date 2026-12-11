# Runs Gradle for the CloudUp Android app: hidden window, BelowNormal priority, after the CPU gate and heavy-job slot.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File build.ps1 [-Tasks "testDebugUnitTest assembleDebug"]
param(
  [string]$Tasks = 'testDebugUnitTest assembleDebug',
  [string]$Log = "$PSScriptRoot\.kimi\gradle.log"
)
$gate = & powershell -NoProfile -ExecutionPolicy Bypass -File 'C:\Users\U\tools\cpu-gate.ps1' | Out-String
if ($gate -notmatch 'CPU OK') { "CPU GATE NOT OK: $gate"; exit 3 }
$slot = & 'C:\Users\U\tools\wait-heavy-slot.ps1' | Out-String
if ($slot -notmatch 'SLOT OK') { "SLOT NOT OK: $slot"; exit 3 }

$props = "sdk.dir=C\:/Users/U/AppData/Local/Android/Sdk`n"
[IO.File]::WriteAllText("$PSScriptRoot\local.properties", $props, (New-Object Text.UTF8Encoding($false)))

$env:JAVA_HOME = 'C:\Users\U\tools\android\jdk-17'
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:Path = "$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:Path"
$args2 = @($Tasks -split '\s+' | Where-Object { $_ }) + @('--no-daemon', '--console=plain')
$p = Start-Process -FilePath "$PSScriptRoot\gradlew.bat" -ArgumentList $args2 -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -RedirectStandardOutput $Log -RedirectStandardError "$Log.err" -PassThru
$null = $p.Handle
$p.PriorityClass = 'BelowNormal'
$p.WaitForExit()
"EXIT $($p.ExitCode)"
Get-Content $Log -Tail 15
if ($p.ExitCode -ne 0) { "---- stderr tail ----"; Get-Content "$Log.err" -Tail 40 }
Get-ChildItem "$PSScriptRoot\app\build\outputs\apk" -Recurse -Filter *.apk -ErrorAction SilentlyContinue | ForEach-Object { "$($_.FullName) $([math]::Round($_.Length/1MB,1)) MB" }
exit $p.ExitCode
