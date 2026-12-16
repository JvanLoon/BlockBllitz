# Plan — Spectator Mode & Killcam

Let players watch the match instead of staring at a death screen: a short **killcam** showing
who killed you, **follow-cam** spectating of live players while dead, and an optional
**spectate-only join** for lobbies (watch without playing).

---

## Where things stand today
- On death the server sets `Alive = false` and `RespawnTick = _tick + 2s`
  (`FireWeapon` in `server/Lobby.cs`). The client shows an "ELIMINATED" overlay until respawn.
- The client already interpolates every other player ~100ms in the past from the binary
  state stream (`playerStates` in `client/game.js`), including yaw/pitch, position, weapon and
  alive flag. **That is everything a follow-cam needs.** Spectating is mostly client work.
- `KillEvent` carries killer/victim **names**, not ids.
- `todo.md` lists "Spectator mode" as open.

---

## Phase 1 — Killcam (death → look at your killer)
1. **Server:** on a kill, send the victim a small JSON `killedBy` message:
   `{ killerId, weapon, killerHp }`. Name and position are already known on the client.
2. **Client:** during the respawn delay, smoothly turn the camera from the death position
   toward the killer (lerp the look target over ~0.4s) and follow them. Show a card:
   "Killed by **Name** (Rifle) — 42 HP left".
3. Third-person: draw the local player's ragdoll-free "dead" pose (body tipped over) so you see
   where you fell.
4. Skip the killcam on suicide/fall (no `killerId`).

## Phase 2 — Follow-cam spectating while dead
1. If the respawn delay grows (or for elimination-style modes later), the dead player can
   cycle targets: **left click / right click = next / previous player**, **Space = free cam**.
2. **First-person follow:** put the camera at the target's interpolated eye position with
   their interpolated yaw/pitch, and show their weapon viewmodel (`gunRoots`) for their
   `weapon` index. Hide that player's own third-person body.
3. **Third-person orbit** option (`V`): ArcRotate camera locked on the target.
4. **HUD:** "Spectating **Name**" bar, their HP and weapon. Ammo is in the state record
   already, so it can be shown too.
5. **Free cam:** noclip fly camera (WASD + mouse, Shift faster), clamped to the arena bounds.
   Purely client-side, never sent to the server.

## Phase 3 — Spectate-only join
1. **Lobby browser:** a "Spectate" button next to "Join". Connect with `/ws?code=X&spectate=1`.
2. **Server:** a spectator is a connection without a `Player` in `_players`: it gets
   `welcome`, `roster`, `matchState`, `kills`, `shots` and the binary state broadcast, but its
   inputs are ignored and it never counts toward `MaxPlayers` (give spectators their own cap,
   e.g. 8). Keep a separate `_spectators` collection so the tick loop, team balance, spawns
   and scoreboard are untouched.
3. **Scoreboard** gets a "Spectators: n" footer; the roster message gains a `spectators` count.
4. A spectator can click "Join game" to switch to playing (reconnect without `spectate`).

## Anti-cheat note
Spectators receive the full world state. That is already true for players (no fog of war), so
this adds no new information leak. If a delay is ever wanted for competitive play, buffer the
spectator stream server-side by N seconds.

## Verification
- Headless: extend `tools/modetest.js` with a `--spectate` bot that asserts it receives state,
  never appears in the roster/scoreboard, and can't affect the match (sends inputs, nothing moves).
- In-game: die to a bot, confirm the killcam turns toward the killer, then cycle targets.

## Order of work
| Step | Deliverable |
|---|---|
| 1 | `killedBy` message + killcam turn + "Killed by" card |
| 2 | First-person follow-cam + target cycling |
| 3 | Third-person orbit + free cam |
| 4 | Spectate-only join (server spectator list + lobby button) |
