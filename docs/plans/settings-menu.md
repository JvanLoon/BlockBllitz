# Plan — Settings Menu

A settings panel, reachable from the lobby browser and in-game (Esc), for **mouse
sensitivity, field of view, key bindings, audio volume** and a few display options. Saved per
browser in `localStorage`. Client-only: the server never sees settings.

---

## Where things stand today
- Sensitivity is a constant: `LOOK_SENS = 0.0022` (`client/game.js`), applied to
  `movementX/Y`. No invert-Y.
- FOV is a constant: `camera.fov = 1.15` (radians, ~66° vertical).
- Keys are hard-coded `KeyboardEvent.code` checks: `keys["KeyW"]`, `KeyA/S/D`, `KeyR`,
  `ShiftLeft/Right`, `Space`, digits for weapons, Tab scoreboard. `code` is
  layout-independent (physical position), which is good for AZERTY/QWERTZ users, but they
  still may want to rebind.
- Audio has one `master` gain in `client/audio.js`, with no user control.
- The player name is already persisted in `localStorage` (`NAME_KEY` in `client/lobby.js`), so
  the same pattern can store settings.
- Leaving pointer lock (Esc) shows the "click to play" overlay. That's where an in-game
  settings button belongs.

---

## Phase 1 — Settings store
1. New `client/settings.js`, loaded before `game.js` and `lobby.js`:
   ```js
   const DEFAULTS = {
     version: 1,
     sensitivity: 1.0,      // multiplier on the base 0.0022
     invertY: false,
     fovDeg: 90,            // horizontal FOV, converted to Babylon's vertical fov
     volume: { master: 0.8, effects: 1.0, footsteps: 1.0, ui: 0.8 },
     keys: { fwd: "KeyW", back: "KeyS", left: "KeyA", right: "KeyD",
             jump: "Space", sprint: "ShiftLeft", reload: "KeyR",
             scoreboard: "Tab", weapon1: "Digit1", /* ... */ weapon5: "Digit5" },
     showFps: false, crosshair: { color: "#ffffff", size: 1.0 },
   };
   ```
2. `Settings.get()`, `Settings.set(path, value)`, `Settings.onChange(fn)`. Persist as JSON under
   `blockblitz-settings`; merge stored values over defaults (so new settings added later get
   defaults); reset button.
3. Validate on load (clamp ranges, unknown key codes fall back to defaults) so a corrupted
   entry can't break the game.

## Phase 2 — Wire settings into the game
- **Sensitivity / invert:** `yaw += e.movementX * BASE * s.sensitivity`,
  `pitch += e.movementY * BASE * s.sensitivity * (invertY ? -1 : 1)`. Live update.
- **FOV:** store horizontal degrees (what players expect), convert to Babylon's vertical fov
  using the aspect ratio, and recompute on resize. Range 70–110. The viewmodel renders in
  rendering group 1 but shares the camera, so check the guns don't look stretched at 110;
  if so, scale `WEAPON_VIEW_BASE` slightly with FOV.
- **Keys:** replace literal codes with an action lookup: `isDown("fwd")` →
  `keys[settings.keys.fwd]`. Same for weapon digits and Tab.
- **Volume:** `audio.js` gets category gains (`effects`, `footsteps`, `ui`) under `master`;
  every sound function routes to its category (this lines up with the positional audio plan).
- **FPS counter / crosshair:** small HUD tweaks driven by settings.

## Phase 3 — UI
1. **Panel** (HTML overlay, same style as the lobby screens) with tabs: **Controls**,
   **Video**, **Audio**, **Keys**.
   - Sliders with live numeric value: sensitivity (0.1–5.0, step 0.05), FOV (70–110), volumes
     (0–100%).
   - Toggles: invert Y, show FPS.
   - Crosshair colour picker + size, with a live preview.
2. **Key binding UI:** list of actions; click a binding → "Press a key…" → captures
   the next `keydown` `code` (Esc cancels). Conflict detection: if the key is already used,
   swap the two bindings and highlight that. "Reset keys" button.
3. **Access points:**
   - Lobby browser: gear button next to "Change name".
   - In game: on the Esc / "click to play" overlay, a **Settings** button. While the panel is
     open, the game keeps running and inputs are not sent (the existing `active` flag
     already gates input on pointer lock).
4. Mouse sensitivity **test area**: a small box in the panel where you can feel the speed by
   dragging. Optional.

## Edge cases
- Rebinding `Escape` is not allowed (browsers reserve it for leaving pointer lock).
- Browser shortcuts (`Ctrl+W`, `F5`) can't be captured. Block binding them, with a hint.
- Settings change while a key is held: clear the held-key state to avoid stuck movement.

## Verification
- Change sensitivity, reload page → value persisted and applied.
- Rebind jump to `KeyF`, confirm Space no longer jumps and F does (drive via
  `javascript_tool` dispatching key events, since pointer lock is blocked in the preview pane).
- Corrupt the stored JSON by hand → game loads with defaults, no errors.

## Order of work
| Step | Deliverable |
|---|---|
| 1 | `settings.js` store + defaults + validation |
| 2 | Sensitivity, invert, FOV, volume wired in |
| 3 | Panel UI (sliders/toggles) from lobby + in-game |
| 4 | Key rebinding with conflict handling |
| 5 | Crosshair + FPS counter |
