import { generateInitialLogs, startLogStream } from "./generator.js";

const ROW_HEIGHT = 28;
const OVERSCAN = 5;
const MAX_DOM_NODES = 60;
const BOTTOM_THRESHOLD = ROW_HEIGHT * 2;

const viewport = document.getElementById("viewport");
const spacer = document.getElementById("spacer");
const pool = document.getElementById("pool");

const toggleStreamBtn = document.getElementById("toggleStreamBtn");
const jumpLatestBtn = document.getElementById("jumpLatestBtn");
const searchInput = document.getElementById("searchInput");
const regexCheckbox = document.getElementById("regexCheckbox");
const prevMatchBtn = document.getElementById("prevMatchBtn");
const nextMatchBtn = document.getElementById("nextMatchBtn");
const matchCountEl = document.getElementById("matchCount");
const searchErrorEl = document.getElementById("searchError");

const statTotal = document.getElementById("statTotal");
const statFiltered = document.getElementById("statFiltered");
const statDom = document.getElementById("statDom");
const sparkCanvas = document.getElementById("errorSparkline");
const sparkCtx = sparkCanvas ? sparkCanvas.getContext("2d") : null;

const logs = generateInitialLogs(50000);
let filteredIndices = [];
let matchPositions = [];
let activeMatchCursor = -1;

let isPaused = false;
let isAutoScroll = true;
let programmaticScroll = false;
let pendingLogs = [];
let rafScheduled = false;
let errorBuckets = new Array(30).fill(0);
let currentSecErrors = 0;

// Fixed DOM pool strictly capped at MAX_DOM_NODES (60)
const rowPool = [];
for (let i = 0; i < MAX_DOM_NODES; i++) {
  const row = document.createElement("div");
  row.className = "log-row";
  row.style.display = "none";
  pool.appendChild(row);
  rowPool.push(row);
}

function getEnabledLevels() {
  const set = new Set();
  document.querySelectorAll(".level-cb:checked").forEach((cb) => set.add(cb.value));
  return set;
}

function buildMatcher() {
  searchErrorEl.textContent = "";
  const raw = searchInput.value.trim();
  if (!raw) return null;

  if (regexCheckbox.checked) {
    try {
      return new RegExp(raw, "gi");
    } catch {
      searchErrorEl.textContent = "Invalid regex";
      return null;
    }
  }
  const escaped = raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(escaped, "gi");
}

function rebuildFiltersAndMatches() {
  const levels = getEnabledLevels();
  const matcher = buildMatcher();

  filteredIndices = [];
  matchPositions = [];

  for (let i = 0; i < logs.length; i++) {
    const entry = logs[i];
    if (!levels.has(entry.level)) continue;
    const fIdx = filteredIndices.length;
    filteredIndices.push(i);

    if (matcher) {
      matcher.lastIndex = 0;
      if (matcher.test(entry.text)) {
        matchPositions.push(fIdx);
      }
    }
  }

  activeMatchCursor = matchPositions.length > 0 ? 0 : -1;
  updateMatchControls();
  spacer.style.height = `${filteredIndices.length * ROW_HEIGHT}px`;
  render();
}

function appendFiltered(startIdx) {
  const levels = getEnabledLevels();
  const matcher = buildMatcher();

  for (let i = startIdx; i < logs.length; i++) {
    const entry = logs[i];
    if (entry.level === "ERROR") currentSecErrors += 1;
    if (!levels.has(entry.level)) continue;
    const fIdx = filteredIndices.length;
    filteredIndices.push(i);

    if (matcher) {
      matcher.lastIndex = 0;
      if (matcher.test(entry.text)) {
        matchPositions.push(fIdx);
      }
    }
  }

  if (activeMatchCursor === -1 && matchPositions.length > 0) {
    activeMatchCursor = 0;
  }
  updateMatchControls();
  spacer.style.height = `${filteredIndices.length * ROW_HEIGHT}px`;
}

function updateMatchControls() {
  const count = matchPositions.length;
  matchCountEl.textContent = `${count} ${count === 1 ? "match" : "matches"}`;
  prevMatchBtn.disabled = count === 0;
  nextMatchBtn.disabled = count === 0;
}

function setHighlightedText(container, text, matcher) {
  container.textContent = "";
  if (!matcher) {
    container.textContent = text;
    return;
  }
  matcher.lastIndex = 0;
  let lastIndex = 0;
  let match;
  while ((match = matcher.exec(text)) !== null) {
    if (match[0].length === 0) {
      matcher.lastIndex += 1;
      continue;
    }
    if (match.index > lastIndex) {
      container.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
    }
    const mark = document.createElement("span");
    mark.className = "hit";
    mark.textContent = match[0];
    container.appendChild(mark);
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    container.appendChild(document.createTextNode(text.slice(lastIndex)));
  }
}

function getVisibleRange(scrollTop, viewportHeight, rowHeight, totalCount, overscan = OVERSCAN) {
  const start = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const visibleCount = Math.ceil(viewportHeight / rowHeight) + overscan * 2;
  const end = Math.min(totalCount, start + visibleCount);
  return { start, end, offsetY: start * rowHeight };
}

