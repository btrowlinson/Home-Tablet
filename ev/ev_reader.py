#!/usr/bin/env python3
"""Read a FoxESS A-series EV charger over the home WiFi and send the readings to the dashboard.

Read-only: it only ever sends Modbus "read" requests (function 3), so it cannot start, stop or
change charging. The charger can stay on FoxCloud, and the FoxSwitch app keeps working.

Needs Python 3.8+. On Windows also run: python -m pip install truststore Settings come from ev_reader.ini next to this file.

  python ev_reader.py --test    find the charger, print one reading, send nothing
  python ev_reader.py --test 192.168.4.50    the same, for a known address
  python ev_reader.py           run until stopped
"""
import configparser
import ipaddress
import json
import pathlib
import socket
import ssl
import struct
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

try:
    # Optional. Python on Windows can trip over old expired certificates stored on the PC;
    # truststore makes it use Windows' own certificate check instead.
    import truststore
    TLS = truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
except ImportError:
    TLS = ssl.create_default_context()

HERE = pathlib.Path(__file__).resolve().parent
STATUS = ["idle", "connected", "starting", "charging", "paused", "finished", "fault", "reserved", "locked", "switching"]

# Register addresses: FoxESS EV Charger Modbus TCP Protocol V1.6
REG_STATUS = 0x1003
REG_POWER = 0x100E    # 0.1 kW
REG_ENERGY = 0x1016   # lifetime energy, 32-bit, 0.1 kWh (the session counter at 0x1018 is unreliable)
REG_MODEL = 0x101E    # 4 registers, text
REG_SERIAL = 0x1022   # 16 registers, text


class ChargerError(Exception):
    pass


def recv_exact(sock, n):
    buf = b""
    while len(buf) < n:
        chunk = sock.recv(n - len(buf))
        if not chunk:
            raise ChargerError("charger closed the connection")
        buf += chunk
    return buf


def read_registers(sock, address, count, unit=1):
    """Modbus TCP read holding registers. Returns the raw bytes."""
    read_registers.tid = tid = (getattr(read_registers, "tid", 0) + 1) % 65536
    sock.sendall(struct.pack(">HHHBBHH", tid, 0, 6, unit, 3, address, count))
    rtid, proto, length, _ = struct.unpack(">HHHB", recv_exact(sock, 7))
    if proto != 0 or not 3 <= length <= 256:
        raise ChargerError("not a Modbus reply")
    body = recv_exact(sock, length - 1)
    if rtid != tid:
        raise ChargerError("out-of-order reply")
    if body[0] & 0x80:
        raise ChargerError("register 0x%04X refused (code %d)" % (address, body[1]))
    data = body[2:]
    if body[0] != 3 or len(data) != count * 2:
        raise ChargerError("unexpected reply length")
    return data


def text(raw):
    return raw.decode("ascii", "ignore").strip("\x00 ")


def identify(host, port, timeout=5):
    """(model, serial) of the device at host, or raises."""
    with socket.create_connection((host, port), timeout) as s:
        s.settimeout(timeout)
        model = text(read_registers(s, REG_MODEL, 4))
        time.sleep(0.5)
        return model, text(read_registers(s, REG_SERIAL, 16))


def read_charger(host, port, timeout=8):
    with socket.create_connection((host, port), timeout) as s:
        s.settimeout(timeout)
        status = struct.unpack(">H", read_registers(s, REG_STATUS, 1))[0]
        time.sleep(0.5)  # the charger drops requests that arrive too quickly
        power = struct.unpack(">H", read_registers(s, REG_POWER, 1))[0]
        time.sleep(0.5)
        total = struct.unpack(">I", read_registers(s, REG_ENERGY, 2))[0]
    return {
        "status": STATUS[status] if status < len(STATUS) else "reserved",
        "powerKw": power / 10,
        "totalKwh": total / 10,
    }


def local_ip():
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.connect(("192.0.2.1", 9))  # no packet is sent; this only picks the WiFi address
        return s.getsockname()[0]


def find_charger(port):
    """Look for a FoxESS A-series charger on this home network."""
    # Many mesh routers (eero, for one) spread devices over four neighbouring ranges, e.g.
    # 192.168.4.x to 192.168.7.x, so search the whole block of 1,022 addresses.
    block = [str(h) for h in ipaddress.ip_network(local_ip() + "/22", strict=False).hosts()]
    print("  searching %s to %s (about 15 seconds)" % (block[0], block[-1]))

    def is_open(host):
        try:
            socket.create_connection((host, port), 3).close()
            return host
        except OSError:
            return None

    with ThreadPoolExecutor(256) as pool:
        hosts = [h for h in pool.map(is_open, block) if h]
    print("  %d device(s) answered on port %d" % (len(hosts), port))
    time.sleep(1)
    for host in hosts:
        try:
            model, serial = identify(host, port)
        except (OSError, ChargerError) as e:
            print("  %s: answers, but is not the charger (%s)" % (host, e))
            continue
        print("  %s: model %s, serial %s" % (host, model or "?", serial or "?"))
        if model.startswith(("A7300", "A011", "A022")):
            return host
    raise ChargerError("no FoxESS charger found. If you know its IP address, run: python ev_reader.py --test <address>")


def send(url, key, reading):
    req = urllib.request.Request(url.rstrip("/") + "/api/ev", json.dumps(reading).encode(), {
        "Authorization": "Bearer " + key, "Content-Type": "application/json", "User-Agent": "home-tablet-ev-reader"})
    try:
        urllib.request.urlopen(req, timeout=20, context=TLS).close()
    except urllib.error.HTTPError as e:
        hint = " (check access_key)" if e.code == 401 else ""
        raise ChargerError("dashboard answered HTTP %d%s" % (e.code, hint))
    except urllib.error.URLError as e:
        if isinstance(e.reason, ssl.SSLCertVerificationError) and "truststore" not in sys.modules:
            raise ChargerError("certificate check failed. Run: python -m pip install truststore")
        raise


def main():
    ini = configparser.ConfigParser(interpolation=None)
    ini.read(HERE / "ev_reader.ini", encoding="utf-8-sig")
    cfg = ini["reader"] if ini.has_section("reader") else {}
    fixed_host, port = cfg.get("charger_ip", "").strip(), int(cfg.get("charger_port", "502"))
    url, key = cfg.get("dashboard", "").strip(), cfg.get("access_key", "").strip()
    interval = max(30, int(cfg.get("seconds", "60")))
    test = "--test" in sys.argv
    if test and sys.argv[-1] != "--test":
        fixed_host = sys.argv[-1]

    if not test and (not url or not key):
        sys.exit("Copy ev_reader.example.ini to ev_reader.ini and fill in dashboard and access_key.")

    host, fails = fixed_host, 0
    while True:
        started = time.monotonic()
        try:
            if not host:
                print("Looking for the charger...")
                host = find_charger(port)
            reading = read_charger(host, port)
            if test:
                print("Charger at %s: %s" % (host, json.dumps(reading)))
                return
            fails = 0
            send(url, key, reading)
            print(time.strftime("%H:%M"), reading["status"], "%.1f kW" % reading["powerKw"], flush=True)
        except (OSError, ChargerError) as e:
            if test:
                sys.exit("Failed: %s" % e)
            print(time.strftime("%H:%M"), "problem:", e, flush=True)
            fails += 1
            if fails >= 5 and not fixed_host:
                host, fails = "", 0  # its address may have changed: search again
        time.sleep(max(5, interval - (time.monotonic() - started)))


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
