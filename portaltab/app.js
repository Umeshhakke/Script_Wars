const CHANNEL_NAME = "portaltab-sync";
const STORAGE_KEY = "portaltab-prefs-v1";
const HEARTBEAT_INTERVAL_MS = 350;
const PEER_TIMEOUT_MS = 1400; // Reverts to solid wall within 1-2s
const ADJACENCY_TOLERANCE_PX = 120;
const OVERLAP_MIN_PX = 60;
const HANDOFF_COOLDOWN_MS = 220;
const GRAVITY_PX_PER_SEC2 = 420;
const MAX_BALLS = 8;

const WINDOW_ID = crypto.randomUUID();
const channel = new BroadcastChannel(CHANNEL_NAME);

const canvas = document.getElementById("scene");
const ctx = canvas ? canvas.getContext("2d") : null;

const statusBadge = document.getElementById("status-badge");
const windowIdEl = document.getElementById("window-id");
const peerInfoEl = document.getElementById("peer-info");
const boundsInfoEl = document.getElementById("bounds-info");
const transferInfoEl = document.getElementById("transfer-info");

const portalEls = {
  left: document.getElementById("portal-left"),
  right: document.getElementById("portal-right"),
  top: document.getElementById("portal-top"),
  bottom: document.getElementById("portal-bottom"),
};

const spawnBtn = document.getElementById("spawn-btn");
const clearBtn = document.getElementById("clear-btn");
const trailBtn = document.getElementById("trail-btn");

const gravityBtn = document.createElement("button");
gravityBtn.type = "button";
gravityBtn.className = "secondary";
if (trailBtn && trailBtn.parentElement) {
  trailBtn.parentElement.appendChild(gravityBtn);
}

if (windowIdEl) {
  windowIdEl.textContent = WINDOW_ID.slice(0, 8);
}

const peers = new Map(); // peerId -> { bounds, lastSeen }
const seenTransfers = new Map(); // transferId -> timestamp

function loadPrefs() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { showTrails: true, gravityEnabled: false };
    const parsed = JSON.parse(raw);
    return {
      showTrails: parsed.showTrails !== false,
      gravityEnabled: Boolean(parsed.gravityEnabled),
    };
  } catch {
    return { showTrails: true, gravityEnabled: false };
  }
}

const prefs = loadPrefs();
let showTrails = prefs.showTrails;
let gravityEnabled = prefs.gravityEnabled;

function savePrefs() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ showTrails, gravityEnabled }));
  } catch {
    // Ignore storage quota/privacy errors
  }
}

function syncControlLabels() {
  if (trailBtn) trailBtn.textContent = `Trails: ${showTrails ? "ON" : "OFF"}`;
  gravityBtn.textContent = `Gravity: ${gravityEnabled ? "ON" : "OFF"}`;
}

let width = window.innerWidth;
let height = window.innerHeight;
let balls = [];
let dragState = null;
let handoffCount = 0;
let isClosed = false;
let lastFrameTime = performance.now();
let lastBoundsBroadcast = 0;
let rafId = null;

function getWindowBounds(id = WINDOW_ID) {
  const chromeOffsetY = Math.max(0, window.outerHeight - window.innerHeight);
  return {
    id,
    x: window.screenX,
    y: window.screenY + chromeOffsetY,
    width: window.innerWidth,
    height: window.innerHeight,
    chromeOffsetY,
    timestamp: Date.now(),
  };
}

function resizeCanvas() {
  width = window.innerWidth;
  height = window.innerHeight;
  if (!canvas || !ctx) {
    broadcastBounds();
    return;
  }
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  broadcastBounds();
}

function createBall(x, y, vx, vy, radius = 18, color = "#38bdf8") {
  return {
    x,
    y,
    vx,
    vy,
    radius,
    color,
    trail: [],
    handoffCooldownUntil: 0,
  };
}

function broadcastBounds() {
  if (isClosed) return;
  channel.postMessage({
    type: "bounds",
    bounds: getWindowBounds(),
  });
}

function pruneStalePeers() {
  const now = Date.now();
  for (const [peerId, peer] of peers.entries()) {
    if (now - peer.lastSeen > PEER_TIMEOUT_MS) {
      peers.delete(peerId);
    }
  }
}

