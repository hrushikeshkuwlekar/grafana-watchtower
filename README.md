# Grafana Watchtower — Sound Alerts & Red Screen Glow for Any Grafana Dashboard

*Watchtower: audible alarms for any Grafana screen. Powered by **JARVIS**, a **J**avaScript **A**larm for **R**ed **V**alues **I**n **S**creens.*

**Grafana Watchtower** is a free, zero-install **Grafana bookmarklet** that turns any Grafana dashboard into an audible NOC alarm. When a panel turns red, it **plays an alert sound**, makes the **whole screen glow red**, and **flashes the browser tab** with a live alert count. You don't need a Grafana plugin, a server, an API key or admin rights. Click a bookmark and the dashboard starts watching itself.

It's built for **NOC wall screens, SRE on-call desks and Kubernetes monitoring dashboards**, where someone has to *notice* a red panel even when they aren't looking at the screen.

**[➜ Install page (drag the button to your bookmarks bar)](https://hrushikeshkuwlekar.github.io/grafana-watchtower/install.html)** · latest is v2 · [v1 (classic) installer](https://hrushikeshkuwlekar.github.io/grafana-watchtower/v1.html)

![Grafana Watchtower showing an alert detail card over a Grafana dashboard with red panels](docs/alert-detail-card.png)

---

## Why Grafana Watchtower?

Grafana dashboards are great at *showing* problems, but a stat panel turning red makes no sound. Grafana Alerting needs contact points, notification policies and usually admin access, and it notifies people's phones, not the room. Watchtower fills the gap:

- 🔊 **Audible alarm in the browser:** a light two-note chime that repeats until someone acknowledges it.
- 🟥 **Red screen glow:** the edges of the screen pulse red, so it's visible from across the room.
- 🔴 **Tab alert badge:** the favicon becomes a red counter and the tab title flashes `🔴 3 ALERTS`, so you see it even when the tab is in the background.
- ✅ **Acknowledge button:** stops the sound for the current alerts. Any *new* red panel sounds it again.
- 🔇 **One-click mute.**
- 🧭 **Works on any dashboard:** it reads Grafana's own threshold colours, so you don't configure panel names.
- 🖱️ **Draggable HUD with a hover detail card:** a small overlay in the corner. Hover it to see every firing panel and its value, and click an alert to jump to that panel.
- ⏱️ **Firing duration:** each alert shows how long it has been red ("since 14:02 · 12m"), oldest first.
- 👁️ **Keep the screen awake (v2):** the eye button stops a wall screen from going to sleep. Open eye = kept awake.
- 🔔 **Spoken alerts (v2):** the bell button reads new alerts aloud: "Disk Used, 95 percent". Off until you switch it on.
- 💬 **Desktop notifications (v2):** a new red alert while the Grafana tab is hidden pops up an operating-system notification.
- 🛡️ **Watchdog (v2):** an amber alarm when Watchtower can no longer see the dashboard: panels gone, the login form showing, or every panel showing "No data" for a minute.
- 🔒 **Private by design:** runs entirely in your browser tab, makes no network requests, collects no telemetry.

![Red screen glow when Grafana panels cross a red threshold](docs/red-screen-glow.png)

---

## How it works

Every 2 seconds Watchtower scans every panel on the open dashboard and asks one question: **did Grafana paint this value red?**

A panel counts as an alert when Grafana renders it red because of:

| Grafana feature | Example |
|---|---|
| Stat panel, **colour mode: value**, above a red threshold | `91%` in red |
| Stat panel, **colour mode: background** | red tile |
| **Value mapping** to a red colour | `DOWN` in red |
| **Table** cell with colour-text / colour-background | a red `93` in a host table |
| **Bar gauge** above a red threshold | red `90` |
| **Alert list** panel showing firing rules | red "Alerting" |

Orange and yellow (warning) thresholds are ignored, and so are time-series lines that happen to be drawn in red.

Grafana only draws panels once they've been scrolled into view, so on launch (and whenever you switch dashboard) Watchtower **scrolls through the page once to load every panel**, then returns you to where you were.

---

## Install (30 seconds)

### Option A: drag and drop
1. Open the **[install page](https://hrushikeshkuwlekar.github.io/grafana-watchtower/install.html)** (or open [`v2.html`](v2.html) locally). To stay on version 1, use the [v1 installer](https://hrushikeshkuwlekar.github.io/grafana-watchtower/v1.html) instead.
2. Drag the red **🔴 Watchtower** button onto your bookmarks bar.

### Option B: create the bookmark by hand
1. Show the bookmarks bar: `⌘⇧B` (macOS) or `Ctrl+Shift+B` (Windows/Linux).
2. Right-click the bookmarks bar → **Add page…**
3. **Name:** `Watchtower`. **URL:** paste the *entire* contents of [`grafana-noc-alert.bookmarklet.txt`](grafana-noc-alert.bookmarklet.txt). It's one line starting with `javascript:`.
4. Save.

> ⚠️ Don't paste the code into the address bar. Chrome strips the `javascript:` prefix there, so it won't run. Bookmarklets only run when saved as a bookmark and clicked.

### Run it
Open your Grafana dashboard and **click the bookmark**. A soft start-up chime confirms it's running, and the HUD appears in the bottom-right corner.

---

## Using the HUD

| Control | What it does |
|---|---|
| **Hover** the HUD | Opens the detail card: every firing panel, its value, firing or acknowledged state and how long it has been firing (oldest first), the number of panels watched, and the last scan time |
| **Click an alert** in the card | Scrolls to that panel and flashes it |
| **✓ Acknowledge** | Stops the chime and dims the red glow. A new red panel re-arms it, and a cleared alert is forgotten. Also silences a watchdog alarm |
| **👁 Eye** | Keep the screen awake. Open eye = on, closed eye = off. Remembered per Grafana site. Needs HTTPS; on plain HTTP the eye shows a slash and its tooltip says why |
| **🔔 Bell** | Spoken alerts on or off. Remembered per Grafana site |
| **🔈 Mute** | Silences all sound until you unmute |
| **Drag** the HUD | Moves it anywhere. The position is remembered per Grafana site |
| **Double-click** the title | Snaps the HUD back to the bottom-right corner |
| **Click the reactor ring** | Re-sweeps the dashboard to load every panel |

---

## Configuration

Edit the tunables at the top of [`grafana-noc-alert.src.js`](grafana-noc-alert.src.js), then rebuild the bookmarklet (see [Build](#build-from-source)).

| Setting | Default | Meaning |
|---|---|---|
| `CHECK_EVERY_MS` | `2000` | How often panels are scanned |
| `REPEAT_EVERY_MS` | `7500` | How often the chime repeats until acknowledged |
| `VOLUME` | `0.35` | Chime volume (0–1) |
| `SWEEP_ON_LOAD` | `true` | Scroll through the dashboard once so lazy-loaded panels render |
| `SWEEP_EVERY_MS` | `0` | Re-sweep periodically, e.g. `300000` (5 min), to keep off-screen panels fresh on long dashboards |
| `RAISE_AFTER_CHECKS` | `1` | A panel must read red this many scans in a row before it alarms. Raise to `2` or `3` if refreshes cause false chimes (each extra scan delays alarms by about 2 s) |
| `IGNORE` | `[]` | Panel titles never treated as alerts (e.g. a text panel styled red) |
| `RULE_PACKS` | all `true` | Built-in title rules for panels whose thresholds aren't set up to turn red, in four packs: `alerting` (Firing Alerts), `kubernetes` (Pods Pending, CrashLoopBackOff, Nodes NotReady …), `capacity` (… % of Allocatable, Max Node Disk % ≥ 85) and `jvm` (heap, GC, CPU). Set a pack to `false` if your dashboards use one of its titles for something that isn't a problem |
| `WATCHDOG` | `true` | Amber alarm when the dashboard can no longer be watched: no panels found, Grafana's login form showing, or every panel showing No data or an error. Only arms after panels have been seen, so the home page never alarms |
| `WATCHDOG_AFTER_MS` | `60000` | How long a watchdog problem must last before it alarms |
| `WATCHDOG_REPEAT_MS` | `60000` | How often the soft watchdog chime repeats until acknowledged or fixed |
| `NOTIFY` | `true` | Desktop notification for a new red alert while the tab is hidden. Permission is asked on your first click on a HUD control. Needs HTTPS |
| `MY_RULES` | `[]` | Your own `['Panel title', '>=', 85]` rules. Comparisons: `>` `>=` `<` `<=` `==` `!=` (a rule with any other comparison is skipped with a console warning). Rules add alerts and never hide one |

---

## Compatibility

- **Grafana:** tested on **Grafana 10.4, 11.3, 13.0 and 13.2** (OSS), including untitled tiles, tiles with one or several drill-down links, solid and gradient backgrounds, value mappings and legacy red colours. The panel selectors also cover Grafana 8, 9 and 12.
- **Browsers:** Chrome, Edge and Brave (Chromium). Firefox and Safari 16.4+ should work too (older Safari versions can’t run it).
- **Data sources:** any. Prometheus, Loki, InfluxDB, Elasticsearch, MySQL, PostgreSQL, CloudWatch and others all work, because Watchtower reads the rendered dashboard, not the queries.
- **Kiosk / TV mode:** works in `?kiosk` mode, which is the ideal setup for NOC wall screens.

### Known limitations
- Panels inside **collapsed rows** aren't rendered by Grafana, so expand any rows you want watched.
- Gauges, graph lines and heatmaps are drawn on a `<canvas>`, so their colour can't be read. Stat, bar gauge, table and alert-list panels are watched.
- On long, scrolling dashboards in newer Grafana, panels outside the viewport pause refreshing. Use kiosk mode, fit the dashboard to one screen, or set `SWEEP_EVERY_MS`.
- Browsers block audio until a user gesture. Clicking the bookmark counts as one, so the sound works straight away.
- **Keep-awake (eye) and desktop notifications need HTTPS** (or `localhost`). On a plain-HTTP Grafana the eye shows a slash and notifications stay off; everything else works.
- A **full page reload** removes any bookmarklet, including Watchtower. If Grafana reloads the page (for example a hard redirect to the login page when a session expires), the watchdog can't alarm. The HUD disappearing is the sign.

---

## Build from source

[`grafana-noc-alert.src.js`](grafana-noc-alert.src.js) is the readable source. The bookmarklet file and the drag button in `v2.html` are generated from it:

```bash
node build-bookmarklet.js
```

The build strips comments, URL-encodes the code, checks that it parses as valid JavaScript and that it round-trips, and then updates:
- `grafana-noc-alert.bookmarklet.txt`
- the drag-to-install button in `v2.html`

The v1 installer (`v1.html` and `grafana-noc-alert.v1.bookmarklet.txt`) is frozen and never rebuilt; the build checks that the two still match.

Node.js 18+ is all you need. There are no dependencies.

---

## Files

| File | Purpose |
|---|---|
| [`grafana-noc-alert.src.js`](grafana-noc-alert.src.js) | Readable, commented source |
| [`grafana-noc-alert.bookmarklet.txt`](grafana-noc-alert.bookmarklet.txt) | Ready-to-paste bookmarklet (`javascript:…`), latest version |
| [`v2.html`](v2.html) | Installer for the latest version (v2) |
| [`v1.html`](v1.html) · [`grafana-noc-alert.v1.bookmarklet.txt`](grafana-noc-alert.v1.bookmarklet.txt) | Frozen installer and bookmarklet for version 1 (classic) |
| [`install.html`](install.html) | Redirects to the latest installer (`v2.html`) |
| [`build-bookmarklet.js`](build-bookmarklet.js) | Regenerates the bookmarklet from the source |

---

## FAQ

**Can Grafana play a sound when a panel turns red?**
Not natively. Grafana Alerting sends notifications to contact points (email, Slack, PagerDuty), but the dashboard itself stays silent. Grafana Watchtower adds an in-browser audible alarm to any dashboard.

**Do I need to install a Grafana plugin or have admin access?**
No. It's a bookmarklet that runs in your own browser tab on top of the dashboard. Nothing is installed on the Grafana server.

**Does it send my dashboard data anywhere?**
No. It makes no network requests at all. Everything stays in the tab.

**Does it work with Grafana Cloud?**
Yes. It runs on any Grafana web UI, whether self-hosted or Grafana Cloud.

**How do I stop the alarm?**
Click **✓** to acknowledge the current alerts, or the speaker icon to mute everything. Reloading the page removes Watchtower completely.

**Can I watch several dashboards?**
Yes. Open each one in its own tab and click the bookmark in each. If you switch dashboards inside the same tab, Watchtower keeps running and re-sweeps the new dashboard.

---

## License

Copyright 2026 Hrushikesh Kuwlekar. Licensed under the [Apache License, Version 2.0](LICENSE).

---

**Keywords:** Grafana alert sound · Grafana audio alarm · Grafana dashboard notification · Grafana bookmarklet · NOC monitoring screen · SRE on-call · Kubernetes dashboard alerting · Prometheus Grafana alarm · red panel alert · browser alert sound · Grafana kiosk mode
