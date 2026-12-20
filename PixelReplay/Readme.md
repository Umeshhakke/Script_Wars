# PixelReplay — 16×16 Pixel Art Studio

Task 02 submission for [Script Wars 2026](https://geekhaven-scriptwars-2026.vercel.app/) ([PixelReplay](https://geekhaven-scriptwars-2026.vercel.app/tasks/pixel-replay)), built in pure Vanilla HTML, CSS, and JavaScript with zero external libraries or frameworks.

## Live Deployment
- **Live Site:** `https://scriptwars-pixelreplay-two.vercel.app/` *(replace before submitting)*
- **Repository:** `https://github.com/Umeshhakke/Script_Wars`

## Screenshots & Demo
Place your screenshots and recording in `images/` next to this `Readme.md`:

- ![PixelReplay Studio Overview](images/overview.png)
- [![Time-Lapse Replay in Progress](images/overview.png)](https://github.com/Umeshhakke/Script_Wars/blob/main/PixelReplay/images/demo.mp4)

> Note: GitHub Markdown does not inline-play `.mp4` files committed directly to a repository (even after compression to **423 KB**, commit `be07385`). Clicking the preview card opens `images/demo.mp4`, or you can paste a GitHub `user-attachments` URL (uploaded via an issue or PR comment) on its own line if you want inline playback.
> - **Demo video (`demo.mp4`):** [View on GitHub](https://github.com/Umeshhakke/Script_Wars/blob/main/PixelReplay/images/demo.mp4) · [Raw download](https://github.com/Umeshhakke/Script_Wars/raw/refs/heads/main/PixelReplay/images/demo.mp4) (**423 KB**)
## Features Implemented
- **16×16 Interactive DOM Grid:** CSS Grid (`repeat(16, 1fr)`) with `data-index` cells and a single delegated pointer listener on `#grid`.
- **Painting Tools:** Click and click-and-drag Brush, Eraser, Paint Bucket (Flood Fill), palette swatches, `<input type="color">`, and PNG export.
- **Branching Undo/Redo:** Stroke-grouped history with Undo/Redo buttons and `Ctrl+Z` / `Ctrl+Y` (plus `Cmd` / `Shift+Z`), clearing `redoStack` on any new edit.
- **Time-Lapse Replay:** Sequential playback from a blank grid at `1x`, `2x`, and `4x` speeds while locking edits during playback.
- **Persistence:** Saves `cells`, `undoStack`, `redoStack`, and `replayLog` to `localStorage`, plus a **Clear Board** reset.

## Data Structures

### Undo / Redo Stacks
- `state.undoStack`: Stack of stroke objects `{ cells: [{ index, prevColor, nextColor }, ...] }`. A continuous drag or flood fill is grouped into one entry.
- `state.redoStack`: Stack of popped stroke objects for redo; cleared (`[]`) whenever a new stroke or bucket fill is committed.
- `state.visitedInStroke`: `Set<number>` tracking cell indices already touched during the active drag so revisits cannot overwrite `prevColor`.

### Replay Log
- `state.replayLog`: Separate chronological array of `{ index, color }` entries appended on every paint/erase/fill edit.

## README Questions

### Question 01
When dragging across 5 cells in one go, `applyStrokeEdit()` records `{ index, prevColor, nextColor }` entries inside `state.activeStroke.cells`, and `finishStroke()` pushes that single stroke object onto `state.undoStack`. To prevent revisiting a cell during the same drag from overwriting its original color, `applyStrokeEdit()` checks `if (state.visitedInStroke.has(index)) return;` and adds each index to the `Set` on first touch.

### Question 02
Replay reads from the separate `state.replayLog` array rather than `state.undoStack`, so undoing edits does not erase the recorded time-lapse sequence.
- **Changing speed mid-replay:** `startReplay()` schedules each step with `tick()`, which recomputes `Math.max(15, baseDelayMs / state.replaySpeed)` on the next timeout using the updated `state.replaySpeed`.
- **Clicking Clear Board mid-replay:** `clearBoard()` calls `stopReplay()` (`clearTimeout(state.replayTimerId)` and `state.isReplaying = false`), resets `state.cells`, `state.undoStack`, `state.redoStack`, and `state.replayLog`, syncs the DOM, saves to `localStorage`, and re-enables editing via `updateControls()`.