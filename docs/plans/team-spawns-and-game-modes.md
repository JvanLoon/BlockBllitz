# Plan — Team Spawns & New Game Modes

Add team-side spawns for TDM, then three new modes: **Capture the Flag**,
**King of the Hill** and **Gun Game**. All of them are server-authoritative and reuse the
existing match lifecycle.

---

## Where things stand today
- `GameMode` enum: `Ffa`, `Tdm` (`server/GameMode.cs`). Match lifecycle in `server/Lobby.cs`:
  `CheckMatchEnd` → `EndMatch` → 8s results → `ResetMatch`. Win condition is kill-based
  (`ScoreLimit`) or the time limit.
- Teams: `Player.Team` (0 red / 1 blue), balanced via `AssignTeam`, friendly fire off,
  `_teamKills[2]`. Team is one bit in the binary state flags.
- **Spawns are shared:** `PickSpawn` picks the spawn point farthest from live enemies. In TDM
  both teams use the same points, so you can spawn among enemies.
- Match info goes out in the low-frequency JSON `matchState` message.

---

## Part A — Team spawns (do first; CTF depends on it)
1. **Data:** spawn points get an optional `team` (`0`, `1`, or absent = any). In C#:
   `SpawnPoint(X, Z, int Team = -1)`. In the map JSON (see the map editor plan):
   `{ "x": .., "z": .., "team": 0 }`.
2. **`PickSpawn`:** in team modes, prefer the player's team spawns, fall back to neutral, then
   to any. Keep the "farthest from enemies" scoring within that set.
3. **Built-in maps:** give Classic and Towers a red side and a blue side.
4. **Map editor:** spawn tool gets a team dropdown; markers coloured red/blue/grey.

## Part B — Generalise the mode system
Before adding modes, stop hard-coding FFA/TDM checks:
1. Introduce an `IGameMode` (or an abstract `ModeRules`) with hooks:
   `OnKill(killer, victim)`, `OnTick()`, `OnSpawn(p)`, `ScoreOf(player/team)`, `CheckEnd()`,
   `IsTeamMode`, `ExtraMatchState()` (mode-specific fields for `matchState`).
2. Port FFA and TDM to it **first**, with no behaviour change. Re-run `tools/modetest.js` (FFA,
   TDM, `--ally`) to prove it.
3. Map objects that only some modes use (flags, hills) live in `MapDef` as optional lists;
   a mode is only offered for maps that have what it needs (`GET /api/maps` returns
   `supportedModes`).

## Part C — Capture the Flag (CTF)
- **Map data:** `flags: [{team, x, z}]` (one base per team).
- **Rules:** walk over the enemy flag to carry it; carrier is shown to everyone (flag mesh on
  their back + HUD arrow). Bring it to your own base **while your own flag is home** to score.
  Carrier dies → flag drops where they died; touching it by the owner team returns it
  instantly, otherwise it auto-returns after 20s. Score limit e.g. 3 captures.
- **Network:** flag state (`home` / `carried by id` / `dropped at x,z` + return timer) in
  `matchState` when it changes; positions of carried flags follow the carrier client-side.
- **Balance:** the carrier gets no speed boost; consider no sprint while carrying.

## Part D — King of the Hill (KOTH)
- **Map data:** `hills: [{x, z, radius}]`. One active at a time, rotating every 60s if there
  are several.
- **Rules:** a team (or player in FFA-KOTH) scores 1 point per second while it's the only side
  with alive players inside the zone. Contested = no one scores. First to N (e.g. 120) wins.
- **Visuals:** translucent cylinder on the ground, coloured by owner (neutral/red/blue/
  contested-flashing); HUD shows hill status and an off-screen arrow.

## Part E — Gun Game (FFA)
- **Rules:** everyone starts on weapon 1 of a ladder (e.g. Pistol → SMG → Shotgun → Rifle →
  Knife). Each kill advances you to the next weapon; a **knife kill demotes the victim** one
  step. First to get a kill with the final weapon wins.
- **Implementation:** ignores weapon pickups (hide pads in this mode). Override `Owned` to
  only the current ladder weapon (plus nothing else), refill ammo on each promotion. The ladder
  lives in the mode class so it's easy to tune.
- **HUD:** "Level 3/5 · next: Rifle", plus each player's level on the scoreboard.

## UI changes (all modes)
- Create-lobby mode dropdown lists the new modes (only those the chosen map supports).
- Score limit input relabels per mode ("Captures", "Hill points", fixed for Gun Game).
- Server browser shows the mode; scoreboard columns adapt (captures/returns, hill time, level).

## Verification
- Extend `tools/modetest.js`: CTF bot walks to the enemy flag and home (assert capture
  scored); KOTH bot stands in the hill (assert score climbs at ~1/s, stops when contested);
  Gun Game bot kills a target 5 times (assert ladder progression and win).
- Re-run the existing FFA/TDM/`--ally` tests after the Part B refactor.

## Order of work
| Step | Deliverable |
|---|---|
| 1 | Team spawns (data, `PickSpawn`, built-in maps) |
| 2 | Mode abstraction, FFA/TDM ported, tests green |
| 3 | Gun Game (no new map data, quickest win) |
| 4 | King of the Hill |
| 5 | Capture the Flag |