function computePortalEdges() {
  pruneStalePeers();
  const selfBounds = getWindowBounds();
  const edges = { left: null, right: null, top: null, bottom: null };

  for (const [peerId, peer] of peers.entries()) {
    if (peerId === WINDOW_ID) continue;
    const b = peer.bounds;

    // Horizontal adjacency (left / right portals)
    const vOverlap =
      Math.min(selfBounds.y + selfBounds.height, b.y + b.height) -
      Math.max(selfBounds.y, b.y);
    if (vOverlap >= OVERLAP_MIN_PX) {
      const distRight = Math.abs(selfBounds.x + selfBounds.width - b.x);
      if (distRight <= ADJACENCY_TOLERANCE_PX && b.x >= selfBounds.x + selfBounds.width * 0.4) {
        if (!edges.right || distRight < edges.right.distance) {
          edges.right = { peerId, bounds: b, distance: distRight };
        }
      }

      const distLeft = Math.abs(selfBounds.x - (b.x + b.width));
      if (distLeft <= ADJACENCY_TOLERANCE_PX && b.x + b.width <= selfBounds.x + selfBounds.width * 0.6) {
        if (!edges.left || distLeft < edges.left.distance) {
          edges.left = { peerId, bounds: b, distance: distLeft };
        }
      }
    }

    // Vertical adjacency (top / bottom portals)
    const hOverlap =
      Math.min(selfBounds.x + selfBounds.width, b.x + b.width) -
      Math.max(selfBounds.x, b.x);
    if (hOverlap >= OVERLAP_MIN_PX) {
      const distBottom = Math.abs(selfBounds.y + selfBounds.height - b.y);
      if (distBottom <= ADJACENCY_TOLERANCE_PX && b.y >= selfBounds.y + selfBounds.height * 0.4) {
        if (!edges.bottom || distBottom < edges.bottom.distance) {
          edges.bottom = { peerId, bounds: b, distance: distBottom };
        }
      }

      const distTop = Math.abs(selfBounds.y - (b.y + b.height));
      if (distTop <= ADJACENCY_TOLERANCE_PX && b.y + b.height <= selfBounds.y + selfBounds.height * 0.6) {
        if (!edges.top || distTop < edges.top.distance) {
          edges.top = { peerId, bounds: b, distance: distTop };
        }
      }
    }
  }

  return { edges, selfBounds };
}

function updateHud(edges, selfBounds) {
  const activeSides = Object.entries(edges)
    .filter(([, peer]) => Boolean(peer))
    .map(([side, peer]) => `${side[0].toUpperCase()}:${peer.peerId.slice(0, 5)}`);

  const connected = activeSides.length > 0;
  if (statusBadge) {
    statusBadge.textContent = connected
      ? "PORTAL LINKED"
      : peers.size > 0
        ? "PEER FOUND"
        : "STANDALONE";
    statusBadge.classList.toggle("connected", connected);
  }

  if (peerInfoEl) {
    peerInfoEl.textContent = activeSides.length
      ? `Linked: ${activeSides.join(" ")}`
      : `Peers: ${peers.size}`;
  }

  if (boundsInfoEl) {
    boundsInfoEl.textContent = `(${selfBounds.x},${selfBounds.y}) ${selfBounds.width}x${selfBounds.height}`;
  }
  if (transferInfoEl) {
    transferInfoEl.textContent = `Handoffs: ${handoffCount}`;
  }

  for (const side of Object.keys(portalEls)) {
    if (portalEls[side]) {
      portalEls[side].classList.toggle("active", Boolean(edges[side]));
    }
  }
}

function cleanupSeenTransfers() {
  const now = Date.now();
  for (const [id, ts] of seenTransfers.entries()) {
    if (now - ts > 6000) seenTransfers.delete(id);
  }
}

