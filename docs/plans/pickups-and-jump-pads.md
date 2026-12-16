# Plan — Health/Armour Pickups & Jump Pads

Three new map objects that add movement and resource control: **health packs**,
**armour**, and **jump pads**. All of them are placeable in the map editor.

---

## Where things stand today
- Health: `MaxHealth = 100`, reset only on spawn. **No regen, no healing, no armour.** Damage
  is `target.Health -= dmg` in `FireWeapon` (`server/Lobby.cs`).
- Weapon pickups already prove the pattern: `MapDef.WeaponPickups`, radius check in `Step`,
  `_pickupAvailable[]` + respawn timer, availability sent as **one byte bitmask** (max 8) in
  the binary state header, rendered by `buildPickups` in `client/game.js`.
- Movement: only vertical velocity exists (`VelY`, gravity 24, jump 10). **There is no
  horizontal velocity.** Horizontal movement is applied directly from input each step in
  `MovePlayer`, and the client mirrors it exactly in `simulateMovement`.

---

## Phase 1 — Generalise pickups
1. Replace `WeaponPickup` with a general `Pickup(X, Z, PickupKind Kind, int Value)` where
   `Kind` = `Weapon | Health | Armor`. For weapons `Value` = weapon index; for health/armour,
   the amount. Keep separate respawn times per kind (weapons 25s, health 15s, armour 30s).
2. **Widen the availability field** from 1 byte to a `ushort` (16 pads) or a length-prefixed
   bitset, in both `BuildStateBinary` and the client decoder (and `tools/modetest.js`'s
   decoder). Bump a protocol version in `welcome` so a stale client fails loudly.
3. Pickup rule: a health/armour pad is **only claimed if it would help** (not at full HP /
   full armour), so you don't waste it by walking over it.

## Phase 2 — Health packs
- Small (+25) and large (+50), capped at `MaxHealth`.
- Visual: white box with a green cross (two thin boxes), gently bobbing above a disc pad,
  same pattern as weapon pads. Sound: rising chime (`audio.js`).

## Phase 3 — Armour
1. `Player.Armor` (0–100). Damage is split: armour absorbs 50% of each hit until it runs out
   (`armorTaken = min(Armor, dmg*0.5)`, `Health -= dmg - armorTaken`). Reset to 0 on spawn.
2. **Network:** add armour to the player record. Changing the 49-byte record touches
   `PlayerRecordSize`, `WritePlayerRecord`, `IsDirty` (add an armour epsilon), the client
   decoder and test-bot decoders. Do it in one change with the pickup-field widening above
   (one protocol bump).
3. HUD: armour bar/number next to health (blue).
4. Pickup: +50 armour shard pad (blue shield-like shape from primitives).

## Phase 4 — Jump pads
1. **Data:** `JumpPad(X, Z, Radius, LaunchUp, LaunchDirX, LaunchDirZ, LaunchHorizontal)`.
   A vertical-only pad just has `LaunchHorizontal = 0`.
2. **Physics, the hard part:** a directional pad needs **horizontal velocity**, which the
   sim doesn't have. Add `VelX/VelZ` to `Player`:
   - While airborne, horizontal motion = input movement (reduced air control, e.g. 30%) +
     `VelX/VelZ`. Friction/decay only on landing (reset to 0 when grounded).
   - Collision with walls zeroes the blocked component.
   - **Mirror exactly in client `simulateMovement`**, and include `VelX/VelZ` in what the client
     replays during reconciliation. Otherwise every pad launch rubber-bands. Send the velocity
     in the player record (part of the same protocol bump) so reconciliation has the true value.
3. Trigger: grounded player whose centre is inside the pad radius → set `VelY = LaunchUp`,
   `VelX/Z = dir * LaunchHorizontal`, `Grounded = false`. Short per-player cooldown (0.3s) so
   you don't re-trigger on the same frame you land.
4. Visual: glowing ring + upward chevron particles (or arrow pointing in the launch direction);
   "whoomp" sound at the pad (positional, see the audio plan).
5. **Editor:** jump pad tool with a draggable arrow for direction and a preview arc showing
   the landing spot (simulate the same physics in the editor).

## Map + editor integration
- Map JSON gains `pickups: [{x, z, kind: "health"|"armor"|"weapon", value}]` and
  `jumpPads: [...]`; `weapons` from the map editor plan becomes `kind: "weapon"`, or keep both
  and convert at load.
- Validation: pads not inside blocks, landing arc not ending inside a block or outside the arena.

## Verification
- Bot test: damage a bot, walk it over a health pad → HP increases, pad goes unavailable and
  returns after its timer; at full HP it is *not* consumed.
- Armour: shoot an armoured bot, assert damage split.
- Jump pad: client prediction vs server position error stays ~0 during a launch (reuse the
  Phase 4 reconciliation error check).

## Order of work
| Step | Deliverable |
|---|---|
| 1 | Generalised pickups + widened bitmask + armour/velocity in record (one protocol bump) |
| 2 | Health packs |
| 3 | Armour |
| 4 | Vertical jump pads (no horizontal velocity needed) |
| 5 | Horizontal velocity + directional pads, prediction-parity verified |
| 6 | Editor tools for all three |
