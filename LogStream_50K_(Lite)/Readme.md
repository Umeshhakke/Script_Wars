# LOGSTREAM_50K.JS — Zero-Jank Virtualized Terminal

A pure Vanilla HTML, CSS, and ES Module JavaScript log inspector built for **Script Wars 2026 — Task 04 (`LOGSTREAM_50K (Lite)`)**. It loads **50,000** initial logs, ingests **25 new logs/sec** using `requestAnimationFrame` batching, and maintains a strict hard cap of **60** `.log-row` DOM nodes at all times.

## Features Implemented
- **Virtualized List & Hard DOM Cap (Checkpoint 1):** Fixed `28px` row height, `transform: translate3d(0, var(--offset-y), 0)` with `will-change: transform`, full-height `#spacer`, `getVisibleRange()` with `overscan = 5`, Pause/Resume stream toggle, and live stats (**Total Logs**, **Filtered Count**, **Active DOM Nodes**).
- **Sticky Auto-Scroll, Filtering & Jump-to-Match (Checkpoint 2):** Auto-scrolls when pinned to the bottom, pauses immediately on manual scroll-up with a **Jump to Latest** button, filters both historical and incoming logs by `INFO`, `WARN`, `ERROR`, and `DEBUG`, and supports live keyword and Regex search (with invalid-regex error handling), XSS-safe DOM-node highlighting (`textContent` + `<span>` nodes, no `innerHTML`), and **Prev / Next Match** navigation.
- **UI & Extras:** Live **Canvas** error-rate sparkline (`ERR/s`), pulsing **LIVE / PAUSED** status badge, color-coded level accent borders, keyboard shortcuts (`/` to focus search, `Enter` / `Shift+Enter` to jump Next/Previous match), and `beforeunload` stream/timer cleanup.

## Project Structure
- `index.html` — Terminal layout, status badge, level filters, search bar, telemetry stats bar, sparkline canvas, and virtual viewport (`#viewport` > `#spacer` > `#pool`).
- `styles.css` — Dark terminal theme, fixed row height, level colors, highlight styles, custom scrollbar, and `contain: strict`.
- `generator.js` — Synthetic log generator (`createLogEntry`, `generateInitialLogs`, `startLogStream`).
- `app.js` — Pooled virtualizer, `requestAnimationFrame` batch flusher, index-based filtering, match navigation, keyboard shortcuts, and sparkline renderer.

## Running Locally
Serve the project folder over HTTP (do not open via `file://` so ES modules load properly):

```bash
npx serve .