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
- [ ] Map creator — spec: `docs/plans/map-editor.md` (this replaces the original sketch).
      In progress on branch `feature/map-editor`:
      - [x] Phase 1 — JSON map format + `server/MapLoader.cs`: reads `maps/*.json` at
            startup (env `MAPS_PATH`, default `maps/`), validates, converts to `MapDef`
            (stairs expand into climbable step boxes); bad files are logged and skipped,
            never fatal. Sample `maps/training.json`; Docker bakes `maps/` + optional
            volume mount. Verified: sample map loads and appears in `GET /api/maps`.
      - [x] Phase 3 (v1) — standalone `editor/` tool (Babylon via CDN, no build step,
            not served by the game server, excluded from the Docker image): place/select/
            drag/delete blocks, stairs, weapon spawns and player spawns; orbit camera +
            top-down ortho (`T`); grid snap (`G`, 0.25/0.5/1); rotate (`R`), duplicate
            (`Ctrl+D`), undo/redo (`Ctrl+Z/Y`); properties panel; live validation with
            clickable warnings; save/open map JSON; import built-in Classic/Towers.
            Run: `npx http-server editor -p 8090` from the repo root.
      - [ ] Phase 2 — stairs as a real game object: the JSON side is done (stairs expand
            into climbable boxes at load), but the `StepHeight` step-up — which must be
            mirrored exactly in `client/game.js` `simulateMovement` or prediction will
            rubber-band — is not implemented yet, so placed stairs still need jumping.
      - [ ] Phase 4 — nice-to-haves: playtest button, multi-select, gizmos, first-person
            walk mode, mirror tool, TDM team spawns.
      Maps stay small hand-editable JSON checked into git — no binary assets/pipeline,
      consistent with [[project_no_assets]].
- [x] Kill feed — top-right, briefly on each kill: "Killer WEAPON Victim", team-colored in
      TDM, own name highlighted. The server collects a `KillEvent` per kill inside `FireWeapon`
      (`server/Lobby.cs`) — killer/victim name, weapon name, both teams — and the tick loop
      broadcasts a low-frequency JSON `kills` message (only when non-empty, same pattern as the
      `shots` tracer broadcast) immediately rather than waiting for the next state tick, since
      kills are rare. Client (`client/game.js`) builds each entry with `textContent`, not
      `innerHTML`, since killer/victim names are user-chosen. Verified headlessly: a chasing
      knife bot killed a stationary target three times, and every kill broadcast both bots
      received had the correct killer/victim/weapon.
