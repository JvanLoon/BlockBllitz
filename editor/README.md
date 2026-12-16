# BlockBlitz Map Editor

A standalone, in-browser tool for building BlockBlitz maps visually — place blocks, stairs,
weapon spawns and player spawns, then export a JSON map file the game server loads with no
code change or rebuild. Spec: [`docs/plans/map-editor.md`](../docs/plans/map-editor.md).

It is **not** served by the game server, not linked from the lobby, and excluded from the
Docker image (see `.dockerignore`).

## Running

From the repo root, with any static file server:

```
npx http-server editor -p 8090
```

then open <http://localhost:8090>. Opening `editor/index.html` directly (file://) also works
in most browsers, but a local server is recommended.

## Controls

| Action | How |
|---|---|
| Rotate camera | right-drag |
| Pan camera | middle-drag |
| Zoom | mouse wheel |
| Top-down orthographic view | `T` |
| Tools | `V` select · `B` block · `S` stairs · `W` weapon · `P` spawn · `X` delete |
| Grid snap toggle / size | `G` / dropdown in the top bar (0.25 / 0.5 / 1) |
| Nudge selected | arrow keys (one grid step) |
| Rotate selected | `R` (stairs cycle facing N→E→S→W; blocks swap w/d) |
| Toggle climbable on selected block | `C` — climbable blocks (brown) can be stood/walked on in game; solid grey blocks are cover you bump into |
| Disable neighbour edge-snapping while dragging | hold `Alt` during the drag |
| Duplicate | `Ctrl+D` |
| Delete | `Del` / `Backspace`, or the Delete tool |
| Undo / redo | `Ctrl+Z` / `Ctrl+Y` (or `Ctrl+Shift+Z`) |
| Save / open | `Ctrl+S` / `Ctrl+O`, or the top bar |

Resize via the properties panel on the right; drag selected objects with the left mouse
button. With snapping on, dragging a block/stair near another one also snaps flush to its
edges/centre (handy for lining up house walls) — hold `Alt` while dragging for plain grid
snapping.

## Map file format

Save opens a dialog where you set the **map name** (shown in the server browser) and the
**file name** — the JSON `id` is set from the file name, so they always match. The file
downloads as `<name>.json`; drop it into the server's `maps/` directory (env `MAPS_PATH`,
default `maps/`) and restart — it shows up in the create-lobby map dropdown automatically.
Note: "Towers & House" is a JSON map now (`maps/towers.json`), editable like any other;
only Classic is still hardcoded in C# (the public lobby needs it), so saving an editor map
with the id `classic` will be skipped by the server as a duplicate.
See `server/MapLoader.cs` for the exact schema and validation rules. The editor runs the same
checks live and lists warnings in the side panel (click a warning to select the offending
object). Saving still works with warnings.

Stairs are exported as a single `stairs` entry and expanded into climbable step boxes by the
server at load time (and by the editor's renderer for preview). Note: walking up stairs
smoothly without jumping (a `StepHeight` step-up) is a planned game change — see Phase 2 of
the plan; until then, stairs are climbable by jumping.

## Maps on disk

The left toolbar lists every `maps/*.json` from a running game server (fetched from
`GET /api/maps/raw`, CORS-enabled — the server address is configurable and remembered).
Click a map to open it; **↻ Refresh** re-reads the list. The server reads `maps/` at
startup, so after dropping a saved map into `maps/`, restart the server (or it won't see
the file yet) and hit Refresh. If no server is running, the list shows a hint — the
"Import built-in" buttons still work offline.

## Files

- `index.html` / `editor.css` / `editor.js` — the tool itself (Babylon.js from CDN, no build step)
- `builtinMaps.js` — Classic and Towers pre-exported as JSON, for "Import built-in"

`editor.js` deliberately duplicates a few visuals from `client/game.js` (materials, weapon
meshes) and the stair-expansion math from `server/MapLoader.cs`; the plan's Phase 3 calls for
factoring those into a shared `client/shared/mapRender.js` later. If you change one, change
all three.