function sendHandoff(targetPeer, direction, ballIndex, selfBounds) {
  const currentBall = balls[ballIndex];
  if (!currentBall) return;

  const transferId = crypto.randomUUID();
  const ballScreenX = selfBounds.x + currentBall.x;
  const ballScreenY = selfBounds.y + currentBall.y;

  const targetX = Math.max(
    currentBall.radius,
    Math.min(targetPeer.bounds.width - currentBall.radius, ballScreenX - targetPeer.bounds.x)
  );
  const targetY = Math.max(
    currentBall.radius,
    Math.min(targetPeer.bounds.height - currentBall.radius, ballScreenY - targetPeer.bounds.y)
  );

  const payload = {
    type: "handoff",
    transferId,
    fromId: WINDOW_ID,
    toId: targetPeer.peerId,
    direction, // "to-right" | "to-left" | "to-bottom" | "to-top"
    ball: {
      x: targetX,
      y: targetY,
      vx: currentBall.vx,
      vy: currentBall.vy,
      radius: currentBall.radius,
      color: currentBall.color,
    },
    timestamp: Date.now(),
  };

  // Remove sender ball before broadcasting to prevent duplicate spawns
  balls.splice(ballIndex, 1);
  handoffCount += 1;
  channel.postMessage(payload);
}

channel.addEventListener("message", (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== "object") return;

  if (msg.type === "bounds" && msg.bounds && msg.bounds.id !== WINDOW_ID) {
    peers.set(msg.bounds.id, {
      bounds: msg.bounds,
      lastSeen: Date.now(),
    });
    return;
  }

  if (msg.type === "goodbye" && msg.id) {
    peers.delete(msg.id);
    return;
  }

  if (msg.type === "handoff" && msg.toId === WINDOW_ID) {
    cleanupSeenTransfers();
    if (seenTransfers.has(msg.transferId)) return;
    seenTransfers.set(msg.transferId, Date.now());

    const incoming = msg.ball;
    let entryX = Math.max(incoming.radius, Math.min(width - incoming.radius, incoming.x));
    let entryY = Math.max(incoming.radius, Math.min(height - incoming.radius, incoming.y));

    if (msg.direction === "to-right") entryX = incoming.radius + 1;
    if (msg.direction === "to-left") entryX = width - incoming.radius - 1;
    if (msg.direction === "to-bottom") entryY = incoming.radius + 1;
    if (msg.direction === "to-top") entryY = height - incoming.radius - 1;

    if (balls.length >= MAX_BALLS) balls.shift();

    const arrived = createBall(
      entryX,
      entryY,
      incoming.vx,
      incoming.vy,
      incoming.radius,
      incoming.color || "#38bdf8"
    );
    arrived.handoffCooldownUntil = performance.now() + HANDOFF_COOLDOWN_MS;
    balls.push(arrived);
    handoffCount += 1;
  }
});

// Click-and-flick launch
if (canvas) {
  canvas.addEventListener("pointerdown", (e) => {
    const rect = canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;

    dragState = {
      startX: px,
      startY: py,
      currentX: px,
      currentY: py,
      startTime: performance.now(),
    };
  });
}

window.addEventListener("pointermove", (e) => {
  if (!dragState || !canvas) return;
  const rect = canvas.getBoundingClientRect();
  dragState.currentX = e.clientX - rect.left;
  dragState.currentY = e.clientY - rect.top;
});

window.addEventListener("pointerup", () => {
  if (!dragState) return;
  const dx = dragState.startX - dragState.currentX;
  const dy = dragState.startY - dragState.currentY;
  const dtSec = Math.max(0.04, (performance.now() - dragState.startTime) / 1000);
  const speedScale = 3.2;

  const vx = Math.max(-1400, Math.min(1400, (dx / dtSec) * 0.25 * speedScale));
  const vy = Math.max(-1400, Math.min(1400, (dy / dtSec) * 0.25 * speedScale));

  const launchX = Math.max(24, Math.min(width - 24, dragState.startX));
  const launchY = Math.max(24, Math.min(height - 24, dragState.startY));
  const palette = ["#38bdf8", "#34d399", "#f59e0b", "#c084fc"];
  const color = palette[balls.length % palette.length];

  if (balls.length >= MAX_BALLS) balls.shift();
  balls.push(
    createBall(
      launchX,
      launchY,
      Math.abs(vx) < 50 ? 280 : vx,
      Math.abs(vy) < 50 ? -160 : vy,
      18,
      color
    )
  );
  dragState = null;
});

if (spawnBtn) {
  spawnBtn.addEventListener("click", () => {
    const angle = Math.random() * Math.PI * 2;
    const speed = 340;
    balls = [
      createBall(
        width * 0.5,
        height * 0.5,
        Math.cos(angle) * speed,
        Math.sin(angle) * speed
      ),
    ];
  });
}

if (clearBtn) {
  clearBtn.addEventListener("click", () => {
    balls = [];
  });
}

