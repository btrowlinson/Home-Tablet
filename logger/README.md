# Energy data logger

A standalone Google Apps Script that lives inside the **312 Moreland Rd — Energy Logger** sheet. It is independent of the tablet dashboard and the Cloudflare Worker.

Every morning between 6 and 7am it:

1. Logs yesterday's 5-minute FoxESS data (and any of the previous 6 days that are missing).
2. Re-pulls the last 7 days of Amber metered usage, because Amber's data arrives late and is revised.
3. Pulls hourly sunshine, temperature and cloud for the same days from Open-Meteo.
4. Rebuilds the last 7 daily summary rows and their flags.
5. Emails you if grid import in any hour between 6 and 9pm was above 0.03 kWh.

## Tabs it creates

| Tab | Contents |
| --- | --- |
| `5min 2026-Q4` (one per quarter) | Solar, load, grid import/export, battery charge/discharge, battery %, per-string solar, temperatures, grid voltage |
| `Amber 30min` | Metered kWh, cost, price, spot price, renewables %, quality, per channel |
| `Weather` | Hourly sunshine (W/m²), temperature, cloud |
| `Daily log` | One row per day: totals, costs, 6–9pm figures, battery timings, solar vs expected, ZeroHero comparison, flags |
| `Flags` | One row per flagged event with the likely cause |

The older tabs (`Daily`, `Monthly`, `Amber_30min`, `Log`, `Config`) are not touched.

## Install (about 5 minutes)

1. Open the Energy Logger sheet, then **Extensions → Apps Script**.
2. Delete whatever is in the editor, paste the whole of `EnergyLogger.gs`, and save.
3. Reload the sheet. An **Energy Logger** menu appears after a few seconds.
4. **Energy Logger → 1. Set keys**: paste the FoxESS API key, then the Amber token. The first time, Google asks you to authorise the script: choose your account, then **Advanced → Go to (project name)** and **Allow**.
5. **2. Test connections**: both lines should say OK.
6. **3. Turn on daily logging**.
7. **Run now** to log the last week straight away. **Backfill from a date…** loads older history in the background.

## Flags

| Flag | Meaning |
| --- | --- |
| 6-9pm import | An hour between 6 and 9pm imported more than 0.03 kWh. Includes the likely cause. Emailed. |
| Battery low at 6pm | Below 50% at 6pm |
| Battery not full by 4pm | On a sunny day (30+ kWh expected) |
| Off-window grid import | More than 3 kWh imported outside 11am–4pm |
| Import during price spike | Bought above 100 c/kWh |
| Solar below expected | Under 60% of what the day's sunshine predicts |
| Overnight load up | 1–4am load 30% above its 30-day norm |
| FoxESS and meter disagree | Import differs from Amber's meter by more than 10% |
| Gaps in inverter data / No inverter data / all zero | Data problems |

Thresholds and tariff rates are in the `CFG` block at the top of the script.

## Notes

- The 6–9pm figures use FoxESS readings at first ("FoxESS (provisional)") and switch to Amber's meter once that data arrives, a day or two later. The meter is what a retailer would bill on.
- "ZeroHero cost" prices the day's actual grid flows at ZeroHero rates. It understates ZeroHero's value, because the battery would be scheduled differently on that plan.
- "Expected solar" is a simple estimate: horizontal sunshine × 10.45 kWp × 0.78. Use it for trends, not absolutes.
- If FoxESS refuses the extra readings (per-string, temperatures, voltage), the script falls back to the core ones and says so in **Test connections**.
- The logic was tested against simulated FoxESS, Amber and Sheets behaviour; the first real run is the real test.
