const GRID_SIZE = 16;
const CELL_COUNT = GRID_SIZE * GRID_SIZE;
const EMPTY_COLOR = "#ffffff";
const STORAGE_KEY = "pixelreplay_state_v1";

const state = {
  cells: Array(CELL_COUNT).fill(EMPTY_COLOR),
  tool: "brush", // "brush" | "eraser" | "bucket"
  color: "#0f172a",
  undoStack: [],     // Array of stroke objects: { cells: [{ index, prevColor, nextColor }] }
  redoStack: [],     // Cleared on any new edit
  replayLog: [],     // Separate chronological log of { index, color }
  isDrawing: false,
  activeStroke: null,
  visitedInStroke: new Set(),
  isReplaying: false,
  replaySpeed: 1,
  replayTimerId: null,
};

const els = {
  grid: document.getElementById("grid"),
  palette: document.getElementById("palette"),
  colorPicker: document.getElementById("color-picker"),
  undoBtn: document.getElementById("undo-btn"),
  redoBtn: document.getElementById("redo-btn"),
  clearBtn: document.getElementById("clear-btn"),
  exportBtn: document.getElementById("export-btn"),
  replayBtn: document.getElementById("replay-btn"),
  status: document.getElementById("status-output"),
};

function buildGrid() {
  const frag = document.createDocumentFragment();
  for (let i = 0; i < CELL_COUNT; i++) {
    const cell = document.createElement("div");
    cell.className = "cell";
    cell.dataset.index = String(i);
    cell.style.backgroundColor = state.cells[i];
    frag.appendChild(cell);
  }
  els.grid.replaceChildren(frag);
}

function paintCellDOM(index, color) {
  const cell = els.grid.children[index];
  if (cell) cell.style.backgroundColor = color;
}

function syncAllCellsDOM() {
  for (let i = 0; i < CELL_COUNT; i++) {
    paintCellDOM(i, state.cells[i]);
  }
}

function saveState() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        cells: state.cells,
        undoStack: state.undoStack,
        redoStack: state.redoStack,
        replayLog: state.replayLog,
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

function loadState() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (!raw || !Array.isArray(raw.cells) || raw.cells.length !== CELL_COUNT) return;
    state.cells = raw.cells;
    state.undoStack = Array.isArray(raw.undoStack) ? raw.undoStack : [];
    state.redoStack = Array.isArray(raw.redoStack) ? raw.redoStack : [];
    state.replayLog = Array.isArray(raw.replayLog) ? raw.replayLog : [];
  } catch {
    // Fallback to blank canvas
  }
}

function updateControls() {
  els.undoBtn.disabled = state.isReplaying || state.undoStack.length === 0;
  els.redoBtn.disabled = state.isReplaying || state.redoStack.length === 0;
  els.clearBtn.disabled = false; // Always usable to cancel replay or reset board
  els.exportBtn.disabled = state.isReplaying;
  els.replayBtn.disabled = state.isReplaying || state.replayLog.length === 0;
  els.status.textContent = state.isReplaying
    ? `Replaying at ${state.replaySpeed}x…`
    : `Ready · ${state.replayLog.length} actions logged`;
}

function effectiveColor() {
  return state.tool === "eraser" ? EMPTY_COLOR : state.color;
}

function applyStrokeEdit(index) {
  if (state.isReplaying || state.visitedInStroke.has(index)) return;
  const prevColor = state.cells[index];
  const nextColor = effectiveColor();

  state.visitedInStroke.add(index);
  if (prevColor === nextColor) return;

  state.cells[index] = nextColor;
  paintCellDOM(index, nextColor);
  state.activeStroke.cells.push({ index, prevColor, nextColor });
  state.replayLog.push({ index, color: nextColor });
}

function floodFill(startIndex, fillColor) {
  const targetColor = state.cells[startIndex];
  if (targetColor === fillColor) return;

  const queue = [startIndex];
  const seen = new Set([startIndex]);
  const changes = [];

  while (queue.length > 0) {
    const idx = queue.shift();
    const prevColor = state.cells[idx];
    if (prevColor !== targetColor) continue;

    state.cells[idx] = fillColor;
    paintCellDOM(idx, fillColor);
    changes.push({ index: idx, prevColor, nextColor: fillColor });
    state.replayLog.push({ index: idx, color: fillColor });

    const row = Math.floor(idx / GRID_SIZE);
    const col = idx % GRID_SIZE;
    const neighbors = [];
    if (row > 0) neighbors.push(idx - GRID_SIZE);
    if (row < GRID_SIZE - 1) neighbors.push(idx + GRID_SIZE);
    if (col > 0) neighbors.push(idx - 1);
    if (col < GRID_SIZE - 1) neighbors.push(idx + 1);

    for (const n of neighbors) {
      if (!seen.has(n) && state.cells[n] === targetColor) {
        seen.add(n);
        queue.push(n);
      }
    }
  }

  if (changes.length > 0) {
    state.undoStack.push({ cells: changes });
    state.redoStack = [];
    saveState();
    updateControls();
  }
}

function finishStroke() {
  if (!state.isDrawing) return;
  state.isDrawing = false;

  if (state.activeStroke && state.activeStroke.cells.length > 0) {
    state.undoStack.push(state.activeStroke);
    state.redoStack = [];
    saveState();
    updateControls();
  }

  state.activeStroke = null;
  state.visitedInStroke.clear();
}

