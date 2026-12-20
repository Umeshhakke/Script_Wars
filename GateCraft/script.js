(() => {
  const GRID = 20;
  const STORAGE_KEY = "gatecraft_pro_state_v1";
  const MAX_SCOPE_TICKS = 32;
  const MAX_HISTORY = 40;

  const gateLayer = document.getElementById("gate-layer");
  const wireLayer = document.getElementById("wire-layer");
  const scopeCanvas = document.getElementById("scope-canvas");
  const scopeCtx = scopeCanvas.getContext("2d");
  const statusBar = document.getElementById("status-bar");
  const tickCountEl = document.getElementById("tick-count");
  const btnPlay = document.getElementById("btn-play");
  const btnPause = document.getElementById("btn-pause");
  const btnStep = document.getElementById("btn-step");
  const btnUndo = document.getElementById("btn-undo");
  const btnRedo = document.getElementById("btn-redo");
  const speedInput = document.getElementById("tick-speed");
  const speedVal = document.getElementById("speed-val");
  const truthModal = document.getElementById("truth-modal");
  const truthContent = document.getElementById("truth-content");

  // --- Core Graph State ---
  let gates = [];
  let wires = new Map(); // toPinId -> { id, fromGateId, fromPinId, toGateId, toPinId, value }
  let nextGateNum = 1;
  let nextWireNum = 1;
  let tick = 0;
  let timer = null;
  let pendingFrom = null;

  // --- Undo / Redo Stacks ---
  let undoStack = [];
  let redoStack = [];

  // --- Scope Waveform History ---
  // Map: gateId -> Array<0|1>
  let scopeHistory = new Map();

  const GATE_CONFIG = {
    INPUT: { inputs: 0, outputs: 1, label: "INPUT" },
    CLOCK: { inputs: 0, outputs: 1, label: "CLK" },
    LED:   { inputs: 1, outputs: 0, label: "LED" },
    AND:   { inputs: 2, outputs: 1, label: "AND" },
    OR:    { inputs: 2, outputs: 1, label: "OR" },
    NOT:   { inputs: 1, outputs: 1, label: "NOT" },
    NAND:  { inputs: 2, outputs: 1, label: "NAND" },
    NOR:   { inputs: 2, outputs: 1, label: "NOR" },
    XOR:   { inputs: 2, outputs: 1, label: "XOR" },
    XNOR:  { inputs: 2, outputs: 1, label: "XNOR" }
  };

  function setStatus(msg) {
    statusBar.textContent = msg;
  }

  function snap(v) {
    return Math.round(v / GRID) * GRID;
  }

  function cloneStateSnapshot() {
    return JSON.stringify(serializeCircuit());
  }

  function pushUndo() {
    undoStack.push(cloneStateSnapshot());
    if (undoStack.length > MAX_HISTORY) undoStack.shift();
    redoStack = [];
    updateHistoryButtons();
  }

  function updateHistoryButtons() {
    btnUndo.disabled = undoStack.length === 0;
    btnRedo.disabled = redoStack.length === 0;
  }

  function syncIdCounters() {
    let maxG = 0, maxW = 0;
    for (const g of gates) {
      const m = /^g(\d+)$/.exec(g.id);
      if (m) maxG = Math.max(maxG, Number(m[1]));
    }
    for (const w of wires.values()) {
      const m = /^w(\d+)$/.exec(w.id);
      if (m) maxW = Math.max(maxW, Number(m[1]));
    }
    nextGateNum = maxG + 1;
    nextWireNum = maxW + 1;
  }

  function createGate(type, x, y, forcedId = null, forcedValue = 0, forcedLabel = "") {
    const cfg = GATE_CONFIG[type];
    const id = forcedId ?? `g${nextGateNum++}`;
    const gate = {
      id,
      type,
      label: forcedLabel || cfg.label,
      x: snap(x),
      y: snap(y),
      inputPinIds: Array.from({ length: cfg.inputs }, (_, i) => `${id}_in_${i}`),
      outputPinIds: Array.from({ length: cfg.outputs }, (_, i) => `${id}_out_${i}`),
      value: forcedValue ? 1 : 0
    };
    gates.push(gate);
    return gate;
  }

  function addWire(fromGateId, fromPinId, toGateId, toPinId) {
    if (fromGateId === toGateId) {
      setStatus("Direct self-pin wiring blocked (use a gate loop for feedback).");
      return;
    }
    pushUndo();
    const id = `w${nextWireNum++}`;
    wires.set(toPinId, { id, fromGateId, fromPinId, toGateId, toPinId, value: 0 });
    saveToLocalStorage();
    render();
    setStatus(`Connected ${fromPinId} → ${toPinId}.`);
  }

  function deleteWireByInputPin(toPinId) {
    if (!wires.has(toPinId)) return;
    pushUndo();
    wires.delete(toPinId);
    saveToLocalStorage();
    render();
    setStatus(`Deleted wire at ${toPinId}.`);
  }

  function deleteGate(gateId) {
    const gate = gates.find((g) => g.id === gateId);
    if (!gate) return;
    pushUndo();

    gates = gates.filter((g) => g.id !== gateId);
    let removedWires = 0;
    for (const [toPinId, w] of Array.from(wires.entries())) {
      if (w.fromGateId === gateId || w.toGateId === gateId) {
        wires.delete(toPinId);
        removedWires++;
      }
    }
    scopeHistory.delete(gateId);
    if (pendingFrom && pendingFrom.gateId === gateId) pendingFrom = null;

    saveToLocalStorage();
    render();
    renderScope();
    setStatus(`Deleted ${gate.label} (${gateId}) and ${removedWires} connected wire(s).`);
  }

  // --- Double-Buffered Simulation Engine ---
  function evaluateGate(type, inputs, currentVal) {
    switch (type) {
      case "INPUT": return currentVal ? 1 : 0;
      case "CLOCK": return currentVal ? 0 : 1; // toggles every tick
      case "LED":   return inputs[0] ? 1 : 0;
      case "AND":   return inputs.every((v) => v === 1) ? 1 : 0;
      case "OR":    return inputs.some((v) => v === 1) ? 1 : 0;
      case "NOT":   return inputs[0] ? 0 : 1;
      case "NAND":  return inputs.every((v) => v === 1) ? 0 : 1;
      case "NOR":   return inputs.some((v) => v === 1) ? 0 : 1;
      case "XOR":   return inputs.reduce((a, b) => a ^ b, 0);
      case "XNOR":  return inputs.reduce((a, b) => a ^ b, 0) ? 0 : 1;
      default:      return 0;
    }
  }

  function propagateFromGate(gateId, outputVal, gateList, wireMap) {
    const gate = gateList.find((g) => g.id === gateId);
    if (gate) gate.value = outputVal;
    for (const wire of wireMap.values()) {
      if (wire.fromGateId === gateId) {
        wire.value = outputVal;
      }
    }
  }

  function stepSimulation(gateList = gates, wireMap = wires, updateUI = true) {
    // Buffer 1 -> Buffer 2
    const nextStates = new Map();
    for (const gate of gateList) {
      const inputs = gate.inputPinIds.map((pinId) => wireMap.get(pinId)?.value ?? 0);
      nextStates.set(gate.id, evaluateGate(gate.type, inputs, gate.value));
    }

    // Commit phase
    for (const [gateId, outputVal] of nextStates) {
      propagateFromGate(gateId, outputVal, gateList, wireMap);
    }

    if (updateUI) {
      tick++;
      tickCountEl.textContent = String(tick);
      recordScopeSample();
      renderSignals();
      renderScope();
    }
  }

  // --- Timing Diagram (Oscilloscope) ---
  function recordScopeSample() {
    const tracked = gates.filter((g) => g.type === "CLOCK" || g.type === "INPUT" || g.type === "LED");
    const activeIds = new Set(tracked.map((g) => g.id));
    for (const id of Array.from(scopeHistory.keys())) {
      if (!activeIds.has(id)) scopeHistory.delete(id);
    }
    for (const g of tracked) {
      if (!scopeHistory.has(g.id)) scopeHistory.set(g.id, []);
      const arr = scopeHistory.get(g.id);
      arr.push(g.value ? 1 : 0);
      if (arr.length > MAX_SCOPE_TICKS) arr.shift();
    }
  }

  function renderScope() {
    const w = scopeCanvas.width;
    const h = scopeCanvas.height;
    scopeCtx.clearRect(0, 0, w, h);

    const tracked = gates.filter((g) => g.type === "CLOCK" || g.type === "INPUT" || g.type === "LED");
    if (tracked.length === 0) {
      scopeCtx.fillStyle = "#6b7280";
      scopeCtx.font = "12px monospace";
      scopeCtx.fillText("Place CLOCK, INPUT, or LED components to view live waveforms.", 14, h / 2);
      return;
    }

    const rowH = Math.min(34, h / tracked.length);
    const labelW = 90;
    const stepX = (w - labelW - 16) / (MAX_SCOPE_TICKS - 1);

    tracked.forEach((g, idx) => {
      const yBase = idx * rowH + rowH - 8;
      const yHigh = yBase - (rowH - 14);
      const samples = scopeHistory.get(g.id) || [];

      scopeCtx.fillStyle = g.type === "CLOCK" ? "#38bdf8" : g.type === "LED" ? "#39ff88" : "#facc15";
      scopeCtx.font = "11px monospace";
      scopeCtx.fillText(`${g.label}`, 8, yBase - 4);

      scopeCtx.strokeStyle = "rgba(255,255,255,0.06)";
      scopeCtx.beginPath();
      scopeCtx.moveTo(labelW, yBase + 2);
      scopeCtx.lineTo(w - 10, yBase + 2);
      scopeCtx.stroke();

      if (samples.length < 2) return;
      scopeCtx.strokeStyle = g.type === "CLOCK" ? "#38bdf8" : g.type === "LED" ? "#39ff88" : "#facc15";
      scopeCtx.lineWidth = 2;
      scopeCtx.beginPath();
      samples.forEach((val, i) => {
        const x = labelW + i * stepX;
        const y = val ? yHigh : yBase;
        if (i === 0) {
          scopeCtx.moveTo(x, y);
        } else {
          const prevY = samples[i - 1] ? yHigh : yBase;
          if (prevY !== y) scopeCtx.lineTo(x, prevY);
          scopeCtx.lineTo(x, y);
        }
      });
      scopeCtx.stroke();
    });
  }

  document.getElementById("btn-clear-scope").addEventListener("click", () => {
    scopeHistory.clear();
    renderScope();
  });

  // --- Truth Table Generator (Non-destructive sandbox) ---
  function generateTruthTable() {
    const inputs = gates.filter((g) => g.type === "INPUT");
    const outputs = gates.filter((g) => g.type === "LED");

    if (inputs.length === 0 || outputs.length === 0) {
      truthContent.innerHTML = `<p>Add at least one <strong>INPUT</strong> and one <strong>LED</strong> output.</p>`;
      truthModal.classList.remove("hidden");
      return;
    }
    if (inputs.length > 6) {
      truthContent.innerHTML = `<p>Too many inputs (${inputs.length}). Limit is 6 inputs (64 rows).</p>`;
      truthModal.classList.remove("hidden");
      return;
    }

    const rows = 1 << inputs.length;
    let html = `<table class="truth-table"><thead><tr>`;
    for (const inp of inputs) html += `<th>${inp.label}</th>`;
    for (const out of outputs) html += `<th>${out.label}</th>`;
    html += `</tr></thead><tbody>`;

    for (let mask = 0; mask < rows; mask++) {
      // Clone graph so live workspace is never disturbed
      const simGates = gates.map((g) => ({ ...g }));
      const simWires = new Map();
      for (const [k, v] of wires.entries()) simWires.set(k, { ...v, value: 0 });

      // Set input bits
      inputs.forEach((inp, idx) => {
        const bit = (mask >> (inputs.length - 1 - idx)) & 1;
        const sg = simGates.find((g) => g.id === inp.id);
        if (sg) sg.value = bit;
        propagateFromGate(inp.id, bit, simGates, simWires);
      });

      // Settle through combinational layers
      const settleTicks = Math.max(2, simGates.length);
      for (let t = 0; t < settleTicks; t++) {
        stepSimulation(simGates, simWires, false);
      }

      html += `<tr>`;
      inputs.forEach((_, idx) => {
        const bit = (mask >> (inputs.length - 1 - idx)) & 1;
        html += `<td class="val-${bit}">${bit}</td>`;
      });
      outputs.forEach((out) => {
        const sg = simGates.find((g) => g.id === out.id);
        const bit = sg ? sg.value : 0;
        html += `<td class="val-${bit}">${bit}</td>`;
      });
      html += `</tr>`;
    }

    html += `</tbody></table>`;
    truthContent.innerHTML = html;
    truthModal.classList.remove("hidden");
  }

  document.getElementById("btn-truth").addEventListener("click", generateTruthTable);
  document.getElementById("btn-close-modal").addEventListener("click", () => {
    truthModal.classList.add("hidden");
  });

  // --- Playback Controls ---
  function startLoop() {
    if (timer) return;
    const hz = Number(speedInput.value);
    timer = setInterval(() => stepSimulation(gates, wires, true), Math.round(1000 / hz));
    btnPlay.disabled = true;
    btnPause.disabled = false;
    setStatus(`Simulation running at ${hz} Hz.`);
  }

  function pauseLoop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    btnPlay.disabled = false;
    btnPause.disabled = true;
  }

  speedInput.addEventListener("input", () => {
    const hz = Number(speedInput.value);
    speedVal.textContent = `${hz} Hz`;
    if (timer) { pauseLoop(); startLoop(); }
  });

  btnPlay.addEventListener("click", startLoop);
  btnPause.addEventListener("click", () => { pauseLoop(); setStatus("Simulation paused."); });
  btnStep.addEventListener("click", () => {
    pauseLoop();
    stepSimulation(gates, wires, true);
    setStatus(`Stepped to tick ${tick}.`);
  });

  // --- Undo / Redo ---
  btnUndo.addEventListener("click", () => {
    if (!undoStack.length) return;
    redoStack.push(cloneStateSnapshot());
    loadCircuitObject(JSON.parse(undoStack.pop()), false);
    updateHistoryButtons();
    setStatus("Undid last action.");
  });

  btnRedo.addEventListener("click", () => {
    if (!redoStack.length) return;
    undoStack.push(cloneStateSnapshot());
    loadCircuitObject(JSON.parse(redoStack.pop()), false);
    updateHistoryButtons();
    setStatus("Redid action.");
  });

  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      btnUndo.click();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
      e.preventDefault();
      btnRedo.click();
    }
  });

  // --- Persistence ---
  function serializeCircuit() {
    return {
      version: 2,
      tick,
      gates: gates.map((g) => ({ ...g })),
      wires: Array.from(wires.values()).map((w) => ({ ...w }))
    };
  }

  function saveToLocalStorage() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(serializeCircuit())); } catch {}
  }

  function loadCircuitObject(data, clearHistory = true) {
    if (!data || !Array.isArray(data.gates) || !Array.isArray(data.wires)) {
      throw new Error("Invalid circuit JSON format.");
    }
    pauseLoop();
    pendingFrom = null;
    gates = data.gates.map((g) => ({
      id: g.id,
      type: g.type,
      label: g.label || GATE_CONFIG[g.type]?.label || g.type,
      x: snap(Number(g.x) || 40),
      y: snap(Number(g.y) || 40),
      inputPinIds: Array.isArray(g.inputPinIds) ? g.inputPinIds : [],
      outputPinIds: Array.isArray(g.outputPinIds) ? g.outputPinIds : [],
      value: g.value ? 1 : 0
    }));
    wires = new Map();
    for (const w of data.wires) {
      if (w.toPinId && w.fromGateId && w.toGateId) {
        wires.set(w.toPinId, {
          id: w.id || `w${nextWireNum++}`,
          fromGateId: w.fromGateId,
          fromPinId: w.fromPinId,
          toGateId: w.toGateId,
          toPinId: w.toPinId,
          value: w.value ? 1 : 0
        });
      }
    }
    tick = Number(data.tick) || 0;
    tickCountEl.textContent = String(tick);
    syncIdCounters();
    if (clearHistory) scopeHistory.clear();
    saveToLocalStorage();
    render();
    renderScope();
  }

  document.getElementById("btn-export").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(serializeCircuit(), null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "gatecraft-pro-circuit.json";
    a.click();
    URL.revokeObjectURL(url);
    setStatus("Exported gatecraft-pro-circuit.json.");
  });

  document.getElementById("file-import").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      pushUndo();
      loadCircuitObject(JSON.parse(await file.text()));
      setStatus(`Imported ${file.name}. Next new gate ID: g${nextGateNum}.`);
    } catch (err) {
      setStatus(`Import failed: ${err.message}`);
    } finally {
      e.target.value = "";
    }
  });

  document.getElementById("btn-clear").addEventListener("click", () => {
    pushUndo();
    pauseLoop();
    gates = [];
    wires.clear();
    scopeHistory.clear();
    tick = 0;
    nextGateNum = 1;
    nextWireNum = 1;
    tickCountEl.textContent = "0";
    saveToLocalStorage();
    render();
    renderScope();
    setStatus("Workspace cleared.");
  });

  // --- Presets ---
  const PRESETS = {
    sr: {
      name: "SR-Latch (NOR Feedback)",
      data: {
        version: 2, tick: 0,
        gates: [
          { id: "g1", type: "INPUT", label: "S",  x: 60,  y: 100, inputPinIds: [], outputPinIds: ["g1_out_0"], value: 0 },
          { id: "g2", type: "INPUT", label: "R",  x: 60,  y: 260, inputPinIds: [], outputPinIds: ["g2_out_0"], value: 0 },
          { id: "g3", type: "NOR",   label: "NOR1", x: 260, y: 100, inputPinIds: ["g3_in_0","g3_in_1"], outputPinIds: ["g3_out_0"], value: 0 },
          { id: "g4", type: "NOR",   label: "NOR2", x: 260, y: 260, inputPinIds: ["g4_in_0","g4_in_1"], outputPinIds: ["g4_out_0"], value: 1 },
          { id: "g5", type: "LED",   label: "Q",  x: 480, y: 100, inputPinIds: ["g5_in_0"], outputPinIds: [], value: 0 },
          { id: "g6", type: "LED",   label: "Q'", x: 480, y: 260, inputPinIds: ["g6_in_0"], outputPinIds: [], value: 1 }
        ],
        wires: [
          { id: "w1", fromGateId: "g1", fromPinId: "g1_out_0", toGateId: "g3", toPinId: "g3_in_0", value: 0 },
          { id: "w2", fromGateId: "g4", fromPinId: "g4_out_0", toGateId: "g3", toPinId: "g3_in_1", value: 1 },
          { id: "w3", fromGateId: "g2", fromPinId: "g2_out_0", toGateId: "g4", toPinId: "g4_in_1", value: 0 },
          { id: "w4", fromGateId: "g3", fromPinId: "g3_out_0", toGateId: "g4", toPinId: "g4_in_0", value: 0 },
          { id: "w5", fromGateId: "g3", fromPinId: "g3_out_0", toGateId: "g5", toPinId: "g5_in_0", value: 0 },
          { id: "w6", fromGateId: "g4", fromPinId: "g4_out_0", toGateId: "g6", toPinId: "g6_in_0", value: 1 }
        ]
      }
    },
    ha: {
      name: "Half Adder",
      data: {
        version: 2, tick: 0,
        gates: [
          { id: "g1", type: "INPUT", label: "A", x: 80, y: 100, inputPinIds: [], outputPinIds: ["g1_out_0"], value: 1 },
          { id: "g2", type: "INPUT", label: "B", x: 80, y: 240, inputPinIds: [], outputPinIds: ["g2_out_0"], value: 1 },
          { id: "g3", type: "XOR", label: "XOR", x: 280, y: 100, inputPinIds: ["g3_in_0","g3_in_1"], outputPinIds: ["g3_out_0"], value: 0 },
          { id: "g4", type: "AND", label: "AND", x: 280, y: 240, inputPinIds: ["g4_in_0","g4_in_1"], outputPinIds: ["g4_out_0"], value: 0 },
          { id: "g5", type: "LED", label: "SUM", x: 500, y: 100, inputPinIds: ["g5_in_0"], outputPinIds: [], value: 0 },
          { id: "g6", type: "LED", label: "CARRY", x: 500, y: 240, inputPinIds: ["g6_in_0"], outputPinIds: [], value: 0 }
        ],
        wires: [
          { id: "w1", fromGateId: "g1", fromPinId: "g1_out_0", toGateId: "g3", toPinId: "g3_in_0", value: 1 },
          { id: "w2", fromGateId: "g2", fromPinId: "g2_out_0", toGateId: "g3", toPinId: "g3_in_1", value: 1 },
          { id: "w3", fromGateId: "g1", fromPinId: "g1_out_0", toGateId: "g4", toPinId: "g4_in_0", value: 1 },
          { id: "w4", fromGateId: "g2", fromPinId: "g2_out_0", toGateId: "g4", toPinId: "g4_in_1", value: 1 },
          { id: "w5", fromGateId: "g3", fromPinId: "g3_out_0", toGateId: "g5", toPinId: "g5_in_0", value: 0 },
          { id: "w6", fromGateId: "g4", fromPinId: "g4_out_0", toGateId: "g6", toPinId: "g6_in_0", value: 0 }
        ]
      }
    },
    fa: {
      name: "Full Adder",
      data: {
        version: 2, tick: 0,
        gates: [
          { id: "g1", type: "INPUT", label: "A", x: 60, y: 60, inputPinIds: [], outputPinIds: ["g1_out_0"], value: 1 },
          { id: "g2", type: "INPUT", label: "B", x: 60, y: 180, inputPinIds: [], outputPinIds: ["g2_out_0"], value: 1 },
          { id: "g3", type: "INPUT", label: "Cin", x: 60, y: 300, inputPinIds: [], outputPinIds: ["g3_out_0"], value: 1 },
          { id: "g4", type: "XOR", label: "XOR1", x: 240, y: 100, inputPinIds: ["g4_in_0","g4_in_1"], outputPinIds: ["g4_out_0"], value: 0 },
          { id: "g5", type: "XOR", label: "XOR2", x: 420, y: 120, inputPinIds: ["g5_in_0","g5_in_1"], outputPinIds: ["g5_out_0"], value: 0 },
          { id: "g6", type: "AND", label: "AND1", x: 240, y: 240, inputPinIds: ["g6_in_0","g6_in_1"], outputPinIds: ["g6_out_0"], value: 0 },
          { id: "g7", type: "AND", label: "AND2", x: 420, y: 260, inputPinIds: ["g7_in_0","g7_in_1"], outputPinIds: ["g7_out_0"], value: 0 },
          { id: "g8", type: "OR",  label: "OR1",  x: 600, y: 250, inputPinIds: ["g8_in_0","g8_in_1"], outputPinIds: ["g8_out_0"], value: 0 },
          { id: "g9", type: "LED", label: "SUM",  x: 780, y: 120, inputPinIds: ["g9_in_0"], outputPinIds: [], value: 0 },
          { id: "g10", type: "LED", label: "Cout", x: 780, y: 250, inputPinIds: ["g10_in_0"], outputPinIds: [], value: 0 }
        ],
        wires: [
          { id: "w1", fromGateId: "g1", fromPinId: "g1_out_0", toGateId: "g4", toPinId: "g4_in_0", value: 1 },
          { id: "w2", fromGateId: "g2", fromPinId: "g2_out_0", toGateId: "g4", toPinId: "g4_in_1", value: 1 },
          { id: "w3", fromGateId: "g4", fromPinId: "g4_out_0", toGateId: "g5", toPinId: "g5_in_0", value: 0 },
          { id: "w4", fromGateId: "g3", fromPinId: "g3_out_0", toGateId: "g5", toPinId: "g5_in_1", value: 1 },
          { id: "w5", fromGateId: "g1", fromPinId: "g1_out_0", toGateId: "g6", toPinId: "g6_in_0", value: 1 },
          { id: "w6", fromGateId: "g2", fromPinId: "g2_out_0", toGateId: "g6", toPinId: "g6_in_1", value: 1 },
          { id: "w7", fromGateId: "g4", fromPinId: "g4_out_0", toGateId: "g7", toPinId: "g7_in_0", value: 0 },
          { id: "w8", fromGateId: "g3", fromPinId: "g3_out_0", toGateId: "g7", toPinId: "g7_in_1", value: 1 },
          { id: "w9", fromGateId: "g6", fromPinId: "g6_out_0", toGateId: "g8", toPinId: "g8_in_0", value: 0 },
          { id: "w10", fromGateId: "g7", fromPinId: "g7_out_0", toGateId: "g8", toPinId: "g8_in_1", value: 0 },
          { id: "w11", fromGateId: "g5", fromPinId: "g5_out_0", toGateId: "g9", toPinId: "g9_in_0", value: 0 },
          { id: "w12", fromGateId: "g8", fromPinId: "g8_out_0", toGateId: "g10", toPinId: "g10_in_0", value: 0 }
        ]
      }
    },
    osc: {
      name: "Clocked Oscillator",
      data: {
        version: 2, tick: 0,
        gates: [
          { id: "g1", type: "CLOCK", label: "CLK", x: 80, y: 120, inputPinIds: [], outputPinIds: ["g1_out_0"], value: 0 },
          { id: "g2", type: "NOT", label: "INV", x: 280, y: 120, inputPinIds: ["g2_in_0"], outputPinIds: ["g2_out_0"], value: 1 },
          { id: "g3", type: "LED", label: "OUT", x: 480, y: 120, inputPinIds: ["g3_in_0"], outputPinIds: [], value: 1 }
        ],
        wires: [
          { id: "w1", fromGateId: "g1", fromPinId: "g1_out_0", toGateId: "g2", toPinId: "g2_in_0", value: 0 },
          { id: "w2", fromGateId: "g2", fromPinId: "g2_out_0", toGateId: "g3", toPinId: "g3_in_0", value: 1 }
        ]
      }
    }
  };

  document.getElementById("preset-select").addEventListener("change", (e) => {
    const key = e.target.value;
    if (!key || !PRESETS[key]) return;
    pushUndo();
    loadCircuitObject(PRESETS[key].data);
    setStatus(`Loaded preset: ${PRESETS[key].name}. Press Play or Step!`);
    e.target.value = "";
  });

  // --- Palette ---
  document.querySelectorAll(".palette-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      pushUndo();
      const type = btn.dataset.type;
      const offset = (gates.length % 10) * 20;
      const g = createGate(type, 100 + offset, 100 + offset);
      saveToLocalStorage();
      render();
      renderScope();
      setStatus(`Placed ${g.label} (${g.id}).`);
    });
  });

  // --- Rendering ---
  function getPinCenter(pinId) {
    const el = document.querySelector(`[data-pin-id="${pinId}"]`);
    if (!el) return null;
    const gateEl = el.parentElement;
    return {
      x: parseFloat(gateEl.style.left) + el.offsetLeft + el.offsetWidth / 2,
      y: parseFloat(gateEl.style.top) + el.offsetTop + el.offsetHeight / 2
    };
  }

  function renderWires() {
    wireLayer.innerHTML = "";
    const ns = "http://www.w3.org/2000/svg";
    for (const [toPinId, w] of wires.entries()) {
      const p1 = getPinCenter(w.fromPinId);
      const p2 = getPinCenter(toPinId);
      if (!p1 || !p2) continue;
      const dx = Math.max(40, Math.abs(p2.x - p1.x) * 0.5);
      const path = document.createElementNS(ns, "path");
      path.setAttribute("d", `M ${p1.x} ${p1.y} C ${p1.x + dx} ${p1.y}, ${p2.x - dx} ${p2.y}, ${p2.x} ${p2.y}`);
      path.setAttribute("class", `wire ${w.value ? "high" : ""}`);
      path.dataset.toPinId = toPinId;
      path.addEventListener("click", (e) => {
        e.stopPropagation();
        deleteWireByInputPin(toPinId);
      });
      wireLayer.appendChild(path);
    }
  }

  function renderSignals() {
    for (const g of gates) {
      const el = document.querySelector(`[data-gate-id="${g.id}"]`);
      if (!el) continue;
      el.classList.toggle("high", g.value === 1);
      const sub = el.querySelector(".gate-sub");
      if (sub && g.type !== "LED") sub.textContent = `${g.id} · ${g.value}`;
      const bulb = el.querySelector(".led-bulb");
      if (bulb) bulb.classList.toggle("high", g.value === 1);

      g.outputPinIds.forEach((pinId) => {
        const pinEl = el.querySelector(`[data-pin-id="${pinId}"]`);
        if (pinEl) pinEl.classList.toggle("high", g.value === 1);
      });
      g.inputPinIds.forEach((pinId) => {
        const pinEl = el.querySelector(`[data-pin-id="${pinId}"]`);
        if (pinEl) pinEl.classList.toggle("high", (wires.get(pinId)?.value ?? 0) === 1);
      });
    }
    wireLayer.querySelectorAll("path.wire").forEach((path) => {
      const w = wires.get(path.dataset.toPinId);
      path.classList.toggle("high", Boolean(w && w.value === 1));
    });
  }

  function render() {
    gateLayer.innerHTML = "";
    for (const g of gates) {
      const el = document.createElement("div");
      el.className = `gate type-${g.type} ${g.value ? "high" : ""}`;
      el.style.left = `${g.x}px`;
      el.style.top = `${g.y}px`;
      el.dataset.gateId = g.id;

      const title = document.createElement("div");
      title.className = "gate-title";
      title.textContent = g.label;
      el.appendChild(title);

      if (g.type === "LED") {
        const bulb = document.createElement("div");
        bulb.className = `led-bulb ${g.value ? "high" : ""}`;
        el.appendChild(bulb);
      } else {
        const sub = document.createElement("div");
        sub.className = "gate-sub";
        sub.textContent = `${g.id} · ${g.value}`;
        el.appendChild(sub);
      }

      const del = document.createElement("button");
      del.className = "gate-del";
      del.textContent = "×";
      del.addEventListener("pointerdown", (e) => e.stopPropagation());
      del.addEventListener("click", (e) => { e.stopPropagation(); deleteGate(g.id); });
      el.appendChild(del);

      // Rename label on double-click
      el.addEventListener("dblclick", (e) => {
        e.stopPropagation();
        const next = prompt(`Rename label for ${g.id}:`, g.label);
        if (next && next.trim()) {
          pushUndo();
          g.label = next.trim().slice(0, 10);
          saveToLocalStorage();
          render();
          renderScope();
        }
      });

      g.inputPinIds.forEach((pinId, i) => {
        const pin = document.createElement("div");
        pin.className = `pin input ${(wires.get(pinId)?.value ?? 0) ? "high" : ""}`;
        pin.style.top = `${((i + 1) / (g.inputPinIds.length + 1)) * 100}%`;
        pin.dataset.pinId = pinId;
        pin.addEventListener("pointerdown", (e) => e.stopPropagation());
        pin.addEventListener("click", (e) => {
          e.stopPropagation();
          if (pendingFrom) {
            addWire(pendingFrom.gateId, pendingFrom.pinId, g.id, pinId);
            pendingFrom = null;
          }
        });
        el.appendChild(pin);
      });

      g.outputPinIds.forEach((pinId, i) => {
        const pin = document.createElement("div");
        const isSel = pendingFrom && pendingFrom.pinId === pinId;
        pin.className = `pin output ${g.value ? "high" : ""} ${isSel ? "selected" : ""}`;
        pin.style.top = `${((i + 1) / (g.outputPinIds.length + 1)) * 100}%`;
        pin.dataset.pinId = pinId;
        pin.addEventListener("pointerdown", (e) => e.stopPropagation());
        pin.addEventListener("click", (e) => {
          e.stopPropagation();
          pendingFrom = { gateId: g.id, pinId };
          setStatus(`Wiring from ${pinId} → click an input pin.`);
          render();
        });
        el.appendChild(pin);
      });

      let dragging = false, moved = false, startX = 0, startY = 0, origX = 0, origY = 0;
      el.addEventListener("pointerdown", (e) => {
        dragging = true; moved = false;
        startX = e.clientX; startY = e.clientY;
        origX = g.x; origY = g.y;
        el.setPointerCapture(e.pointerId);
      });
      el.addEventListener("pointermove", (e) => {
        if (!dragging) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true;
        g.x = Math.max(0, snap(origX + dx));
        g.y = Math.max(0, snap(origY + dy));
        el.style.left = `${g.x}px`;
        el.style.top = `${g.y}px`;
        renderWires();
      });
      el.addEventListener("pointerup", () => {
        if (!dragging) return;
        dragging = false;
        if (!moved && g.type === "INPUT") {
          pushUndo();
          g.value = g.value ? 0 : 1;
          saveToLocalStorage();
          renderSignals();
          renderScope();
          setStatus(`Toggled ${g.label} (${g.id}) to ${g.value}.`);
        } else if (moved) {
          saveToLocalStorage();
        }
      });

      gateLayer.appendChild(el);
    }
    renderWires();
  }

  // --- Boot ---
  updateHistoryButtons();
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      loadCircuitObject(JSON.parse(saved));
      setStatus("Restored circuit from localStorage.");
    } else {
      loadCircuitObject(PRESETS.sr.data);
      setStatus("Loaded SR-Latch preset. Try Truth Table on Half/Full Adder!");
    }
  } catch {
    loadCircuitObject(PRESETS.sr.data);
  }
})();