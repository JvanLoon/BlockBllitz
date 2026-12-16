# Plan — BlockBlitz Map Editor (standalone, in-browser)

A simple in-browser tool for building BlockBlitz maps visually: place **blocks**, **stairs**
and **weapon spawns** (plus player spawn points), move them around, and export a map file the
game server can load. It is a **separate tool**: it is not served by the game server, not
linked from the lobby, and not included in the Docker image.

---

## Where things stand today

- Maps are hardcoded C# in `server/Maps.cs` (`MapDef`: `ArenaHalf`, `Obstacles`,
  `SpawnPoints`, `WeaponPickups`). Adding a map means editing code and rebuilding.
- **Object types that exist now:**
  - **Block**: `Obstacle(X, Z, HalfX, HalfZ, Height, Climbable)`, an axis-aligned box from the
    ground to `Height`. `Climbable: true` lets you jump onto it and walk on top (e.g. the house
    on Towers & House).
  - **Weapon spawn**: `WeaponPickup(X, Z, Weapon)`, where `Weapon` is 1–4
    (Pistol/SMG/Rifle/Shotgun; the knife is always owned).
  - **Player spawn point**: `(X, Z)`.
- **Stairs do not exist yet.** There is no stair/ramp obstacle and no step-up logic; the only
  way onto something is a jump (max ~2.08u). The editor plan therefore includes adding stairs
  to the game itself (Phase 2 below). Without that, placed stairs would export to nothing.
- The client builds the map visuals from the server's `welcome` message
  (`buildObstacles` / `buildPickups` in `client/game.js`), so the editor can reuse that look.
- `todo.md` already has a "Map creator" entry; this plan replaces it once accepted.

---

## Goals / non-goals

**Goals**
- Place, select, move, resize and delete: blocks, stairs, weapon spawns, player spawns.
- See the map in 3D the way it looks in game (same colours, same pickup pads).
- Save/load a **JSON map file** that the server loads without a code change or rebuild.
- No build step: plain HTML + JS, Babylon.js from the CDN, same as the client.

**Non-goals (v1)**
- No multi-user editing, no server upload from the browser, no undo history beyond simple
  undo/redo, no rotation other than 90° steps, no textures/assets.

---

## Phase 1 — Map file format + server loading (do this first)

The editor is useless until the server can read its output.

1. **Define `maps/*.json`**, mirroring `MapDef` but using full sizes (easier to edit by hand
   than half-extents):
   ```json
   {
     "id": "my-map",
     "name": "My Map",
     "version": 1,
     "arenaHalf": 30,
     "blocks":   [ { "x": 0, "z": 0, "w": 8, "d": 1.2, "h": 3, "climbable": false } ],
     "stairs":   [ { "x": 5, "z": 5, "w": 2, "length": 4, "h": 1.8, "steps": 6, "dir": "N" } ],
     "weapons":  [ { "x": -6, "z": 0, "weapon": "pistol" } ],
     "spawns":   [ { "x": -15, "z": -15 } ]
   }
   ```
   Weapons are named (`"pistol"`, `"smg"`, `"rifle"`, `"shotgun"`) rather than indexed, so
   the file survives weapon reordering.
2. **Server: `MapLoader`** reads every `maps/*.json` at startup, validates it, converts it to a
   `MapDef`, and appends it to `Maps.All`. The built-in Classic and Towers stay in C#. Bad
   files are logged and skipped, never fatal.
   - Validation: unique `id`, `arenaHalf` in range (e.g. 10–150), at least 2 spawns, every
     object inside the arena, positive sizes, known weapon names, max object counts (e.g. 500
     blocks, 16 weapon spawns, since the pickup bitmask in the state record is one byte: **8
     pickups max** today, so either cap at 8 or widen that field).
3. **Config:** `MAPS_PATH` env var (default `../maps` locally, `/app/maps` in Docker).
   Docker: bake `maps/` into the image, plus an optional volume mount for live additions.
4. `GET /api/maps` already lists `Maps.All`, so new maps show up in the create-lobby dropdown
   automatically.
5. **Verify:** drop a hand-written JSON into `maps/`, restart, create a lobby on it, walk into
   a block (collision), pick up a gun, die and respawn at a listed spawn.

## Phase 2 — Stairs as a real game object

Needed before the editor's stair tool means anything.

1. **Data:** `Stair(X, Z, Width, Length, Height, Steps, Dir)`, with `Dir` one of N/E/S/W (the
   direction you walk to go up).
2. **Simplest correct implementation:** at map load the server **expands each stair into
   `Steps` climbable boxes** of rising height (step *i* is `Height * (i+1)/Steps` tall and
   covers the slice of the footprint from step *i* to the top). Collision, hitscan blocking
   and `SurfaceHeightAt` then work unchanged, because they already handle climbable boxes.
3. **Add step-up:** today a climbable box only lets you up by jumping. Add a `StepHeight`
   constant (~0.4u): when horizontal movement is blocked by a climbable box whose roof is
   within `StepHeight` of the player's feet, snap the player up onto it instead of blocking.
   Mirror it **exactly** in the client's `simulateMovement`, or prediction will rubber-band on
   stairs.
4. Validation: `Height / Steps <= StepHeight`, otherwise the stair is unwalkable (the editor
   should warn about this too).