function undo() {
  if (state.isReplaying || state.undoStack.length === 0) return;
  const stroke = state.undoStack.pop();
  for (let i = stroke.cells.length - 1; i >= 0; i--) {
    const { index, prevColor } = stroke.cells[i];
    state.cells[index] = prevColor;
    paintCellDOM(index, prevColor);
  }
  state.redoStack.push(stroke);
  saveState();
  updateControls();
}

function redo() {
  if (state.isReplaying || state.redoStack.length === 0) return;
  const stroke = state.redoStack.pop();
  for (const { index, nextColor } of stroke.cells) {
    state.cells[index] = nextColor;
    paintCellDOM(index, nextColor);
  }
  state.undoStack.push(stroke);
  saveState();
  updateControls();
}

function stopReplay() {
  if (state.replayTimerId !== null) {
    clearTimeout(state.replayTimerId);
    state.replayTimerId = null;
  }
  state.isReplaying = false;
}

function clearBoard() {
  stopReplay();
  state.cells = Array(CELL_COUNT).fill(EMPTY_COLOR);
  state.undoStack = [];
  state.redoStack = [];
  state.replayLog = [];
  syncAllCellsDOM();
  saveState();
  updateControls();
}

function startReplay() {
  if (state.isReplaying || state.replayLog.length === 0) return;
  stopReplay();
  state.isReplaying = true;
  state.cells = Array(CELL_COUNT).fill(EMPTY_COLOR);
  syncAllCellsDOM();
  updateControls();

  let step = 0;
  const baseDelayMs = 120;

  const tick = () => {
    if (!state.isReplaying) return;
    if (step >= state.replayLog.length) {
      stopReplay();
      saveState();
      updateControls();
      return;
    }

    const { index, color } = state.replayLog[step];
    state.cells[index] = color;
    paintCellDOM(index, color);
    step += 1;

    const delay = Math.max(15, baseDelayMs / state.replaySpeed);
    state.replayTimerId = setTimeout(tick, delay);
  };

  state.replayTimerId = setTimeout(tick, 40);
}

function exportPNG() {
  const scale = 24;
  const canvas = document.createElement("canvas");
  canvas.width = GRID_SIZE * scale;
  canvas.height = GRID_SIZE * scale;
  const ctx = canvas.getContext("2d");

  for (let i = 0; i < CELL_COUNT; i++) {
    const x = (i % GRID_SIZE) * scale;
    const y = Math.floor(i / GRID_SIZE) * scale;
    ctx.fillStyle = state.cells[i];
    ctx.fillRect(x, y, scale, scale);
  }

  const link = document.createElement("a");
  link.download = "pixelreplay-16x16.png";
  link.href = canvas.toDataURL("image/png");
  link.click();
}

// Event delegation on the 16x16 grid
els.grid.addEventListener("pointerdown", (e) => {
  if (state.isReplaying) return;
  const cell = e.target.closest(".cell");
  if (!cell) return;
  const index = Number(cell.dataset.index);

  if (state.tool === "bucket") {
    floodFill(index, effectiveColor());
    return;
  }

  state.isDrawing = true;
  state.activeStroke = { cells: [] };
  state.visitedInStroke.clear();
  applyStrokeEdit(index);
});

els.grid.addEventListener("pointermove", (e) => {
  if (!state.isDrawing || state.isReplaying) return;
  const target = document.elementFromPoint(e.clientX, e.clientY)?.closest(".cell");
  if (!target) return;
  applyStrokeEdit(Number(target.dataset.index));
});

window.addEventListener("pointerup", finishStroke);
window.addEventListener("pointercancel", finishStroke);

document.querySelectorAll("[data-tool]").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.tool = btn.dataset.tool;
    document.querySelectorAll("[data-tool]").forEach((b) => b.classList.toggle("is-active", b === btn));
  });
});

els.palette.addEventListener("click", (e) => {
  const swatch = e.target.closest(".swatch");
  if (!swatch) return;
  state.color = swatch.dataset.color;
  state.tool = state.tool === "eraser" ? "brush" : state.tool;
  els.colorPicker.value = state.color;
  document.querySelectorAll(".swatch").forEach((s) => s.classList.toggle("is-active", s === swatch));
  document.querySelectorAll("[data-tool]").forEach((b) => b.classList.toggle("is-active", b.dataset.tool === state.tool));
});

els.colorPicker.addEventListener("input", (e) => {
  state.color = e.target.value;
  if (state.tool === "eraser") state.tool = "brush";
  document.querySelectorAll(".swatch").forEach((s) => s.classList.remove("is-active"));
  document.querySelectorAll("[data-tool]").forEach((b) => b.classList.toggle("is-active", b.dataset.tool === state.tool));
});

document.querySelectorAll("[data-speed]").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.replaySpeed = Number(btn.dataset.speed);
    document.querySelectorAll("[data-speed]").forEach((b) => b.classList.toggle("is-active", b === btn));
    if (state.isReplaying) updateControls();
  });
});

els.undoBtn.addEventListener("click", undo);
els.redoBtn.addEventListener("click", redo);
els.clearBtn.addEventListener("click", clearBoard);
els.exportBtn.addEventListener("click", exportPNG);
els.replayBtn.addEventListener("click", startReplay);

document.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || state.isReplaying) return;
  const key = e.key.toLowerCase();
  if (key === "z" && !e.shiftKey) {
    e.preventDefault();
    undo();
  } else if (key === "y" || (key === "z" && e.shiftKey)) {
    e.preventDefault();
    redo();
  }
});

loadState();
buildGrid();
updateControls();