# PortalTab (2-Window Edition + Extras) — Task 03

A pure Vanilla HTML, CSS, and JavaScript cross-window physics sandbox built for **Script Wars 2026 — Task 03 (`PORTAL_TAB.JS`)**, using `BroadcastChannel`, `requestAnimationFrame` with delta time, viewport-to-desktop coordinate mapping, and heartbeat-based peer cleanup.

## Features Implemented
- **Checkpoint 1 (Physics & Peer Discovery):** `<canvas>` ball rendering, click-and-flick launching, `crypto.randomUUID()` window IDs, automatic peer discovery over `BroadcastChannel` (`portaltab-sync`), and a live HUD.
- **Checkpoint 2 (Portal Handoff & Heartbeat):** Periodic + `resize` bounds broadcasts accounting for `chromeOffsetY = window.outerHeight - window.innerHeight`, horizontal handoffs preserving velocity and vertical alignment, glowing active portal edges, and `beforeunload` + `1400ms` stale-peer pruning so closing a window reverts the edge to a solid wall within 1–2 seconds.
- **Controls & Extras:** **Reset / Spawn Ball** (`Space`), **Clear Balls** (`C`), **Trails** toggle, **Gravity** toggle (`G`), `localStorage` preference persistence, multi-ball support, and 4-way (left/right/top/bottom) + 3+ window mesh handoffs.

## Setup Instructions
1. Serve the project folder over HTTP (for example, `npx serve .` or `python -m http.server 5500`) or open the deployed live URL.
2. Open the **same URL in 2 (or 3+) browser windows** and arrange them side-by-side (or stacked vertically for top/bottom portals).
3. Click-and-flick anywhere on the canvas to launch balls, or use **Reset / Spawn Ball**.
4. Close one window to verify that the neighboring glowing edge reverts to a solid wall within ~1.4 seconds.

## Demo Media (Screenshots )
- ![PortalTab 4-Window Handoff](./assets/handoff.png)

## Live Deployment
- deployed URL: `https://#>`

## Required Questions

### Question 01
When a ball crosses an active portal edge, `sendHandoff()` posts this payload over `BroadcastChannel` (`portaltab-sync`):
- `type`: `"handoff"`
- `transferId`: `crypto.randomUUID()`
- `fromId`: sender `WINDOW_ID`
- `toId`: `targetPeer.peerId`
- `direction`: `"to-right" | "to-left" | "to-bottom" | "to-top"`
- `ball`: `{ x, y, vx, vy, radius, color }`
- `timestamp`: `Date.now()`

If **Window B** is placed slightly lower than **Window A**, `y` is adjusted inside `sendHandoff()` using desktop coordinates from `getWindowBounds()` (where `y = window.screenY + chromeOffsetY` and `chromeOffsetY = Math.max(0, window.outerHeight - window.innerHeight)`):

```javascript
const ballScreenY = selfBounds.y + currentBall.y;
const targetY = Math.max(
  currentBall.radius,
  Math.min(targetPeer.bounds.height - currentBall.radius, ballScreenY - targetPeer.bounds.y)
);