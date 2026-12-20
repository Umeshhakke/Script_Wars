# GateCraft Pro (Lite) — Digital Logic Simulator

An interactive, fixed-grid digital logic simulator built in **pure Vanilla HTML, CSS, and JavaScript** (zero external libraries or frameworks) for **Script Wars 2026 — Task 05**.

## Preview

![GateCraft Pro Screenshot](./assets/image.png)



## Features

- **Fixed-Grid Workspace & Wiring:** Place, drag, snap-to-grid, rename (double-click), and delete `INPUT`, `CLOCK`, `LED`, `AND`, `OR`, `NOT`, `NAND`, `NOR`, `XOR`, and `XNOR` components. Connect any output pin to an input pin with live SVG Bézier wires.
- **Feedback-Safe Tick Engine:** Double-buffered discrete tick simulation (`Play`, `Pause`, `Step`, adjustable `1–20 Hz` speed) that safely runs cross-coupled feedback circuits like an SR-Latch without stack overflows.
- **Live Square-Wave Timing Diagram:** Real-time `<canvas>` waveform plotter tracking the last 32 ticks for every `CLOCK`, `INPUT`, and `LED`.
- **Auto Truth-Table Generator:** Evaluates all `2^n` input combinations (up to 6 inputs) in a cloned sandbox without disturbing the live workspace.
- **Undo / Redo:** Full history stack (`Ctrl+Z` / `Ctrl+Y`) for placements, wiring, toggles, moves, and deletions.
- **Persistence & Presets:** Export/Import circuits as JSON, auto-save to `localStorage`, and 4 built-in presets (**SR-Latch**, **Half Adder**, **Full Adder**, **Clocked Oscillator**).

## How to Run

1. Keep `index.html`, `style.css`, and `script.js` in the same folder.
2. Open `index.html` in any modern browser (or deploy directly to GitHub Pages / Vercel).

## JSON Circuit Schema

```json
{
  "version": 2,
  "tick": 0,
  "gates": [
    {
      "id": "g1",
      "type": "INPUT",
      "label": "S",
      "x": 60,
      "y": 100,
      "inputPinIds": [],
      "outputPinIds": ["g1_out_0"],
      "value": 0
    }
  ],
  "wires": [
    {
      "id": "w1",
      "fromGateId": "g1",
      "fromPinId": "g1_out_0",
      "toGateId": "g3",
      "toPinId": "g3_in_0",
      "value": 0
    }
  ]
}
```

---

## README Questions

### Question 01 — SR-Latch Two-Tick Trace & Double-Buffer Failure

> Open your `stepSimulation` function and walk through two ticks of an SR-Latch using your actual variables. What would break in your code if you updated the wire values directly instead of using a second buffer?

In `script.js`, the simulation runs in two separate phases inside `stepSimulation(gateList = gates, wireMap = wires, updateUI = true)`:

1. **Evaluation Phase (read-only from previous tick):** Reads `wireMap.get(pinId)?.value ?? 0` and stores every gate's upcoming output in a separate `nextStates = new Map()`.
2. **Commit Phase (write to wires):** Calls `propagateFromGate(gateId, outputVal, gateList, wireMap)` to update `gate.value` and every outgoing `wire.value`.

**Two-Tick Trace (SR-Latch Preset: `g1 = S`, `g2 = R`, `g3 = NOR1 (Q)`, `g4 = NOR2 (Q')`):**

- **Initial state (before Tick 1):** User toggles `S` (`g1.value = 1`), `R` (`g2.value = 0`). Wires currently hold `w1 (S→NOR1) = 1`, `w2 (NOR2→NOR1) = 1`, `w3 (R→NOR2) = 0`, `w4 (NOR1→NOR2) = 0`.
- **Tick 1:**
  - Loop 1 reads from `wireMap`:
    - `g3` (`NOR1`) reads `[w1=1, w2=1]` → `evaluateGate("NOR", [1, 1])` = `0` → `nextStates.set("g3", 0)`.
    - `g4` (`NOR2`) reads `[w4=0, w3=0]` → `evaluateGate("NOR", [0, 0])` = `1` → `nextStates.set("g4", 1)`.
  - Loop 2 commits `nextStates`: `w4` becomes `0`, `w2` becomes `1`, `Q = 0`, `Q' = 1`.
- **Tick 2 (after `S` goes back to `0` → `w1 = 0`, `w3 = 0`):**
  - Loop 1 reads the previous tick's settled wires:
    - `g3` (`NOR1`) reads `[w1=0, w2=1]` → `nextStates.set("g3", 0)`.
    - `g4` (`NOR2`) reads `[w4=0, w3=0]` → `nextStates.set("g4", 1)`.
  - Loop 2 commits `nextStates`: the latch stably holds `Q = 0`, `Q' = 1` without infinite recursion.

**What breaks if we mutated `wireMap` directly instead of using `nextStates`:**
If `propagateFromGate` were called inside the first `for (const gate of gateList)` loop, `g4` (`NOR2`) would read `g3`'s *brand-new* output for the current tick while `g3` read `g4`'s *previous* tick's output. This introduces evaluation-order bias (race conditions) where the circuit's behavior depends on the arbitrary order of gates inside the `gates` array instead of advancing synchronously on discrete clock ticks.

---

### Question 02 — Gate Deletion Cleanup & ID Collision Prevention

> When I delete a gate that has 3 wires attached, show me everything you clean up in your state and on the screen. Also, after I import a saved JSON file and place a new gate, how do you stop its ID from clashing with the imported ones?

**State and DOM cleanup in `deleteGate(gateId)` (with 3 attached wires):**

1. **History snapshot:** Calls `pushUndo()` so the user can restore the gate and all 3 wires with `Ctrl+Z`.
2. **Gate removal:** Filters the target gate out of the `gates` array:
   ```js
   gates = gates.filter((g) => g.id !== gateId);
   ```
3. **Wire removal (all 3 attached wires):** Iterates over `Array.from(wires.entries())` and deletes every wire where the deleted gate is either the source (`fromGateId`) or destination (`toGateId`), leaving zero dangling references:
   ```js
   for (const [toPinId, w] of Array.from(wires.entries())) {
     if (w.fromGateId === gateId || w.toGateId === gateId) {
       wires.delete(toPinId);
       removedWires++;
     }
   }
   ```
4. **Auxiliary state cleanup:** Removes the gate's waveform trace via `scopeHistory.delete(gateId)` and clears `pendingFrom = null` if the user was mid-wire from that gate.
5. **Persistence & Screen re-render:** Calls `saveToLocalStorage()`, `render()` (which rebuilds both `#gate-layer` and the `<svg id="wire-layer">`, removing the gate DOM node and all 3 SVG `<path>` elements), and `renderScope()` (updating the timing diagram).

**Preventing ID clashes after JSON import:**
Inside `loadCircuitObject(data)`, after populating `gates` and `wires` from the imported JSON, it calls `syncIdCounters()`:

```js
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
```

By scanning all imported gate and wire IDs for the highest numeric suffix and setting `nextGateNum = maxG + 1` and `nextWireNum = maxW + 1`, any newly placed gate or wire is guaranteed to receive a unique ID that never collides with the imported circuit.