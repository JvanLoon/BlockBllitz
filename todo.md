# BlockBlitz — TODO / Roadmap

A fast, competitive **3D multiplayer arena shooter**.
Client: **Babylon.js** (WebGL). Server: **ASP.NET Core** authoritative WebSocket server (C#, .NET 10).
Testing **LAN/local first**; goes live later behind a **Cloudflare tunnel**.

**Golden rule (design for it from day 1):** the server is authoritative. Clients send
*inputs only* ("holding W", "firing at angle X"), never positions. Server simulates the
world on a fixed tick and broadcasts state. This is what makes prediction/interpolation a
bolt-on later instead of a rewrite.

---

## Phase 0 — Decisions & scaffold
- [x] Lock stack: Babylon.js client + ASP.NET Core raw-WebSocket server, JSON messages, authoritative
- [x] Create project structure (`/server`, `/client`)
- [x] Name the game: **BlockBlitz**
- [x] `git init` + initial commit (workflow: commit, never push — user pushes from Windows)
- [x] Pick server tick rate (60 Hz sim) and network send rate (30 Hz broadcast)

## Phase 1 — Walking skeleton (two tabs moving on LAN)  ✅ DONE
- [x] ASP.NET Core app: serve the static client from `/client`
- [x] WebSocket endpoint (`/ws`) with connect/disconnect handling
- [x] Babylon.js scene: grid arena floor, lighting, corner pillars, camera
- [x] Pointer Lock API + WASD/mouse-look input capture on client
- [x] Client sends input snapshots to server (60Hz)
- [x] Server fixed-timestep tick loop (60Hz); integrates movement from inputs
- [x] Server broadcasts world state (30Hz); client renders other players as boxes
- [x] Verify: two browser tabs move independently, cross-client propagation, clean join/leave
      (movement confirmed server-authoritative at 6 u/s; disconnect removes the box)

## Phase 2 — Combat  ✅ DONE
- [x] Fire input + server-side **hitscan raycast** (ray-vs-AABB; server owns fire-rate cooldown)
      25 dmg/shot, ~0.12s fire interval, 100u range; skips dead/self
- [x] Health, damage, death, respawn (100 HP, death at 0, 2s respawn to a fresh spawn)
- [x] Crosshair + hitmarker + damage feedback (red flash) + cosmetic tracer on client
- [x] HUD: health  (ammo deferred to Phase 3 — it belongs with the weapon/reload model)
- [x] Verify: 4 hits down a target, victim sees ELIMINATED overlay, respawns to full (cross-tab)

## Phase 3 — Make it a game  ✅ DONE
- [x] Arena with cover boxes + server-side collision (7 obstacles, axis-separated slide;
      single source of truth in Arena.cs, sent to clients in welcome). Hitscan blocked by walls.
- [x] Spawn points (8 points; pick farthest from live enemies, random tie-break)
- [x] Player names (join message; default Blitzer-xxxx; floating name tags + persisted locally)
- [x] Scoreboard / kill tracking (hold Tab; kills/deaths, sorted; live)
- [x] Weapon model: gun viewmodel w/ recoil, 30-round mag, ~0.12s fire, 1.6s reload (R or auto), ammo HUD
- [x] Verify (cross-tab): never penetrates cover; shots blocked by wall (0 hits) but land with clear LOS;
      ammo 30→0→reload→30; kills/deaths increment; names + tags propagate

## Phase 4 — Netcode quality (DO BEFORE going live over the tunnel)  ✅ CORE DONE
> Smoothness (high-refresh display vs low network rate) was the strafe judder — now fixed by
> prediction + interpolation. Server processes a per-player input queue with seq/ack.
- [x] Client-side prediction of own movement (identical sim math client+server; camera from predicted pos)
- [x] Server reconciliation (per-player input queue, seq/ack; client replays unacked inputs)
      Verified: error 0.1u while moving, 0 at rest, pending inputs bounded — no drift/snap.
- [x] Entity interpolation for other players (render ~100ms in the past; verified 96ms, fractional renderTick)
- [x] Lag compensation for hitscan (server keeps 64-tick position history, rewinds targets to the
      shooter's renderTick). Hit-reg verified; full moving-target benefit needs real WAN latency to see.
- [x] Switch JSON -> binary serialization + delta compression for the state broadcast — a
      load test showed bandwidth, not CPU, was the real scaling constraint (~41 Mbps for one
      16-player lobby). The state message is now a fixed 49-byte binary record per player
      (WebSocket binary frame) instead of ~300+ bytes of JSON text, and a player is only
      included if their state actually changed since the last broadcast beyond a small
      epsilon (`Lobby.IsDirty`/`BuildStateBinary` in `server/Lobby.cs`) — safe because
      WebSocket/TCP guarantees every client sees the same ordered stream, so one server-side
      "last sent" baseline (not per-client) is enough. Names moved out of the hot path
      entirely into a separate low-frequency JSON `roster` message (id -> name), which also
      doubles as the client's membership signal (departures aren't inferred from a player's
      absence in a delta — that just means they didn't change). Client reconstructs a full
      per-tick roster from the accumulated deltas (`playerStates` map in `client/game.js`) so
      the rest of the client (interpolation, reconciliation, HUD) is unchanged.
      Verified: scripted binary-protocol tests confirm movement/jump physics decode
      correctly and delta compression sends zero state messages while genuinely idle.
      Re-ran the same load test as before the same day: 16 players in one lobby went from
      ~41.5 Mbps to ~3.3 Mbps (~12.6x less bandwidth), with CPU essentially unchanged-to-
      slightly-lower (less JSON/GC overhead).

## Phase 5 — Ship (Cloudflare tunnel)  ✅ DONE (except live external test)
- [x] Dockerize server; server serves the client (multi-stage .NET 10; CLIENT_PATH).
      Verified: image builds, container serves index.html/game.js, /health=ok, WS connects, 60Hz loop.
- [x] Config via env: ASPNETCORE_URLS (port), MaxPlayers, CLIENT_PATH.
      (Tick/broadcast rate left as compile-time consts — sim fundamentals, not deploy knobs.)
- [x] Cloudflare tunnel wiring: client auto-picks wss:// over HTTPS; docker-compose service
      `blockblitz:8080` as the origin; optional cloudflared service stubbed; documented in README.
- [x] Hardening baseline: authoritative server + input validation (NaN/Inf, pitch clamp),
      input-queue & message-size caps, MaxPlayers connection limit.
- [ ] Test end-to-end over the tunnel from an external network  (USER ACTION: needs your CF
      dashboard route + an off-LAN device — see README "Deploy behind a Cloudflare tunnel")

---

## Someday / nice-to-have
- [x] Sound effects (Web Audio) — procedural synthesis (no asset files): shoot/reload/
      dry-fire/hitmarker/damage/death/footstep/switch, see `client/audio.js`
- [x] Multiple weapons — Pistol/SMG/Rifle/Shotgun, server-authoritative (`server/Weapons.cs`),
      switch with 1-4, shotgun does multi-pellet spread, pistol is semi-auto (edge-triggered)
- [x] Simple player/weapon models — no asset pipeline, so both are built from Babylon
      primitives (boxes + a cylinder barrel), matching the game's existing low-poly look:
      4 distinct weapon shapes shared between the first-person viewmodel and what other
      players are shown holding (`buildWeaponMesh` in `client/game.js`), and a torso/head/
      arm player silhouette sized to match the server hitbox exactly.
- [x] Weapon pickups — players now start with only a knife (melee, infinite ammo, always
      owned, weapon slot 0). Pistol/SMG/Rifle/Shotgun are gained by walking within ~1.1u of
      a fixed map location (`MapDef.WeaponPickups`, see `server/Maps.cs`), shown as a
      glowing disc with a slow-spinning copy of the weapon floating above it (reuses
      `buildWeaponMesh`) so it's obvious what's on offer. Picking one up marks it
      unavailable for 25s (`server/Lobby.cs`); ownership persists across respawns; the
      server rejects switching to an unowned weapon. Keys are now 1-5 (knife first).
- [x] Game modes (FFA, TDM) — a lobby now runs a *match* instead of endless respawning:
      it ends on either a score limit or a time limit, shows a winner screen, then auto-resets
      after 8s (scores cleared, everyone respawned) so a new match starts without a new lobby.
      Both limits are picked per-lobby at creation (mode dropdown + score/minutes inputs in
      the create form, clamped server-side in `LobbyManager`); the server browser lists each
      lobby's mode. **FFA**: first player to N kills, or most kills when time runs out (exact
      ties = draw). **TDM**: two teams, balanced at join by claiming a slot under a lock
      (`Lobby.AssignTeam`) rather than counting live membership — a player is assigned a team
      *before* being registered, so two simultaneous joins counting `_players` could both pick
      the same team. Friendly fire is off (`TryHitscan` skips same-team targets, so shots pass
      through allies), and kills score for the team. Match state rides a low-frequency JSON
      `matchState` message (phase / team score / winner) next to the existing binary stream;
      the per-player team is one spare bit in the state record's flags byte, so the 49-byte
      record is unchanged. Client shows a top-center mode/score/clock HUD, a round-end overlay
      with a live reset countdown, team-colored player models, and a team-grouped scoreboard.
      The round clock is estimated forward from the last known (tick, wall-clock) pair, since
      delta compression means no state message arrives while everyone is idle.
      An empty lobby holds its clock at full time and clears any finished round, so whoever
      joins next gets a fresh match instead of inheriting one that ran down while nobody was
      there (this actually mattered for the permanent `PUBLIC` lobby).
      Verified headlessly with `tools/modetest.js` (bot-driven): FFA and TDM each ran several
      full score-limit cycles (end -> winner -> auto-reset -> replay); the time-limit path
      ended a round with `reason=time`; and friendly fire was confirmed off by having a bot
      knife a *teammate* point-blank for 35s for zero deaths, against an identical FFA control
      run that produced 6 kills (proving the bot's aim, so the zero isn't a false pass).
- [x] Simple lobby / room codes for private matches — on load: pick a name, then a server
      browser (`client/lobby.js`). Create a lobby (name + max players up to 16) with a
      Create button; it appears in everyone's browser list (polled `GET /api/lobbies`) and
      gets a short shareable join code (e.g. `K2FZZ`) others can type in directly. The
      server moved from one global match to `LobbyManager` running many independent
      `Lobby` instances concurrently (own players + 60Hz tick loop each), created via
      `POST /api/lobbies` and addressed by code over `/ws?code=`. Empty lobbies are swept
      after a 30s grace period. "Leave lobby" does a full page reload back to the browser
      (simplest full state reset); name is remembered via localStorage.
      Refined: the 3D scene/map is no longer built (nor is the game WebSocket opened) until
      a lobby is actually joined — `game.js` does nothing at all until `window.BlockBlitzGame
      .start(code, name)` is called, so the pre-game screens sit over a plain black
      background instead of a live scene running behind them. The name screen is skipped
      entirely once a name is stored (only re-shown via "Change name" in the browser, the
      de facto main menu). A server-managed "Public Arena" lobby (fixed code `PUBLIC`) is
      created at startup and is exempt from the empty-lobby sweep, so there's always
      somewhere to play immediately.
- [x] Name tags no longer show through walls — client does a 2D line-of-sight check
      (`lineOfSightBlocked` in `client/game.js`) against the same obstacle list used for
      collision before drawing a tag.
- [x] Sprint (Shift) and jump (Space) — server-authoritative (`server/Lobby.cs`): sprint is
      a 1.6x move-speed multiplier while held, jump is real gravity + vertical velocity
      (tuned so a standing jump apexes ~2.08u). This required `Player.Y` to become a real,
      physically-simulated feet height (was previously a fixed cosmetic constant) — hitscan
      eye/hitbox height and lag-compensation history are now relative to it, so shooting a
      jumping or elevated target is accurate. Obstacles gained a `Climbable` flag: climbable
      ones block like a solid wall below their roof height but can be jumped onto and walked
      around freely on top (with a forgiving landing margin so jumping from right at the
      wall reliably lands you on the roof instead of missing the ledge). Client prediction
      mirrors the same physics exactly (`simulateMovement` in `client/game.js`) so jumping
      feels instant, not laggy.
- [x] Player model resized to match the viewmodel/eye height — was ~1.0 units tall (visibly
      short next to a 1.6-unit eye height), now 1.6 (`PlayerHeight` in `server/Lobby.cs`,
      matched exactly by the client's third-person mesh proportions and hitbox).
- [x] New map + map selection — `server/Maps.cs` now holds a small registry (`Maps.All`)
      instead of one hardcoded arena. Added "Towers & House": 4x the linear size of the
      original (160x160), a tall solid tower in each corner, and one climbable house in the
      middle (see the jump entry above). The original map is unchanged and is always what
      the public lobby uses. The create-lobby form has a map dropdown (`GET /api/maps`), and
      the server browser's lobby list shows each lobby's map.
- [x] Connection status indicator + graceful disconnect handling — a small "no signal" icon,
      top-left, hidden when healthy: yellow for client-side lag (sustained render fps below
      30), orange for server-side lag (ping >200ms via a new lightweight ping/pong message,
      or no pong at all for 4s), red when the server drops the connection unexpectedly
      (`server/Lobby.cs` handles `type:"ping"`; `updateConnStatus` in `client/game.js`).
      An unexpected disconnect (not from clicking "Leave lobby") freezes the game — stops
      the input loop, releases pointer lock — behind a takeover screen ("Server disconnected
      you from the lobby" + a Lobby button) instead of leaving a dead, silently unresponsive
      view. The button polls `GET /health` and disables itself with a "Server is down" hint
      when the whole server (not just the connection) is unreachable, re-enabling
      automatically once it comes back — useful when intentionally stopping the server
      during testing. Verified end-to-end headlessly: killing the server process mid-game
      shows the red icon + disabled button + hint; restarting it re-enables the button
      without a page reload; clicking "Leave lobby" normally never triggers the takeover.
- [ ] Map creator — standalone HTML tool (same style as the client: Babylon via CDN, no
      build step), reusing the game's existing box-rendering code for a live 3D preview.
      Simple first version: click the ground to place a square (box) obstacle, a small
      menu to change its shape (width/depth/height, ...), and drag/move it around the
      scene. Later: spawn points, weapon pickups, JSON export matching `MapDef` (see
      `server/Maps.cs`), server auto-loads a `maps/` folder at startup so new files show
      up in `GET /api/maps` without a rebuild, Docker volume/bake for `maps/`. Maps stay
      small hand-editable JSON checked into git — no binary assets/pipeline, consistent
      with [[project_no_assets]]. Possible later phase: make player/weapon models
      data-driven (JSON list of primitives with parenting) so the same interpreter
      renders both the live game and the creator tool's preview — bigger effort, only
      after the map tool's pattern is proven.
- [ ] Kill feed — small "Alice killed Bob (Rifle)" text, top-right or similar, briefly on
      each kill. Server already logs/tracks kills; mostly client HUD + one new broadcast.
- [ ] Positional/3D audio — gunshots/footsteps currently play at flat volume regardless of
      direction/distance; spatializing them (Babylon's audio engine supports this) would be
      a meaningfully bigger feel upgrade than it sounds, especially with jump/verticality.
- [ ] Spectator mode
