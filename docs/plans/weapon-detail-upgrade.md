# Plan — Weapon Model Detail Upgrade

The five weapons (Knife, Pistol, SMG, Rifle, Shotgun) are built from **3–4 primitives each**
in `buildWeaponMesh` (`client/game.js`). They read as "a box with a stick on it". This plan
gives each weapon real silhouette and detail while keeping the project's rules: **no asset
files, no build step, everything procedural from Babylon primitives.**

---

## Where things stand today

- `buildWeaponMesh(root, kind, weaponIdx)` uses two helpers: `wbox` (box) and `wcyl`
  (cylinder along Z).
- Materials: `gunMat` (dark metal), `stockMat` (wood), `bladeMat` (steel), plus one coloured
  `accentMats[i]` per weapon (mag/pump/tip).
- The same builder is used in three places:
  1. the **first-person viewmodel** (`gunRoots`, rendering group 1, always on top),
  2. **third-person held guns** on every other player (`heldGunRoot`),
  3. **pickup pad icons** (spinning above each weapon spawn).
- Animation is limited to recoil (kick back + pitch) and a reload "dip"
  (`client/game.js` ~line 1168).

| Weapon | Current parts |
|---|---|
| Knife | blade, guard, handle |
| Pistol | body, grip, tip |
| SMG | body, barrel, mag, stock |
| Rifle | body, barrel, mag, stock |
| Shotgun | body, barrel, pump, stock |

---

## Goals
- Each weapon is recognisable by silhouette alone, even at third-person distance.
- Viewmodels look detailed up close: sights, trigger guard, rails, muzzle, ejection port,
  textured grip.
- Weapon parts **move**: slide, pump, bolt, magazine, so firing and reloading feel physical.
- **No performance regression**: 16 players × held gun + pickups must stay cheap.

## Non-goals
- No imported models/textures (glTF, PNG). No change to server stats or hitboxes. The art
  style stays low-poly, just more detailed.

---

## Phase 1 — Better building blocks

Upgrade the toolkit before redesigning guns, so every weapon benefits.

1. **More primitive helpers** (all local to `root`, all `isPickable = false`):
   - `wbevel(...)`: a box with chamfered edges (`CreateBox` + a small `ExtrudePolygon`, or
     build from `ExtrudeShape` with an octagon-ish profile). Chamfers make it look machined
     instead of blocky; this is the single biggest visual win.
   - `wtube(...)`: hollow barrel/muzzle (`CreateTube` or two cylinders + dark inner cap).
   - `wwedge(...)`: angled pieces for grips, stocks, blade tips (`ExtrudePolygon` from a 2D
     outline, extruded along X).
   - `wprofile(points, thickness, ...)`: extrude any 2D side-profile, useful for receivers,
     stocks, the knife blade and the pistol grip.
   - Optional `rot` parameter on every helper (grips are angled ~15°, mags are curved).
2. **Materials:**
   - Split metal into `metalDark` (receiver), `metalMid` (barrel/slide) and `metalWorn`
     (edges), using subtle colour differences plus `specularPower` tuning so parts separate
     under light.
   - `polymer` (matte black/tan) for grips and furniture, alongside the existing wood.
   - Keep each weapon's accent colour, but on smaller trim (rail, mag base plate, sight dot),
     so guns stop looking like toys.
   - Glowing sight dots/tritium (emissive), which read well in a dark arena.
3. **Named part registry:** the builder returns `{ slide, pump, mag, bolt, muzzle, ... }` so
   animations can find moving parts without name lookups.

## Phase 2 — Redesign each weapon

Target roughly **12–25 parts** per viewmodel. Rough part lists:

- **Knife:** tapered blade profile with a clipped point and a darker spine; fuller groove
  (thin inset strip); crossguard; wrapped handle (3–4 ring segments); pommel.
- **Pistol:** separate slide (moves on fire) with rear serrations (thin ridges); frame with
  dust-cover rail; angled grip with texture strips; trigger guard (thin bent bars) and
  trigger; front/rear sights with glowing dots; visible barrel bore at the muzzle; mag base
  plate in accent colour.
- **SMG:** compact receiver with an ejection port; charging handle; short shrouded barrel with
  vent holes (small dark boxes); vertical foregrip; straight mag; folding wire stock (thin
  bars); top rail with a small red-dot sight (emissive lens).
