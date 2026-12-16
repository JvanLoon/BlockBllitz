# Plan — Map Voting & Rotation

After each match, players vote on the next map (and optionally mode) during the results
screen. The lobby then switches map **in place**, without anyone reconnecting.

---

## Where things stand today
- A lobby's map is fixed for its whole life: `private readonly MapDef _map` in
  `server/Lobby.cs`, chosen at creation. Pickup state arrays are sized from it in the ctor.
- The client builds the map once from `welcome` (`buildObstacles`, `buildPickups`, arena
  size, spawns).
- After a match: `EndMatch` → 8s results screen (`ResultsDelayTicks`) → `ResetMatch`
  (scores cleared, everyone respawned). **That 8s window is where a vote fits.**
- Maps come from `Maps.All`. The map editor plan adds JSON maps from `maps/`, so the pool
  will grow.

---

## Phase 1 — Make the map swappable at runtime
1. Replace `readonly MapDef _map` with a field that only changes inside `ResetMatch` (on the
   tick thread, so no locking is needed for the sim). Extract map-dependent setup
   (pickup arrays, `_lastSentPickups`, any cached obstacle data) into `LoadMap(MapDef)`, used
   by both the ctor and the reset.
2. **New JSON message `mapChange`:** same map payload as `welcome` (id, name, arenaHalf,
   obstacles, weaponPickups, and later stairs/flags/hills). Factor the welcome map section
   into one builder so the two can't drift.
3. **Client:** on `mapChange`, dispose and rebuild obstacles and pickups, update arena
   bounds and the `obstacles` list used by prediction/collision and `lineOfSightBlocked`,
   clear the local `playerStates` positions (everyone respawns), and reset prediction
   (drop pending inputs). The camera snaps to the new spawn on the next state.
4. **Gun loadout:** keep the existing behaviour (owned weapons persist) or reset to
   knife-only on map change. **Recommend reset**, since a new map should mean a fair restart.
5. **Verify:** force a map change from a debug hook; two tabs both rebuild, collide correctly
   on the new layout, and nothing from the old map is left in the scene.

## Phase 2 — Voting
1. **When the match ends,** the server picks **3 candidate maps** (random from the pool,
   excluding the one just played; include the current map only when the pool has fewer than 3)
   and adds them to `matchState`: `vote: { options: [{id, name}], endsAtTick }`.
2. **Client:** the results overlay shows 3 cards (map name + small top-down thumbnail, see
   below) and live vote counts. Click or press 1/2/3 to vote; you can change your vote.
3. **Message** `{ type: "vote", option: 0..2 }`. The server keeps one vote per player,
   rebroadcasts counts in `matchState` when they change.
4. **Resolve** at the end of the results delay: most votes wins; ties are broken randomly; no
   votes keeps rotation order (next in the list). Then `ResetMatch` → `LoadMap` → `mapChange`.
5. Consider stretching `ResultsDelayTicks` from 8s to ~12s, so there's time to read the results
   *and* vote.

## Phase 3 — Rotation settings per lobby
- Create-lobby form: **Next map:** `Vote` (default) / `Rotate` (fixed order through a
  selected list) / `Fixed` (today's behaviour). Pick the map pool with checkboxes.
- The permanent `PUBLIC` lobby uses `Vote` over all built-in maps.
- Optional: vote on **mode** too, once the game modes plan lands. Offer only map+mode combos
  the map supports.
- Server browser shows the current map (already does) plus "next: voting".

## Thumbnails (no assets)
Generate a small top-down image on the client from the map data: draw obstacles and pickups to
a 2D `<canvas>`. The server sends the same obstacle list for each candidate in the vote
payload (it's small), so nothing needs prerendering.

## Edge cases
- Player joins mid-vote: gets current vote state in `matchState`, can vote.
- Player leaves: their vote is removed.
- Lobby empties during results: existing "empty lobby resets to a fresh match" rule applies;
  keep the current map.
- A map file removed from `maps/` while a lobby is on it: the lobby keeps its loaded
  `MapDef` until the next switch.

## Verification
- Headless bots: 3 bots vote for option 2, 1 for option 0 → assert the next `mapChange` is
  option 2; repeat with zero votes → assert rotation order.
- Two browser tabs: play → end → vote → both rebuild into the new map without reload.

## Order of work
| Step | Deliverable |
|---|---|
| 1 | `LoadMap` + `mapChange` + client rebuild (debug-triggered) |
| 2 | Vote state in `matchState`, vote message, resolution |
| 3 | Results-overlay vote UI with canvas thumbnails |
| 4 | Per-lobby rotation settings + public lobby default |
