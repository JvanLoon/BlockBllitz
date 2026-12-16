# Plan — Positional (3D) Audio

Make sound tell you where things are: enemy gunshots, footsteps, reloads and pickups heard
from their direction and distance, so audio becomes real gameplay information.

---

## Where things stand today
- `client/audio.js` synthesises every sound procedurally (Web Audio, no files): `shoot(kind)`,
  `footstep`, `reloadStart/End`, `pickup`, `hitmarker`, `damage`, `death`, `switchWeapon`,
  `swing`, `dryFire`. Every sound goes straight to one `master` gain, so it's **flat stereo,
  full volume**.
- **Only your own actions make sound.** `applyServerShots` skips shots from others
  (`if (s.shooterId === myId) continue;` handles the tracer, but no SFX is played for remote
  shots), and other players' footsteps aren't played at all. So today you can't hear enemies.
- `todo.md` lists this as open.

---

## Phase 1 — Spatial routing in `audio.js`
1. Add an optional `pos` (`{x, y, z}`) to every sound function. When given, route the sound
   through a new **`PannerNode`** (`panningModel: "HRTF"`, `distanceModel: "inverse"`,
   `refDistance ~3`, `rolloffFactor ~1.2`, `maxDistance ~120`) instead of straight to
   `master`. Without `pos` it stays 2D (own sounds, UI sounds).
2. Update the **listener** every frame from the camera: `ctx.listener.positionX/Y/Z` and the
   forward/up vectors from the camera's yaw/pitch. Fall back to `setPosition`/`setOrientation`
   for older browsers.
3. Pool panners (e.g. 24) to avoid creating nodes per shot during full-auto fire.
4. We stay on raw Web Audio rather than Babylon's audio engine: all sounds are synthesized,
   and Babylon's `Sound` wants buffers/files.

## Phase 2 — Hear other players
1. **Remote gunshots:** in `applyServerShots`, play `SFX.shoot(kind, {pos: shooterPos})` for
   other players' shots. Shotgun pellets arrive as several shot events per trigger pull, so
   de-duplicate by shooter+tick, one sound per pull.
2. **Distance character:** far shots are quieter **and** duller. Add a lowpass filter whose
   cutoff drops with distance (e.g. 12 kHz at 5u → 1.5 kHz at 80u). Cheap and very effective.
3. **Remote footsteps:** derive from interpolated movement. If a remote player is grounded and
   moving faster than ~1 u/s, play `footstep` at their position on a cadence based on speed
   (sprinting = faster steps). Crouch/walk-quiet is a later design choice.
4. **Jump/land thump** at the player's position when their Y leaves/returns to the ground.
5. **Remote reload** (`reloading` flag edge in the state record) and **pickup grabbed**
   (pickup bitmask goes 1→0) at their positions.

## Phase 3 — Occlusion (optional, cheap version)
- Reuse `lineOfSightBlocked` (already used for name tags) between listener and source: if
  blocked, apply extra lowpass + −6 dB. No geometry acoustics; this alone sells "behind a wall".

## Phase 4 — Mix polish
- Ducking: briefly lower everything else while your own gun fires so remote cues stay clear.
- Per-category volume (master / effects / footsteps), wired to the Settings menu plan.
- Cap simultaneous voices (~32) and drop the quietest/farthest when exceeded.

## Verification
- Two tabs: tab A stands still, tab B circles and fires. Confirm the sound pans left/right and
  fades with distance; behind a wall it's muffled.
- Performance: a 16-bot lobby with everyone firing full-auto. No audio crackle, frame time
  unchanged (watch the voice cap).

## Order of work
| Step | Deliverable |
|---|---|
| 1 | Panner routing + listener update + pooling |
| 2 | Remote gunshots with distance lowpass |
| 3 | Remote footsteps, jump/land, reload, pickup |
| 4 | Occlusion via line-of-sight |
| 5 | Ducking, voice cap, per-category volume |