- [ ] Positional/3D audio — gunshots/footsteps currently play at flat volume regardless of
      direction/distance; spatializing them (Babylon's audio engine supports this) would be
      a meaningfully bigger feel upgrade than it sounds, especially with jump/verticality.
- [ ] Spectator mode
- [x] Decoupled `TickRate` from every hardcoded-tick-count constant, so it can actually be
      changed without silently breaking things, and gave the client a real fixed-timestep
      input loop so it can actually deliver a higher rate. Three fixes, in the order they were
      found:
        1. **Movement speed was tied to input rate, not tick rate.** The server applies
           `dt = 1/TickRate` once per *received* input (`server/Lobby.cs` `Step`), not per
           elapsed wall time, so a mismatch between the client's assumed rate and the server's
           actual rate meant the wrong distance per input. The client's prediction `DT` is now
           set from `welcome.tickRate` the moment it arrives (`client/game.js`).
        2. **Weapon timing and the lag-comp window were raw tick counts, not real time.**
           `FireIntervalTicks`/`ReloadTicks` (`server/Weapons.cs`) and `Player.HistorySize`
           (`server/Player.cs`) were fixed numbers tuned at 60Hz — bumping `TickRate` alone
           would have silently sped up every gun's fire/reload rate and shrunk the lag-comp
           window. `WeaponDef` now stores `FireIntervalSec`/`ReloadSec` and computes ticks
           from `Lobby.TickRate` on demand; `Weapons.EquipTicks` and `Player.HistorySize` do
           the same. `RespawnDelayTicks`/`ResultsDelayTicks`/`PickupRespawnTicks` already
           scaled correctly (`TickRate * seconds`) and needed no change.
        3. **The client's input loop couldn't reliably send faster than ~64Hz.** It used
           `setInterval(inputTick, 1000/tickRate)`, and `setInterval` can't hit sub-~16ms
           periods on Windows — it clamps to the ~15.6ms default system timer tick. Replaced
           with a proper fixed-timestep accumulator (`pumpInputLoop` in `client/game.js`),
           pumped once per rendered frame from Babylon's `engine.runRenderLoop` (which itself
           runs on `requestAnimationFrame`, not a JS timer). It tracks real elapsed time via
           `performance.now()` and drains it in exact `1/tickRate` steps — 0, 1, or several
           `inputTick()` calls per frame depending on how the browser's frame rate compares to
           the target tick rate — so delivered rate no longer depends on a timer hitting an
           exact period. Verified with a matching fix in the headless test bots (Node's
           `setInterval` has the identical floor; bots now pump via `setImmediate` + a
           `process.hrtime`-based accumulator, mirroring the client): achieved input rate
           measured *exactly* 30/60/128 in each configuration, vs. the ~64Hz ceiling before.
      **While verifying 128Hz specifically, this surfaced two more, separate findings — not
      fixed here, since they're beyond "give the client a working accumulator":**
        - **A latent server bug the accumulator exposed**: semi-auto fire-edge detection
          (`server/Lobby.cs` `Step`) only looked at the *last* input drained per tick
          (`p.Latest`) to decide "was this a fresh press". At a high enough input rate that
          two inputs can land in the same server tick — rare at 30/60Hz, common once input
          rate is pushed toward the tick rate — a press+release pair landing in one tick could
          be silently swallowed, since only the trailing input's `Fire` flag was ever
          examined. **Fixed**: `freshFirePress` is now tracked across every input drained that
          tick, not just the last one.
        - **A Windows-specific server ceiling — NOT present in the actual deployment target.**
          With everything above in place, knife fire rate at 128Hz measured ~1.4 shots/sec
          against an expected ~2.5 (30/60Hz matched fine, ~2.4-2.6) when the server ran
          natively on this Windows dev box. Traced with raw tick-delta logging (each binary
          state broadcast carries the server's `_tick` counter): at *both* 60Hz and 128Hz
          config, native-Windows broadcasts arrived with `delta=1` roughly every 15-16ms — the
          server's own `PeriodicTimer`-driven tick loop (`Lobby.RunAsync`) has the same
          ~15.6ms Windows timer floor the client's old `setInterval` had, pinned at ~63 real
          invocations/sec regardless of configured `TickRate`. Movement speed still came out
          exactly right anyway, because `dt` is applied per *drained input* inside the
          per-tick while-loop (multiple queued inputs between the server's slower real ticks
          still each get correct `dt`) — but `_tick` itself only advances once per real Step()
          *call*, so anything gated on reaching an absolute `_tick` value (fire cooldown,
          reload, respawn) silently ran at only ~63/128 of intended real-world speed.
          **Re-tested the same way inside the actual Docker deployment target (Linux base
          image, `docker compose build/up`) and the ceiling is gone**: raw tick deltas at
          128Hz arrived every ~5-9ms (vs. the true 7.8ms target — much closer than Windows'
          ~15-16ms), fire rate measured 2.8/s (vs. 1.4 natively), and 16-bot bandwidth hit
          12.5 Mbps — in line with true ~2.13x-of-60Hz scaling, vs. only 6.4 Mbps when
          Windows' timer floor was silently capping real throughput. Confirms this was a
          Windows dev-machine artifact (Linux's default timer granularity is much finer than
          Windows'), not a fundamental limit of the design — **128Hz is realistically usable
          on the actual Linux deployment target already, with no further server changes
          needed.** Worth a from-scratch confirmation on real target hardware before fully
          trusting it (CPU-constrained hosts, different kernels, etc. could still vary), but
          the earlier "128Hz isn't achievable" conclusion was specific to testing on Windows.
      **Full 30/60/128Hz results** (16 moving bots, each pumping input via the same
      accumulator as the real client), native Windows vs. the Linux Docker image:
      | | 30Hz (Win / Docker) | 60Hz (Win / Docker) | 128Hz (Win / Docker) |
      |---|---|---|---|
      | Achieved input delivery | exact / exact | exact / exact | exact / exact |
      | Move speed (target 6 u/s) | 5.6 / 5.6 | 6.0 / 6.0 | 6.0 / 5.8 |
      | Knife fire rate (target ~2.5/s) | 2.4-2.6 / 2.6 | 2.6 / 2.6 | 1.4 / **2.8** |
      | 16-bot bandwidth | 2.6 / 2.7 Mbps | 5.7 / 5.8 Mbps | 6.4 / **12.5** Mbps |
      | CPU (16 bots) | ~4% of 1 core / 6% (container) | ~12% / 10% | ~22% / **24%** |
      Reverted to the shipped 60/60 after testing (both native and the Docker image) — 30Hz
      and 60Hz are both fully correct everywhere; 128Hz is now believed usable on the real
      (Linux) deployment target without the server-side timer fix originally thought needed.
