# CadenceLock (Lite)

Pure Vanilla HTML, CSS, and JavaScript keystroke-rhythm authenticator using `performance.now()` and `localStorage`.

## Screenshots / Screen Recording
- Add your live deployment URL and embed screenshots or a short screen recording here before submitting.

## Question 01
In `app.js`, `attachInputHygiene()` listens to `keydown` and `paste`:
- `if (e.repeat) return;` ignores held-key auto-repeats.
- `if (e.key === "Backspace")` checks `input.value.length <= 1` to clear the array (`setArray([])`) or calls `arr.pop()` to remove the most recent timestamp.
- Holding `Shift` does not match `e.key.length === 1`, so no timestamp is pushed for `Shift` itself; when the capital letter keydown fires, one `performance.now()` entry is appended.

## Question 02
In `app.js`, `scoreInterval(expectedMs, actualMs, toleranceRatio)` computes:
- `drift = Math.abs(actualMs - expectedMs)` -> `|300 - 200| = 100ms`
- `allowedWindow = expectedMs * toleranceRatio`
- `score = clamp((1 - drift / allowedWindow) * 100, 0, 100)`

For `expectedMs = 200ms` and `actualMs = 300ms`:
- At `35%` tolerance (`allowedWindow = 70ms`): `score = 0%` (since `drift >= allowedWindow`).
- At `50%` tolerance (`allowedWindow = 100ms`): `score = 0%`.
- At `100%` tolerance (`allowedWindow = 200ms`): `score = 50%`.

Dragging the tolerance slider scales `allowedWindow` up or down, widening or tightening both the per-gap match threshold and the overall similarity score.