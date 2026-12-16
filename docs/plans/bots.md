# Plan — Bots (fill empty lobbies)

Server-side AI players that fill empty slots so there's always someone to fight, and step aside
when real players join.

---

## Where things stand today
- `tools/modetest.js` has headless **network** bots: external Node processes that connect
  over `/ws`, decode the binary state, and chase/knife a target. Good for tests, but they cost
  a socket + process each and can't run inside the Docker deployment on their own.
- `Player` requires a `WebSocket Socket`; the tick loop drains `Player.Inputs` (a queue of
  `InputMessage`) and broadcasts to every player's socket.
- Everything a bot needs (obstacles, spawns, pickups, other players' positions) is already in
  the `Lobby`.

## Design decision: bots run **inside the server**
A bot is a `Player` with no socket whose `InputMessage`s are produced by an AI in the tick
loop instead of arriving over the network. Bots go through the same `MovePlayer`,
`FireWeapon`, lag-comp and pickup code as humans, so **they can't cheat by construction**
(same speed, fire rate, ammo). Network bots stay as a test tool.

---

## Phase 1 — Socketless players
1. Make `Player.Socket` nullable (or add `bool IsBot`). Every send path
   (`SendJson`, `SendRaw`, `Broadcast`, roster/match/kills/shots fan-out) skips bots.
2. `Lobby.AddBot(name, difficulty)` / `RemoveBot()`: create the player, `AssignTeam`, `Spawn`,
   register in `_players`. Names like `Bot Alpha` with a `[BOT]` tag on the scoreboard (add an
   `isBot` flag to the `roster` message).
3. Bots count toward the scoreboard and match results but **not** toward "lobby is empty"
   (an all-bot lobby should still be swept, and the public lobby's empty-reset still applies).

## Phase 2 — Brain (per tick, cheap)
A small state machine per bot, run at ~10Hz (decisions) while inputs are produced at the tick
rate (smooth movement):

| State | Behaviour |
|---|---|
| **Arm up** | Only has a knife → go to the nearest available weapon pickup |
| **Roam** | Walk toward a random waypoint / pickup / last-heard fight |
| **Engage** | Visible enemy in range → face them, strafe, fire per weapon rules |
| **Melee** | Knife only and enemy close → rush |
| **Retreat** | Low HP → move away, toward a health pack once the pickups plan lands |
| **Reload** | Mag empty or ≤20% and no enemy visible → reload |

- **Vision:** enemy visible = within range and FOV (~100°) and a clear ray (reuse the
  hitscan obstacle test / `RayAabb` against obstacles). No wallhacks.
- **Navigation:** maps are open boxes on a plane, so start simple: steer straight to the goal;
  if `BlockedAt` stops progress, slide along the obstacle (pick the side nearer the goal) and
  add a stuck timer that picks a new waypoint. Upgrade later to a **grid A\*** built once per
  map at load (cells 1u, blocked if inside an obstacle + radius). Cheap and enough for these
  maps. Climbable blocks/stairs: treat as walkable from the stair side, and allow a jump
  input when the bot faces a climbable edge below 2u.
- **Aim (humanised):** each bot has a reaction delay (time from first sight to first shot),
  turn speed limit (deg/s), and aim error that shrinks while tracking the same target. Semi-
  auto weapons need a release between shots (the bot must toggle `Fire` like a human, so the
  server's edge detection is respected).
- **Weapon choice:** prefer shotgun < 8u, rifle at range, SMG mid; switch with the same
  `WeaponIndex` input humans use.

## Phase 3 — Difficulty
| | Easy | Normal | Hard |
|---|---|---|---|
| Reaction | 600ms | 350ms | 180ms |
| Turn speed | 180°/s | 360°/s | 600°/s |
| Aim error | 6° | 3° | 1.2° |
| Uses sprint/jump | no | yes | yes, strafe-jumps |

All numbers are tunable constants in one `BotTuning` class.

## Phase 4 — Lobby integration
1. Create-lobby form: **Bots:** `Off` / `Fill to N` + difficulty.
2. **Fill rule:** keep `humans + bots = fillTarget`. When a human joins, remove a bot
   (prefer the lowest-score one, or one on the bigger team in TDM, at its next death so it
   doesn't vanish mid-fight). When a human leaves, add one back.
3. `PUBLIC` lobby: fill to 4 with Normal bots so a solo visitor has opponents.
4. TDM: bots join whichever team keeps the teams balanced (respect `AssignTeam`).
5. `MaxPlayers` counts humans only; bots never block a human from joining.

## Performance
- Brain at 10Hz, A* only on goal change, vision checks capped (nearest 3 enemies). Target
  <1% of a core for 8 bots. Measure with the existing 16-player load-test setup.
- Bots generate no network traffic of their own, but they do appear in the state broadcast like
  any player (bandwidth per *viewer* scales with player count, which is fine).

## Verification
- Headless: lobby with 4 Hard bots, no humans → kills accumulate, a match reaches its score
  limit and resets (bots don't get stuck: assert each bot's position changes over 30s).
- Fairness: assert bot fire rate never exceeds weapon `FireIntervalSec` (it can't, since the
  server enforces it, but this catches bugs in the bot input path).
- Fill rule: join with 1 human into "fill to 4" → 3 bots; join a 2nd human → bots drop to 2.

## Order of work
| Step | Deliverable |
|---|---|
| 1 | Socketless player support + add/remove bot (debug endpoint) |
| 2 | Roam + arm-up + straight-line steering with stuck recovery |
| 3 | Vision + engage + humanised aim |
| 4 | Difficulty tuning |
| 5 | Lobby fill settings + public lobby bots |
| 6 | Grid A* navigation (if steering proves too dumb on bigger maps) |
