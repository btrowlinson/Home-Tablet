#!/usr/bin/env bash
# Usage: ./debloat.sh          remove the apps in remove-packages.txt and apply kiosk settings
#        ./debloat.sh restore  put every listed app back
set -u
cd "$(dirname "$0")"
pkgs=$(sed -e 's/#.*//' -e 's/[[:space:]]//g' remove-packages.txt | grep -v '^$')
adb get-state >/dev/null 2>&1 || { echo "No tablet found. Check 'adb devices'."; exit 1; }

if [ "${1:-}" = "restore" ]; then
  for p in $pkgs; do printf '%-50s ' "$p"; adb shell cmd package install-existing "$p" | tr -d '\r'; done
  exit 0
fi

for p in $pkgs; do printf '%-50s ' "$p"; adb shell pm uninstall --user 0 "$p" 2>&1 | tr -d '\r'; done

echo "Applying kiosk settings..."
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell settings put global animator_duration_scale 0
adb shell settings put global stay_on_while_plugged_in 7   # stay awake on any charger
adb shell settings put system screen_off_timeout 2147483647
echo "Done. Restart the tablet: adb reboot"