- **Rifle:** long upper/lower receiver split; handguard with rail segments; gas block + front
  sight post; flash hider (slotted tube); curved mag (2–3 angled segments); carry handle or
  optic; pistol grip; adjustable stock with a buttpad.
- **Shotgun:** long barrel over a magazine tube (two parallel cylinders); ribbed pump
  (moves on fire); receiver with loading port; bead front sight; wood stock with a
  pistol-grip curve; shell holder on the side (3–4 small accent-coloured shells).

Keep the overall length/size of each weapon close to today's so `WEAPON_VIEW_BASE` offsets and
the third-person hand position barely change.

## Phase 3 — Animation using the new parts
- **Pistol:** slide snaps back and returns on each shot; locks back when empty.
- **Shotgun:** pump racks back/forward after each shot (timed to the 0.75s fire interval).
- **SMG/Rifle:** small bolt/charging-handle jitter on fire.
- **Reload:** the mag drops out, then a new mag slides in (replaces the plain "dip"); the
  shotgun inserts shells one by one into the loading port. Timed against the server's
  `reloadMs` from `welcome`, so the animation always finishes when the reload does.
- **Knife:** a real swing arc (rotate across the screen) instead of a forward jab.
- **Muzzle flash:** a short-lived emissive billboard/star at the `muzzle` part plus a brief
  point light; also shown on third-person guns (visible enemy fire matters in a shooter).
- **Equip:** a quick raise-from-below on weapon switch (matches the 0.2s equip delay).
- **Idle sway/bob:** tiny breathing sway and walk bob tied to movement speed.

All of this is client-only and cosmetic; the server is untouched.

## Phase 4 — Performance: viewmodel vs. world detail

More parts = more meshes = more draw calls. With 16 players + up to 8 pickups that adds up.

1. **Two detail levels from one builder:** `buildWeaponMesh(root, kind, idx, { detail: "high" | "low" })`.
   - `high`: the first-person viewmodel only (one at a time on screen).
   - `low`: third-person held guns and pickup icons, using about 6–8 key parts that carry the
     silhouette (receiver, barrel, mag, stock, sight).
2. **Merge static parts per material** with `BABYLON.Mesh.MergeMeshes(..., true, true,
   undefined, false, true)` (multi-material), leaving animated parts (slide, pump, mag) as
   separate meshes. This brings a held gun down to ~2–4 draw calls.
3. Optionally, `addLODLevel(distance, null)` on third-person guns to hide them far away.
4. **Measure** before/after with Babylon's `SceneInstrumentation` (draw calls, frame time) in
   a 16-bot lobby (`tools/modetest.js`). Target: no fps drop vs. today on the Towers map.

## Phase 5 — Weapon viewer (dev tool)

A tiny standalone page, `tools/weapon-viewer.html` (Babylon via CDN, not served by the game),
that shows one weapon at a time on a turntable with buttons for **fire / reload / empty /
switch**, a high/low detail toggle, and a draw-call counter. It makes iterating on shapes
much faster than joining a lobby and switching guns. It needs `buildWeaponMesh` and the
materials moved into a shared file (e.g. `client/shared/weapons.js`), which the map editor plan
also wants for its pickup icons.

---

## Order of work and checkpoints

| Step | Deliverable | Done when |
|---|---|---|
| 1 | Extract weapon building into `client/shared/weapons.js` | game looks identical, no errors |
| 2 | Weapon viewer page | each current weapon displays and animates |
| 3 | New helpers + materials | chamfered test box looks right in the viewer |
| 4 | Redesign weapons one by one (pistol → rifle → smg → shotgun → knife) | each approved in the viewer, then checked in game |
| 5 | High/low detail + mesh merging | 16-bot lobby draw calls ≤ today's |
| 6 | Part animations + muzzle flash | slide/pump/mag motion synced to server reload time |

## Risks / gotchas
- **Rendering group 1:** viewmodel parts must all keep `renderingGroupId = 1`, including
  muzzle flash, or they clip into walls.
- **Merged meshes can't animate:** keep moving parts out of the merge.
- **Reload timing:** use `weaponDefs[i].reloadMs` from the welcome message, never a hardcoded
  duration, so a balance change in `server/Weapons.cs` doesn't desync the animation.
- **Pickup icons spin:** a low-detail model keeps them cheap; they're visible map-wide.
- **Scope creep:** a "data-driven weapon JSON" format (the `todo.md` idea) is tempting but
  belongs after this, once the part lists have settled.
