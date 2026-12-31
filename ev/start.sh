# Starts the EV reader in the background unless it is already running.
# Termux runs this each time it opens (see ev/README.md).
if ! pgrep -f ev/ev_reader.py >/dev/null; then
  command -v termux-wake-lock >/dev/null && termux-wake-lock
  nohup python -u "$HOME/ev/ev_reader.py" >"$HOME/ev/log.txt" 2>&1 &
  echo "EV reader started"
else
  echo "EV reader already running"
fi
