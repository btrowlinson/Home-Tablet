# Sets up the EV reader on the tablet. In Termux:  sh ~/storage/downloads/install.sh
# Safe to run again.
SRC="$HOME/storage/downloads"
BOOT="$HOME/.termux/boot/ev"
mkdir -p "$HOME/ev" "$HOME/.termux/boot"
for f in ev_reader.py ev_reader.ini start.sh; do
  [ -f "$SRC/$f" ] && mv -f "$SRC/$f" "$HOME/ev/$f"
  [ -f "$HOME/ev/$f" ] || { echo "Missing $f: push it from the PC first."; exit 1; }
done

if [ -f "$BOOT" ]; then echo "Old startup file was:"; cat "$BOOT"; echo; fi
rm -f "$BOOT"
cat >"$BOOT" <<END
#!$PREFIX/bin/sh
$PREFIX/bin/termux-wake-lock
exec $PREFIX/bin/python -u $HOME/ev/ev_reader.py >$HOME/ev/log.txt 2>&1
END
chmod 700 "$BOOT"

touch "$HOME/.bashrc"
grep -qF 'ev/start.sh' "$HOME/.bashrc" || echo '. ~/ev/start.sh' >>"$HOME/.bashrc"

echo "Starting the reader (takes 40 seconds)..."
pkill -f ev/ev_reader.py
rm -f "$HOME/ev/log.txt"
nohup "$BOOT" >/dev/null 2>"$HOME/ev/boot-error.txt" &
sleep "${WAIT:-40}"
cat "$HOME/ev/boot-error.txt" "$HOME/ev/log.txt" 2>/dev/null
if grep -q ' kW' "$HOME/ev/log.txt" 2>/dev/null; then echo "OK: the reader is working."; else echo "NOT WORKING: send this screen to Claude."; fi
