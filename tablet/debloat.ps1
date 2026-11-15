# Usage (PowerShell, in this folder):
#   .\debloat.ps1            remove the apps in remove-packages.txt and apply kiosk settings
#   .\debloat.ps1 -Restore   put every listed app back
# If PowerShell blocks the script, run first:  Set-ExecutionPolicy -Scope Process Bypass
param([switch]$Restore)
Set-Location $PSScriptRoot
$pkgs = Get-Content remove-packages.txt | ForEach-Object { ($_ -replace '#.*', '').Trim() } | Where-Object { $_ }
adb get-state *> $null
if ($LASTEXITCODE -ne 0) { Write-Host "No tablet found. Check 'adb devices'."; exit 1 }

if ($Restore) {
  foreach ($p in $pkgs) { Write-Host -NoNewline ("{0,-50} " -f $p); adb shell cmd package install-existing $p }
  exit 0
}

foreach ($p in $pkgs) { Write-Host -NoNewline ("{0,-50} " -f $p); adb shell pm uninstall --user 0 $p 2>&1 }

Write-Host "Applying kiosk settings..."
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell settings put global animator_duration_scale 0
adb shell settings put global stay_on_while_plugged_in 7
adb shell settings put system screen_off_timeout 2147483647
Write-Host "Done. Restart the tablet: adb reboot"
