# Plan — Hit Feedback, Damage Direction & Headshots

Make combat readable: know **where** damage came from, **how much** you dealt, and reward
precise aim with a **headshot** zone.

---

## Where things stand today
- **Hitbox:** one AABB per player: `BoxHalfXZ = 0.4`, from feet `Y` to `Y + PlayerHeight (1.6)`,
  tested by `RayAabb` in `TryHitscan` (`server/Lobby.cs`), with lag-comp rewind. No head
  zone; every hit does the weapon's flat `Damage`.
- **Shooter feedback:** the server sends `{type:"hit"}` → `showHitmarker()` (90ms cross +
  `SFX.hitmarker`). Damage dealt isn't sent, and kills look the same as hits.
- **Victim feedback:** when your HP drops, the client flashes a red overlay (`damageEl`) +
  `SFX.damage()`. No direction.
- The third-person model has a distinct head (torso/head/arm silhouette sized to the hitbox).

---

## Phase 1 — Richer hit events
1. Change the server's `hit` message to carry details, aggregated per tick per shooter:
   `{ type: "hit", hits: [{ targetId, dmg, head, kill, x, y, z }] }` (x/y/z = impact point,
   from the ray distance). Shotgun pellets on one target are summed into one entry.
2. Send the **victim** a `hurt` message: `{ type: "hurt", fromId, dmg, head, sx, sz }`,
   where `sx/sz` is the shooter's position (at fire time). This is what the direction
   indicator needs. HP itself keeps flowing through the state record as today.

## Phase 2 — Headshots
1. **Server:** split the hitbox into two AABBs: **body** `Y .. Y+1.3`, **head**
   `Y+1.3 .. Y+1.6`, slightly narrower (`half 0.22`). Ray-test both, take the nearest hit,
   and record which one.
2. **Damage:** add `HeadMult` to `WeaponDef` (e.g. Pistol 2.0, Rifle 1.5, SMG 1.4,
   Shotgun 1.0 per pellet, Knife 1.0). Balance pass afterwards: pistol headshot 68 → two
   headshots kill, which is fine for a semi-auto.
3. **Lag compensation** already rewinds Y, so heads are in the right place for jumping targets.
4. Make sure the client's third-person head mesh lines up with the new head box (debug toggle
   that draws hitboxes as wireframes, client-side, using the same constants from `welcome`).
5. Kill feed: headshot icon next to the weapon name (`KillEvent` gains `Head`).

## Phase 3 — Shooter-side feedback
- **Hitmarker variants:** normal (white), headshot (yellow, slightly bigger + sharper
  "tink" sound), kill (red X, longer, heavier sound).
- **Damage numbers:** small floating numbers at the impact point (projected to screen),
  drifting up and fading over ~0.6s; headshots in yellow. Rapid hits on the same target
  **accumulate** into one number (common in shooters, and less cluttered with an SMG).
  Settings toggle (see settings plan).
- **Impact effects:** a tiny spark/puff at the world impact point for hits on players; for
  wall hits, the tracer end already exists, so add a short-lived dark decal square on the wall.

## Phase 4 — Victim-side feedback
- **Damage direction indicator:** a red arc segment on a ring around the crosshair, pointing
  toward the shooter relative to your current yaw (compute angle from `sx/sz` vs. your
  position each frame so it stays correct while you turn). Fades over ~1.2s; multiple
  shooters → multiple arcs.
- **Low-health state:** below 30 HP, a red vignette at the screen edges and a subtle heartbeat
  sound, faded out when healed/respawned.
- **Headshot taken:** brief screen shake + louder sound.
- **Hit flinch on others:** when a remote player takes damage, briefly tint their model red
  (state record HP drops are already visible to the client).

## Verification
- Bot test: bot fires at a stationary target's head height vs. body height → assert damage
  equals `Damage * HeadMult` vs. `Damage`; kill entries carry `head: true`.
- Visual: hitbox debug overlay shows the head box sitting on the model's head, standing and
  mid-jump.
- Two tabs: shoot from the left → victim's indicator points left; victim turns → indicator
  rotates to stay pointing at the shooter.

## Order of work
| Step | Deliverable |
|---|---|
| 1 | Detailed `hit` / `hurt` messages |
| 2 | Hit/headshot/kill hitmarker variants + sounds |
| 3 | Damage direction indicator + low-health vignette |
| 4 | Head hitbox + `HeadMult` + debug overlay + kill-feed icon |
| 5 | Damage numbers + impact effects + remote flinch |
