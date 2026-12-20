const STORAGE_KEY = "cadencelock_lite_profile_v1";
const HISTORY_LIMIT = 5;

const state = {
  enrollSamples: [],
  enrollTimestamps: [],
  verifyTimestamps: [],
  history: [],
  profile: loadProfile(),
};

const els = {
  enrollForm: document.getElementById("enroll-form"),
  enrollInput: document.getElementById("enroll-phrase"),
  enrollStatus: document.getElementById("enroll-status"),
  resetBtn: document.getElementById("reset-profile"),
  verifyForm: document.getElementById("verify-form"),
  verifyInput: document.getElementById("verify-phrase"),
  verifyStatus: document.getElementById("verify-status"),
  slider: document.getElementById("tolerance-slider"),
  sliderValue: document.getElementById("tolerance-value"),
  bars: document.getElementById("cadence-bars"),
  historyList: document.getElementById("history-list"),
};

function getIntervals(timestamps) {
  const deltas = [];
  for (let i = 1; i < timestamps.length; i++) {
    deltas.push(timestamps[i] - timestamps[i - 1]);
  }
  return deltas;
}

function loadProfile() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || null;
  } catch {
    return null;
  }
}

function saveProfile(profile) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
}

function attachInputHygiene(input, getArray, setArray) {
  input.addEventListener("paste", (e) => {
    e.preventDefault();
  });

  input.addEventListener("keydown", (e) => {
    if (e.repeat) return;

    const arr = getArray();

    if (e.key === "Backspace") {
      if (input.value.length <= 1) {
        setArray([]);
      } else {
        arr.pop();
      }
      return;
    }

    if (e.key.length === 1) {
      arr.push(performance.now());
    }
  });
}

function scoreInterval(expectedMs, actualMs, toleranceRatio) {
  if (!expectedMs || expectedMs <= 0) return 100;
  const drift = Math.abs(actualMs - expectedMs);
  const allowedWindow = expectedMs * toleranceRatio;
  const rawScore = (1 - drift / allowedWindow) * 100;
  return Math.max(0, Math.min(100, rawScore));
}

function evaluateAttempt(actualIntervals, profile, toleranceRatio) {
  const expected = profile.intervals;
  const len = Math.min(expected.length, actualIntervals.length);
  if (len === 0 || actualIntervals.length !== expected.length) {
    return { score: 0, perGap: [] };
  }

  const perGap = [];
  let sum = 0;

  for (let i = 0; i < len; i++) {
    const exp = expected[i];
    const act = actualIntervals[i];
    const gapScore = scoreInterval(exp, act, toleranceRatio);
    const isMatch = Math.abs(act - exp) <= exp * toleranceRatio;
    perGap.push({ index: i + 1, expected: exp, actual: act, gapScore, isMatch });
    sum += gapScore;
  }

  return { score: sum / len, perGap };
}

function renderBars(perGap) {
  els.bars.innerHTML = "";
  perGap.forEach((item) => {
    const row = document.createElement("div");
    row.className = "bar-row";
    const ratio = Math.min(1, item.actual / Math.max(item.expected * 1.5, 1));

    row.innerHTML = `
      <span>Gap ${item.index}</span>
      <div class="bar-track">
        <div class="bar-fill ${item.isMatch ? "is-match" : ""}" style="--bar-ratio: ${ratio.toFixed(3)}"></div>
      </div>
      <span>${Math.round(item.actual)}/${Math.round(item.expected)}ms</span>
    `;
    els.bars.appendChild(row);
  });
}

function renderHistory() {
  els.historyList.innerHTML = state.history
    .map((entry) => `<li>${entry.granted ? "UNLOCKED" : "DENIED"} — ${entry.score.toFixed(1)}%</li>`)
    .join("");
}

attachInputHygiene(
  els.enrollInput,
  () => state.enrollTimestamps,
  (next) => { state.enrollTimestamps = next; }
);

attachInputHygiene(
  els.verifyInput,
  () => state.verifyTimestamps,
  (next) => { state.verifyTimestamps = next; }
);

els.slider.addEventListener("input", () => {
  els.sliderValue.textContent = `${els.slider.value}%`;
});

els.enrollForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const phrase = els.enrollInput.value;
  const intervals = getIntervals(state.enrollTimestamps);

  if (state.enrollSamples.length > 0 && phrase !== state.enrollSamples[0].phrase) {
    state.enrollSamples = [];
    state.enrollTimestamps = [];
    els.enrollInput.value = "";
    els.enrollStatus.textContent = "Passphrase mismatch. Restarted 0 / 3.";
    return;
  }

  state.enrollSamples.push({ phrase, intervals });
  state.enrollTimestamps = [];
  els.enrollInput.value = "";

  if (state.enrollSamples.length < 3) {
    els.enrollStatus.textContent = `Attempts recorded: ${state.enrollSamples.length} / 3`;
    return;
  }

  const count = state.enrollSamples.length;
  const gapCount = state.enrollSamples[0].intervals.length;
  const avgIntervals = Array.from({ length: gapCount }, (_, idx) => {
    const total = state.enrollSamples.reduce((acc, s) => acc + (s.intervals[idx] ?? 0), 0);
    return total / count;
  });

  state.profile = { phrase, intervals: avgIntervals };
  saveProfile(state.profile);
  state.enrollSamples = [];
  els.enrollStatus.textContent = `Profile saved for "${phrase}" (${gapCount} intervals).`;
});

els.verifyForm.addEventListener("submit", (e) => {
  e.preventDefault();
  if (!state.profile) {
    els.verifyStatus.textContent = "Enroll a passphrase first.";
    return;
  }

  const phrase = els.verifyInput.value;
  const actualIntervals = getIntervals(state.verifyTimestamps);
  const toleranceRatio = Number(els.slider.value) / 100;

  state.verifyTimestamps = [];
  els.verifyInput.value = "";

  if (phrase !== state.profile.phrase) {
    els.verifyStatus.textContent = "DENIED — Passphrase mismatch (0.0%).";
    return;
  }

  const result = evaluateAttempt(actualIntervals, state.profile, toleranceRatio);
  const granted = result.score >= 70;
  renderBars(result.perGap);

  state.history.unshift({ granted, score: result.score });
  state.history = state.history.slice(0, HISTORY_LIMIT);
  renderHistory();

  els.verifyStatus.textContent = `${granted ? "UNLOCKED" : "DENIED"} — Similarity: ${result.score.toFixed(1)}%`;
});

els.resetBtn.addEventListener("click", () => {
  localStorage.removeItem(STORAGE_KEY);
  state.profile = null;
  state.enrollSamples = [];
  state.enrollTimestamps = [];
  els.enrollStatus.textContent = "Profile cleared. Attempts recorded: 0 / 3";
});

if (state.profile) {
  els.enrollStatus.textContent = `Loaded profile for "${state.profile.phrase}".`;
}