5. The welcome message sends the expanded boxes, so the client renders stairs with the existing
   `buildObstacles`. A later polish step can send stairs separately so they render with a
   distinct material.
6. **Verify:** walk up and down without jumping on both server and client (no reconciliation
   snaps), shoot over the top step, stand on top and get hit (lag-comp uses Y correctly).

## Phase 3 — The editor tool (v1)

**Location:** `editor/` at the repo root (`editor/index.html`, `editor/editor.js`,
`editor/editor.css`). Not under `client/`, so the game server never serves it. Add `editor/`
to `.dockerignore`. Run it with a tiny static server via its own launch config (e.g.
`blockblitz-editor` → `npx http-server editor -p 8090`) or open the HTML file directly.

**Layout**
- Left toolbar: **Select/Move**, **Block**, **Stairs**, **Weapon spawn**, **Player spawn**,
  **Delete**.
- Center: Babylon 3D viewport over a grid floor sized to `arenaHalf`, with arena walls shown.
- Right panel: properties of the selected object (number inputs), plus map settings (id,
  name, arena size).
- Top bar: New, Open (file picker for `.json`), Save (downloads `.json`), Validate, Undo/Redo.

**Camera**
- Orbit camera (ArcRotate): right-drag to rotate, wheel to zoom, middle-drag to pan.
- Hotkey `T` toggles a top-down orthographic view, the easiest way to lay out a map.

**Placing**
- With a placement tool active, a translucent "ghost" follows the cursor on the ground
  (ray-pick against the floor plane); click to place.
- **Grid snap** on by default (0.5u; toggle with `G`, step size selectable: 0.25/0.5/1).
- Defaults: block 2×2×2.5; stairs 2 wide × 4 long × 1.8 high, 6 steps, facing N; weapon spawn
  Pistol; player spawn.

**Moving / editing**
- Select by clicking; selected object gets an outline/highlight.
- Drag a selected object to move it on the ground plane (Babylon `PointerDragBehavior` with
  a plane-normal of Y, snapped to the grid). Arrow keys nudge by one grid step.
- Resize through the properties panel (w/d/h, steps). Optionally, gizmo handles later.
- `R` rotates stairs (and blocks, by swapping w/d) in 90° steps.
- `Ctrl+D` duplicates, `Delete` removes, `Ctrl+Z` / `Ctrl+Y` undo/redo (snapshot stack of
  the map JSON, which is simple and robust at this scale).

**Visuals (match the game)**
- Copy the colours/materials from `client/game.js`: cover grey, climbable warm brown, pickup
  pad disc + floating weapon icon, team-neutral spawn marker (a small arrow/capsule).
- To avoid two copies drifting apart, factor the shared bits (materials, `buildWeaponMesh`,
  obstacle builder, stair expansion) into `client/shared/mapRender.js` and load it from both.
  Since the editor isn't served by the game server, it loads the shared file via a relative
  path (`../client/shared/mapRender.js`) when run from the repo.

**Validation in the editor** (same rules as the server's `MapLoader`)
- Objects overlapping each other or the arena edge, weapon spawn or player spawn inside a
  block, stairs too steep, too few spawns, too many weapon spawns. Show warnings in a list;
  click one to select the offending object. Saving still works, but shows a warning.

**Save/Load**
- Save downloads `<id>.json` in the Phase 1 format (stable key order, 2-space indent, so git
  diffs stay readable). The user drops it into `maps/`.
- Open loads any map JSON. An "Import built-in" option with Classic and Towers pre-exported as
  JSON gives you a starting point.

## Phase 4 — Nice-to-haves (later)
- **Playtest button:** POST the map to a dev-only server endpoint (guarded by an env flag,
  off in Docker) that hot-registers it and opens a lobby on it.
- Multi-select (box select) and group move.
- Gizmo handles for resizing in 3D.
- First-person walk mode inside the editor to check sightlines and jump heights.
- Mirror/symmetry tool (mirror selection across X/Z), handy for fair competitive maps.
- Team spawns for TDM (spawn `team: 0|1|any`).

---

## Order of work and checkpoints

| Step | Deliverable | Done when |
|---|---|---|
| 1 | JSON format + `MapLoader` + `MAPS_PATH` | hand-written map is playable in a lobby |
| 2 | Stairs (expand to steps + step-up, mirrored client/server) | walk up stairs with no rubber-banding |
| 3 | Editor shell: viewport, grid, camera, toolbar | opens standalone, shows an empty arena |
| 4 | Place + select + drag + delete for all four types | can rebuild Classic by hand |
| 5 | Properties panel, snap, rotate, duplicate, undo | editing is comfortable |
| 6 | Save/Open JSON + validation | round-trip: save → load → identical |
| 7 | End-to-end | editor-made map with stairs is playable in a lobby |

## Risks / gotchas
- **Prediction parity:** any movement change (step-up) must be identical in
  `server/Lobby.cs` and `client/game.js` `simulateMovement`, or players rubber-band.
- **Pickup limit:** the state record carries pickup availability in one byte (8 pads).
  Enforce the cap or widen the field before allowing more.
- **Collision cost:** stairs multiply box count; `BlockedAt` / hitscan loop over all
  obstacles. Fine for hundreds; add a simple spatial grid if maps get big.
- **Keep it asset-free:** maps stay small hand-editable JSON in git, with no binary pipeline.
