# Idea (saved for later): Sealift Schedule Watcher

Status: **parked, not started.** Saved 27 Nov 2026 from a chat with another AI. Nothing below is built.

## The idea in one line
Watch the sealift carriers' schedule pages (NSSI, NEAS, Spliethoff) and flag the moment a sailing date or status changes for our sites (Iqaluit, Pond Inlet), e.g. the *Taiga Desgagnés*.

## Notes to check before building
- The crew app's server (Azure) would do the checking, not the browser. The work VM can't reach outside sites, so it can't be tested from there.
- Checking every few seconds is too often for someone else's public site. Every 15 to 30 minutes is plenty (schedules change a few times a week) and won't get us blocked. Check each site's terms first.
- NSSI publishes an HTML table (arcticsealift.com/en/schedule.php). NEAS publishes a PDF (only re-read it when the link changes). Spliethoff: not looked at yet.
- Would show as a small "Sealift" panel or alert. It should not change the Calendar or the Overlook plan by itself.

## Original suggestion (as pasted)
Ah—got it. You are not asking your app to invent a countdown; **your watcher itself needs to poll/check the carrier website continuously at high frequency (every few seconds)** so the exact second NSSI updates a row—like **`Taiga Desgagnés`** changing a date (`27/09`, `02/10`) or status (`Sailed` → `Arrived and discharged`) for **Iqaluit** or **Pond Inlet**—your system catches it immediately and updates your Overlook.

### 1. How to Build a High-Frequency Website Watcher Safely

If you ping `[arcticsealift.com/en/schedule.php](https://arcticsealift.com/en/schedule.php)` literally every 1.0 second nonstop, their web server/WAF will rate-limit or block your IP. To get **near-instant (second-level) detection** without getting blocked:

* **Conditional HTTP Requests (`ETag` / `Last-Modified` / `HEAD`):**
* Send a lightweight `HEAD` or conditional `GET` (`If-None-Match` / `If-Modified-Since`) every **5–10 seconds** (or 1–2 seconds during critical cut-off/arrival windows).
* If the page hasn't changed, the server immediately returns `304 Not Modified` with zero HTML body—virtually zero bandwidth and completely polite to their server.
* The exact second the page changes (`200 OK`), your watcher immediately downloads the HTML, parses the table, and updates your database.


* Row-Level Hash Diffing on `Taiga Desgagnés` & Target Ports:


* Parse the NSSI schedule table into structured rows: `{ vessel, voyage, port, arrivalDate, departureDate, status }` (matching the exact columns in your screenshot: e.g., `Taiga Desgagnés | 3 | Ste-Catherine | 27/09 | 02/10 | Sailed`).


* Compute a SHA-256 hash per row. The moment any hash changes for **`Taiga Desgagnés`**, **`Iqaluit`**, or **`Pond Inlet`**, push an instant **Server-Sent Event (SSE) / WebSocket** update to your Overlook screen with the exact timestamp (`Detected at 16:24:03`) and what changed (`"Taiga · Iqaluit ETA changed 14/06 → 16/06"`).




* **Same Watcher Pattern for `NEAS` & `Spliethoff`:**
* **NEAS (`neas.ca`):** Poll the schedule page every 10–15 seconds for changes to the PDF link or timestamp (`sailing_schedule (...)`), and only download/re-parse the PDF when the URL or `Last-Modified` header changes.
* **Spliethoff:** Poll their voyage/port call endpoint or page URL with the same conditional `ETag`/`Last-Modified` check.



---

### 2. What Shows Up on Your Overlook Screen

* **Live Watcher Status Badge:** Shows `Watcher: Live · Last checked 2s ago` (with manual **"Check Now"** button and carrier status dots for **NSSI**, **NEAS**, **Spliethoff**).
* Pinned Watchlist (`Taiga Desgagnés` + `IQA` & `POND`):


* Displays the exact live values scraped from their table (Cut-Off, Arrival, Departure, Status)—plus any **live countdown/timer** published on their page—and highlights any row in amber/green the exact second a change is detected, with a **"Last updated HH:MM:SS"** stamp.





---

### Spec to Hand Straight to Your Builder

> "We need a real-time **Sealift Schedule Watcher** on our backend that monitors **NSSI** (`[arcticsealift.com/en/schedule.php](https://arcticsealift.com/en/schedule.php)`), **NEAS**, and **Spliethoff** at high frequency (every few seconds using conditional `ETag` / `Last-Modified` checks so we don't get rate-limited) and pushes updates live to the **Crew-Project Overlook**:
> 1. **Parse NSSI Schedule Rows:** Extract `Vessel` (specifically watching **`Taiga Desgagnés`** and other NSSI vessels), `Voyage`, `Port` (filtering/highlighting **`Iqaluit`** and **`Pond Inlet`**), `Date 1 (Arrival/Cut-off)`, `Date 2 (Departure)`, and `Status` (e.g., `Sailed`, `Arrived and discharged`), plus any countdown/timer text on the site.
> 
> 
> 2. **Instant Change Detection (Down to the Second):** Hash each parsed row; the exact second any date or status changes on the carrier site, log the exact `HH:MM:SS` diff and push it immediately via WebSocket/SSE to our Overlook timeline.
> 3. **UI Display:** Show a live `Watcher: Live (checked Xs ago)` indicator, highlight **`Taiga Desgagnés`** and **`IQA` / `POND**` rows on the Overlook timeline, and flash a timestamped alert banner whenever a carrier updates a date or status."
> 
> 
> 
>