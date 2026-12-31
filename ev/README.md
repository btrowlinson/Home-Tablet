# EV charger reader

Reads the FoxESS A7300P1 charger over the home WiFi once a minute and sends the reading to the dashboard. The cloud-hosted Worker cannot reach devices inside the house, so something at home has to do this.

- **Read-only.** It only sends Modbus read requests, so it cannot start, stop or change charging.
- **Leave the charger on FoxCloud** in FoxSwitch. Reads work in that mode, and the app, schedules and solar mode carry on as they are. Do not switch it to Modbus TCP or OCPP.
- The charger accepts one Modbus connection at a time. The reader connects briefly each minute and lets go.

## 1. Test from the PC

The PC must be on the same WiFi as the charger. In PowerShell:

```
winget install Python.Python.3.13
```

Reopen PowerShell, go to this `ev` folder, then:

```
python -m pip install truststore
python ev_reader.py --test
```

It searches the network, prints the charger's address and one reading, and sends nothing. If it finds nothing, look up the charger's IP address in the router app and run `python ev_reader.py --test <address>`. If that works, set the same address as `charger_ip` in step 2.

## 2. Send readings

Copy `ev_reader.example.ini` to `ev_reader.ini`, set `access_key` to the dashboard's `ACCESS_KEY`, then:

```
python ev_reader.py
```

The EV tile fills in within a minute or two, and `/setup` shows the last reading. `ev_reader.ini` holds the key, so it is excluded from git.

## 3. Run it permanently on the tablet

The tablet is always on and on the WiFi, so it can do this in the background using Termux (a free terminal app).

1. Download the Termux and Termux:Boot APKs from f-droid.org (the Play Store version differs; take both from F-Droid). Install them from the PC with `adb install <file>.apk`.
2. Copy the reader across, from this folder on the PC:
   ```
   adb push ev_reader.py /sdcard/Download/
   adb push ev_reader.ini /sdcard/Download/
   ```
3. Open Termux on the tablet and run:
   ```
   pkg install -y python
   termux-setup-storage
   mkdir -p ~/ev ~/.termux/boot
   mv ~/storage/downloads/ev_reader.* ~/ev/
   printf '#!/data/data/com.termux/files/usr/bin/sh\ntermux-wake-lock\npython ~/ev/ev_reader.py\n' > ~/.termux/boot/ev
   chmod +x ~/.termux/boot/ev
   python ~/ev/ev_reader.py --test
   ```
4. Open Termux:Boot once, so Android lets it start on boot. In Settings → Apps, set battery use to unrestricted for both apps, then restart the tablet.

### If it does not start after a restart

Some tablets never tell Termux:Boot that they have started. This makes the reader start whenever Termux is opened, so after a restart you only need to open Termux once. On the PC:

```
adb push start.sh /sdcard/Download/
```

In Termux:

```
mv ~/storage/downloads/start.sh ~/ev/
echo '. ~/ev/start.sh' >> ~/.bashrc
```

Errors are written to `~/ev/log.txt`.

## How the numbers work

- Daily and session kWh come from the charger's lifetime meter (0.1 kWh steps). Its own session counter is unreliable.
- Energy used while the reader was off is counted on the day it comes back.
- Session kWh is blank for a session that was already under way when the reader first started.
- Charging from before the reader was installed is not included; that stays in FoxSwitch → Records.