if (trailBtn) {
  trailBtn.addEventListener("click", () => {
    showTrails = !showTrails;
    if (!showTrails) balls.forEach((b) => (b.trail = []));
    savePrefs();
    syncControlLabels();
  });
}

gravityBtn.addEventListener("click", () => {
  gravityEnabled = !gravityEnabled;
  savePrefs();
  syncControlLabels();
});

window.addEventListener("keydown", (e) => {
  if (e.code === "Space") {
    e.preventDefault();
    spawnBtn?.click();
  } else if (e.key === "c" || e.key === "C") {
    clearBtn?.click();
  } else if (e.key === "g" || e.key === "G") {
    gravityBtn.click();
  }
});

function stepPhysics(dt, edges, selfBounds) {
  const now = performance.now();

  for (let i = balls.length - 1; i >= 0; i -= 1) {
    const b = balls[i];
    b.x += b.vx * dt;
    b.y += b.vy * dt;

    if (gravityEnabled) {
      b.vy += GRAVITY_PX_PER_SEC2 * dt;
    }

    if (showTrails) {
      b.trail.push({ x: b.x, y: b.y });
      if (b.trail.length > 14) b.trail.shift();
    }

    const canHandoff = now >= b.handoffCooldownUntil;

    // Right edge
    if (b.x + b.radius >= width) {
      if (edges.right && canHandoff && b.vx > 0) {
        sendHandoff(edges.right, "to-right", i, selfBounds);
        continue;
      }
      b.x = width - b.radius;
      b.vx = -Math.abs(b.vx);
    }

    // Left edge
    if (b.x - b.radius <= 0) {
      if (edges.left && canHandoff && b.vx < 0) {
        sendHandoff(edges.left, "to-left", i, selfBounds);
        continue;
      }
      b.x = b.radius;
      b.vx = Math.abs(b.vx);
    }

    // Bottom edge
    if (b.y + b.radius >= height) {
      if (edges.bottom && canHandoff && b.vy > 0) {
        sendHandoff(edges.bottom, "to-bottom", i, selfBounds);
        continue;
      }
      b.y = height - b.radius;
      b.vy = -Math.abs(b.vy);
    }

    // Top edge
    if (b.y - b.radius <= 0) {
      if (edges.top && canHandoff && b.vy < 0) {
        sendHandoff(edges.top, "to-top", i, selfBounds);
        continue;
      }
      b.y = b.radius;
      b.vy = Math.abs(b.vy);
    }
  }
}

function render() {
  if (!ctx) return;
  ctx.clearRect(0, 0, width, height);

  if (dragState) {
    ctx.save();
    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(dragState.startX, dragState.startY);
    ctx.lineTo(dragState.currentX, dragState.currentY);
    ctx.stroke();
    ctx.restore();
  }

  for (const b of balls) {
    if (showTrails && b.trail.length > 1) {
      ctx.save();
      for (let i = 0; i < b.trail.length; i += 1) {
        const pt = b.trail[i];
        const alpha = ((i + 1) / b.trail.length) * 0.25;
        ctx.fillStyle = `rgba(56, 189, 248, ${alpha})`;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, b.radius * 0.65, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    ctx.save();
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2);
    ctx.fillStyle = b.color;
    ctx.shadowColor = b.color;
    ctx.shadowBlur = 16;
    ctx.fill();
    ctx.restore();
  }
}

function loop(now) {
  const dt = Math.min(0.05, (now - lastFrameTime) / 1000);
  lastFrameTime = now;

  if (now - lastBoundsBroadcast >= HEARTBEAT_INTERVAL_MS) {
    broadcastBounds();
    lastBoundsBroadcast = now;
  }

  const { edges, selfBounds } = computePortalEdges();
  updateHud(edges, selfBounds);
  stepPhysics(dt, edges, selfBounds);
  render();

  rafId = requestAnimationFrame(loop);
}

window.addEventListener("resize", resizeCanvas);
window.addEventListener("beforeunload", () => {
  isClosed = true;
  channel.postMessage({ type: "goodbye", id: WINDOW_ID });
  if (rafId) cancelAnimationFrame(rafId);
  channel.close();
});

syncControlLabels();
resizeCanvas();
balls.push(createBall(width * 0.5, height * 0.5, 310, -160));
broadcastBounds();
rafId = requestAnimationFrame(loop);