function render() {
  const totalFiltered = filteredIndices.length;
  const viewportHeight = viewport.clientHeight || 600;
  const { start, end } = getVisibleRange(viewport.scrollTop, viewportHeight, ROW_HEIGHT, totalFiltered);

  const sliceCount = Math.min(MAX_DOM_NODES, Math.max(0, end - start));
  const matcher = buildMatcher();
  const activeFilteredMatch = activeMatchCursor >= 0 ? matchPositions[activeMatchCursor] : -1;

  for (let i = 0; i < MAX_DOM_NODES; i++) {
    const row = rowPool[i];
    if (i >= sliceCount) {
      if (row.style.display !== "none") row.style.display = "none";
      continue;
    }

    const filteredIdx = start + i;
    const entry = logs[filteredIndices[filteredIdx]];
    const offsetY = filteredIdx * ROW_HEIGHT;

    row.style.display = "block";
    row.style.setProperty("--offset-y", `${offsetY}px`);
    row.className = `log-row lvl-${entry.level}${filteredIdx === activeFilteredMatch ? " active-match" : ""}`;
    setHighlightedText(row, entry.text, matcher);
  }

  statTotal.textContent = logs.length.toLocaleString();
  statFiltered.textContent = totalFiltered.toLocaleString();
  statDom.textContent = String(document.querySelectorAll(".log-row").length);
}

function jumpToMatch(delta) {
  if (matchPositions.length === 0) return;
  activeMatchCursor = (activeMatchCursor + delta + matchPositions.length) % matchPositions.length;
  const targetFilteredIdx = matchPositions[activeMatchCursor];
  const targetScrollTop = Math.max(0, targetFilteredIdx * ROW_HEIGHT - viewport.clientHeight * 0.35);

  isAutoScroll = false;
  jumpLatestBtn.classList.remove("hidden");
  programmaticScroll = true;
  viewport.scrollTop = targetScrollTop;
  render();
}

function flushPendingLogs() {
  rafScheduled = false;
  if (pendingLogs.length === 0) return;

  const prevLen = logs.length;
  for (let i = 0; i < pendingLogs.length; i++) {
    logs.push(pendingLogs[i]);
  }
  pendingLogs = [];

  appendFiltered(prevLen);

  if (isAutoScroll) {
    programmaticScroll = true;
    viewport.scrollTop = spacer.scrollHeight;
  }
  render();
}

function scheduleFlush() {
  if (!rafScheduled) {
    rafScheduled = true;
    requestAnimationFrame(flushPendingLogs);
  }
}

function drawSparkline() {
  errorBuckets.push(currentSecErrors);
  errorBuckets.shift();
  currentSecErrors = 0;

  if (!sparkCtx || !sparkCanvas) return;
  const w = sparkCanvas.width;
  const h = sparkCanvas.height;
  const maxVal = Math.max(1, ...errorBuckets);

  sparkCtx.clearRect(0, 0, w, h);
  sparkCtx.beginPath();
  errorBuckets.forEach((val, idx) => {
    const x = (idx / (errorBuckets.length - 1)) * w;
    const y = h - (val / maxVal) * (h - 4) - 2;
    if (idx === 0) sparkCtx.moveTo(x, y);
    else sparkCtx.lineTo(x, y);
  });
  sparkCtx.strokeStyle = "#f87171";
  sparkCtx.lineWidth = 1.5;
  sparkCtx.stroke();
}

viewport.addEventListener("scroll", () => {
  if (programmaticScroll) {
    programmaticScroll = false;
    render();
    return;
  }

  const distFromBottom = spacer.scrollHeight - (viewport.scrollTop + viewport.clientHeight);
  if (distFromBottom > BOTTOM_THRESHOLD) {
    isAutoScroll = false;
    jumpLatestBtn.classList.remove("hidden");
  } else {
    isAutoScroll = true;
    jumpLatestBtn.classList.add("hidden");
  }
  render();
});

jumpLatestBtn.addEventListener("click", () => {
  isAutoScroll = true;
  jumpLatestBtn.classList.add("hidden");
  programmaticScroll = true;
  viewport.scrollTop = spacer.scrollHeight;
  render();
});

toggleStreamBtn.addEventListener("click", () => {
  isPaused = !isPaused;
  toggleStreamBtn.textContent = isPaused ? "Resume Stream" : "Pause Stream";
});

document.querySelectorAll(".level-cb").forEach((cb) => {
  cb.addEventListener("change", rebuildFiltersAndMatches);
});
searchInput.addEventListener("input", rebuildFiltersAndMatches);
regexCheckbox.addEventListener("change", rebuildFiltersAndMatches);
prevMatchBtn.addEventListener("click", () => jumpToMatch(-1));
nextMatchBtn.addEventListener("click", () => jumpToMatch(1));
window.addEventListener("resize", render);

rebuildFiltersAndMatches();
programmaticScroll = true;
viewport.scrollTop = spacer.scrollHeight;
render();

const stopStream = startLogStream((batch) => {
  if (isPaused) return;
  pendingLogs.push(...batch);
  scheduleFlush();
}, 25);

const sparkTimer = setInterval(drawSparkline, 1000);
window.addEventListener("beforeunload", () => {
  stopStream();
  clearInterval(sparkTimer);
});
const streamBadge = document.getElementById("streamBadge");

toggleStreamBtn.addEventListener("click", () => {
  isPaused = !isPaused;
  toggleStreamBtn.textContent = isPaused ? "Resume Stream" : "Pause Stream";
  if (streamBadge) {
    streamBadge.textContent = isPaused ? "PAUSED" : "LIVE";
    streamBadge.classList.toggle("paused", isPaused);
  }
});

window.addEventListener("keydown", (e) => {
  if (e.key === "/" && document.activeElement !== searchInput) {
    e.preventDefault();
    searchInput.focus();
    searchInput.select();
  } else if (e.key === "Enter" && document.activeElement === searchInput) {
    e.preventDefault();
    jumpToMatch(e.shiftKey ? -1 : 1);
  }
});