/* BlockBlitz map editor — standalone browser tool. See docs/plans/map-editor.md (Phase 3).
 *
 * No build step: plain HTML + JS with Babylon.js from the CDN, same as the game client.
 * Run from the repo root:  npx http-server editor -p 8090   (or open index.html directly)
 * It is NOT served by the game server and not in the Docker image.
 *
 * The map format (save/load JSON) matches server/MapLoader.cs exactly. The visuals
 * (colours, pickup pads, weapon meshes) mirror client/game.js, and expandStair() below
 * mirrors server/MapLoader.cs — the three are intentionally duplicated for now; the plan
 * calls for factoring them into client/shared/mapRender.js later. Change one, change all.
 */
"use strict";

// ------------------------------------------------------------------ state --

const VERSION = 1;
const UNDO_LIMIT = 60;

let map = blankMap();
let nextUid = 1;
let tool = "select";        // select | block | stairs | weapon | spawn | delete
let snapOn = true;
let snapStep = 0.5;
let selected = null;        // { type: "blocks"|"stairs"|"weapons"|"spawns", obj }
let undoStack = [];         // snapshots (serialized map JSON) taken BEFORE each change
let redoStack = [];
let issues = [];            // validation results, recomputed on every change
let propSnap = null;        // snapshot taken when a properties edit begins

const TOOL_KEY = { block: "blocks", stairs: "stairs", weapon: "weapons", spawn: "spawns" };
const WEAPONS = ["pistol", "smg", "rifle", "shotgun"];
const DIRS = ["N", "E", "S", "W"];
// Direction you walk to go UP, in map coordinates (N = -Z). Mirrored in MapLoader.cs.
const DIR_VEC = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] };

// Placement defaults (plan: block 2x2x2.5; stairs 2x4x1.8, 6 steps, facing N; pistol; spawn).
const DEFAULTS = {
  block: () => ({ w: 2, d: 2, h: 2.5, climbable: false }),
  stairs: () => ({ w: 2, length: 4, h: 1.8, steps: 6, dir: "N" }),
  weapon: () => ({ weapon: "pistol" }),
  spawn: () => ({}),
};

function blankMap() {
  return { id: "new-map", name: "New Map", version: VERSION, arenaHalf: 20,
           blocks: [], stairs: [], weapons: [], spawns: [] };
}

function uid(o) { if (o._uid == null) o._uid = nextUid++; return o._uid; }
const num = (v, dflt) => (typeof v === "number" && isFinite(v)) ? v : dflt;
const snapVal = (v) => snapOn ? Math.round(v / snapStep) * snapStep : v;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round3 = (v) => Math.round(v * 1000) / 1000;

// ------------------------------------------------------------ serialization --

// Stable key order + 2-space indent on save, so git diffs of map files stay readable.
// Strips editor-only fields (anything starting with "_").
function serialize(m) {
  return {
    id: m.id, name: m.name, version: VERSION, arenaHalf: round3(m.arenaHalf),
    blocks: m.blocks.map(b => ({ x: round3(b.x), z: round3(b.z), w: round3(b.w), d: round3(b.d), h: round3(b.h), climbable: !!b.climbable })),
    stairs: m.stairs.map(s => ({ x: round3(s.x), z: round3(s.z), w: round3(s.w), length: round3(s.length), h: round3(s.h), steps: s.steps, dir: s.dir })),
    weapons: m.weapons.map(w => ({ x: round3(w.x), z: round3(w.z), weapon: w.weapon })),
    spawns: m.spawns.map(p => ({ x: round3(p.x), z: round3(p.z) })),
  };
}

// ------------------------------------------------------- stair expansion --
// Mirrors server/MapLoader.cs ExpandStair: step i is h*(i+1)/steps tall and covers the
// footprint slice from step i to the top of the stair, all climbable.
function expandStair(s) {
  const [ux, uz] = DIR_VEC[s.dir] || DIR_VEC.N;
  const steps = clamp(Math.round(num(s.steps, 1)), 1, 64);
  const out = [];
  for (let i = 0; i < steps; i++) {
    const h = s.h * (i + 1) / steps;
    const near = -s.length / 2 + i * s.length / steps;   // along the climb axis from centre
    const far = s.length / 2;
    const mid = (near + far) / 2;
    const halfSpan = (far - near) / 2;
    out.push({
      x: s.x + ux * mid, z: s.z + uz * mid,
      hx: ux !== 0 ? halfSpan : s.w / 2,
      hz: uz !== 0 ? halfSpan : s.w / 2,
      h,
    });
  }
  return out;
}

// ------------------------------------------------------------- scene setup --

const canvas = document.getElementById("viewport");
const engine = new BABYLON.Engine(canvas, true, { stencil: true });
const scene = new BABYLON.Scene(engine);
scene.clearColor = new BABYLON.Color4(0.045, 0.055, 0.09, 1);

const hemi = new BABYLON.HemisphericLight("hemi", new BABYLON.Vector3(0.3, 1, 0.2), scene);
hemi.intensity = 0.85;
hemi.groundColor = new BABYLON.Color3(0.1, 0.1, 0.15);
const sun = new BABYLON.DirectionalLight("sun", new BABYLON.Vector3(-0.5, -1, -0.4), scene);
sun.intensity = 0.55;

const camera = new BABYLON.ArcRotateCamera("cam", -Math.PI * 0.75, Math.PI / 3.2, 55, BABYLON.Vector3.Zero(), scene);
camera.lowerRadiusLimit = 4;
camera.upperRadiusLimit = 500;
camera.panningSensibility = 0;   // we drive the camera ourselves (see pointer handlers)
camera.inputs.clear();           // no default Babylon mouse/touch input; tools own the left button

const highlight = new BABYLON.HighlightLayer("hl", scene);
highlight.innerGlow = false;

// ---- materials (colours copied from client/game.js) ----

function stdMat(name, diffuse, emissive, alpha) {
  const m = new BABYLON.StandardMaterial(name, scene);
  m.diffuseColor = BABYLON.Color3.FromArray(diffuse);
  m.emissiveColor = BABYLON.Color3.FromArray(emissive);
  if (alpha !== undefined) m.alpha = alpha;
  return m;
}
const coverMat = stdMat("coverMat", [0.22, 0.25, 0.32], [0.05, 0.06, 0.08]);
const climbMat = stdMat("climbMat", [0.55, 0.40, 0.22], [0.14, 0.10, 0.05]);
const wallMat  = stdMat("wallMat", [0.30, 0.35, 0.45], [0.08, 0.10, 0.14], 0.25);
const ghostMat = stdMat("ghostMat", [0.35, 0.85, 1.0], [0.15, 0.45, 0.6], 0.4);
const spawnMat = stdMat("spawnMat", [0.3, 0.95, 0.55], [0.1, 0.4, 0.2]);

// Weapon accents/copies of the game's low-poly weapon builders (from client/game.js).
const WEAPON_KINDS = ["knife", "pistol", "smg", "rifle", "shotgun"];
const WEAPON_ACCENTS = [
  [0.85, 0.85, 0.9], [0.4, 0.9, 1.0], [1.0, 0.85, 0.3], [1.0, 0.55, 0.2], [1.0, 0.3, 0.3],
];
const gunMat = stdMat("gunMat", [0.12, 0.13, 0.16], [0.04, 0.04, 0.05]);
const stockMat = stdMat("stockMat", [0.32, 0.20, 0.11], [0.08, 0.05, 0.03]);
const bladeMat = stdMat("bladeMat", [0.75, 0.78, 0.82], [0.15, 0.16, 0.18]);
const accentMats = WEAPON_ACCENTS.map((c, i) => {
  const m = new BABYLON.StandardMaterial("accent" + i, scene);
  m.diffuseColor = new BABYLON.Color3(...c).scale(0.6);
  m.emissiveColor = new BABYLON.Color3(...c).scale(0.5);
  return m;
});

function wbox(root, name, w, h, d, x, y, z, mat) {
  const b = BABYLON.MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, scene);
  b.parent = root; b.position.set(x, y, z); b.material = mat; b.isPickable = false;
  return b;
}
function wcyl(root, name, radius, len, x, y, z, mat) {
  const c = BABYLON.MeshBuilder.CreateCylinder(name, { diameter: radius * 2, height: len, tessellation: 8 }, scene);
  c.parent = root; c.position.set(x, y, z); c.rotation.x = Math.PI / 2;
  c.material = mat; c.isPickable = false;
  return c;
}

/** Builds one weapon's geometry as children of `root` (copy of client/game.js). */
function buildWeaponMesh(root, kind, weaponIdx) {
  const accent = accentMats[weaponIdx] || accentMats[0];
  switch (kind) {
    case "knife":
      wbox(root, "blade", 0.025, 0.03, 0.22, 0, 0.03, 0.15, bladeMat);
      wbox(root, "guard", 0.07, 0.02, 0.03, 0, 0.03, 0.03, gunMat);
      wbox(root, "handle", 0.03, 0.05, 0.12, 0, -0.01, -0.05, stockMat);
      break;
    case "pistol":
      wbox(root, "body", 0.09, 0.11, 0.24, 0, 0, 0.1, gunMat);
      wbox(root, "grip", 0.08, 0.16, 0.08, 0, -0.13, -0.02, gunMat);
      wbox(root, "tip", 0.09, 0.03, 0.03, 0, 0.045, 0.24, accent);
      break;
    case "smg":
      wbox(root, "body", 0.09, 0.12, 0.32, 0, 0, 0.05, gunMat);
      wcyl(root, "barrel", 0.018, 0.16, 0, 0.01, 0.28, gunMat);
      wbox(root, "mag", 0.05, 0.18, 0.06, 0, -0.14, 0.08, accent);
      wbox(root, "stock", 0.06, 0.08, 0.12, 0, 0, -0.18, gunMat);
      break;
    case "rifle":
      wbox(root, "body", 0.1, 0.12, 0.42, 0, 0, 0.08, gunMat);
      wcyl(root, "barrel", 0.022, 0.26, 0, 0.01, 0.36, gunMat);
      wbox(root, "mag", 0.06, 0.22, 0.07, 0, -0.16, 0.1, accent);
      wbox(root, "stock", 0.07, 0.1, 0.18, 0, 0, -0.24, gunMat);
      break;
    case "shotgun":
      wbox(root, "body", 0.11, 0.13, 0.3, 0, 0, 0.02, gunMat);
      wcyl(root, "barrel", 0.032, 0.32, 0, 0.02, 0.32, gunMat);
      wbox(root, "pump", 0.1, 0.09, 0.14, 0, -0.03, 0.22, accent);
      wbox(root, "stock", 0.09, 0.11, 0.24, 0, -0.24, stockMat);
      break;
  }
}

// ------------------------------------------------------------- arena build --

let groundMesh = null;
let wallMeshes = [];

function buildArena() {
  if (groundMesh) { groundMesh.dispose(); groundMesh = null; }
  for (const w of wallMeshes) w.dispose();
  wallMeshes = [];

  const half = map.arenaHalf;
  groundMesh = BABYLON.MeshBuilder.CreateGround("ground", { width: half * 2, height: half * 2 }, scene);
  if (BABYLON.GridMaterial) {
    const grid = new BABYLON.GridMaterial("grid", scene);
    grid.majorUnitFrequency = 5;
    grid.minorUnitVisibility = 0.35;
    grid.gridRatio = 1;
    grid.mainColor = new BABYLON.Color3(0.09, 0.11, 0.18);
    grid.lineColor = new BABYLON.Color3(0.25, 0.45, 0.7);
    groundMesh.material = grid;
  } else {
    groundMesh.material = stdMat("groundMat", [0.09, 0.11, 0.18], [0.02, 0.03, 0.05]);
  }
  groundMesh.isPickable = false;

  // Arena boundary: four thin translucent walls so the extent is obvious.
  const T = 0.3, H = 2;
  const sides = [
    { w: half * 2 + T * 2, d: T, x: 0, z: -half - T / 2 },
    { w: half * 2 + T * 2, d: T, x: 0, z: half + T / 2 },
    { w: T, d: half * 2, x: -half - T / 2, z: 0 },
    { w: T, d: half * 2, x: half + T / 2, z: 0 },
  ];
  for (const s of sides) {
    const wall = BABYLON.MeshBuilder.CreateBox("wall", { width: s.w, depth: s.d, height: H }, scene);
    wall.position.set(s.x, H / 2, s.z);
    wall.material = wallMat;
    wall.isPickable = false;
    wallMeshes.push(wall);
  }
}

// --------------------------------------------------------- object rendering --

let objectMeshes = [];            // every pickable mesh belonging to map objects
const meshesByUid = new Map();    // obj._uid -> meshes
let iconNodes = [];               // floating weapon icons (slowly spinning)

function clearObjectMeshes() {
  for (const m of objectMeshes) m.dispose();
  objectMeshes = [];
  meshesByUid.clear();
  for (const n of iconNodes) n.dispose();
  iconNodes = [];
}

function track(mesh, type, obj) {
  mesh.metadata = { type, obj };
  mesh.isPickable = true;
  objectMeshes.push(mesh);
  const u = uid(obj);
  if (!meshesByUid.has(u)) meshesByUid.set(u, []);
  meshesByUid.get(u).push(mesh);
  return mesh;
}

function buildWeaponVisual(w) {
  const idx = Math.max(1, WEAPONS.indexOf(w.weapon) + 1); // 1..4 (knife 0 is never a pickup)
  const accent = new BABYLON.Color3(...WEAPON_ACCENTS[idx]);

  const disc = BABYLON.MeshBuilder.CreateCylinder("pad", { diameter: 1.3, height: 0.04, tessellation: 24 }, scene);
  disc.position.set(w.x, 0.03, w.z);
  const dm = new BABYLON.StandardMaterial("padmat", scene);
  dm.diffuseColor = accent.scale(0.5);
  dm.emissiveColor = accent.scale(0.6);
  dm.alpha = 0.85;
  disc.material = dm;
  track(disc, "weapons", w);

  const icon = new BABYLON.TransformNode("padicon", scene);
  icon.position.set(w.x, 0.55, w.z);
  buildWeaponMesh(icon, WEAPON_KINDS[idx], idx);
  for (const m of icon.getChildMeshes()) {
    m.isPickable = true;
    track(m, "weapons", w);
  }
  iconNodes.push(icon);
}

function buildSpawnVisual(p) {
  const cap = BABYLON.MeshBuilder.CreateCapsule("spawn", { radius: 0.28, height: 1.1 }, scene);
  cap.position.set(p.x, 0.55, p.z);
  cap.material = spawnMat;
  track(cap, "spawns", p);
}

function rebuildObjects() {
  clearObjectMeshes();
  for (const b of map.blocks) {
    const box = BABYLON.MeshBuilder.CreateBox("block", { width: b.w, depth: b.d, height: b.h }, scene);
    box.position.set(b.x, b.h / 2, b.z);
    box.material = b.climbable ? climbMat : coverMat;
    track(box, "blocks", b);
  }
  for (const s of map.stairs) {
    for (const st of expandStair(s)) {
      const box = BABYLON.MeshBuilder.CreateBox("step", { width: st.hx * 2, depth: st.hz * 2, height: st.h }, scene);
      box.position.set(st.x, st.h / 2, st.z);
      box.material = climbMat;   // stairs expand to climbable boxes in-game too
      track(box, "stairs", s);
    }
  }
  for (const w of map.weapons) buildWeaponVisual(w);
  for (const p of map.spawns) buildSpawnVisual(p);
  refreshHighlight();
}

function moveObjectMeshes(obj, dx, dz) {
  for (const m of meshesByUid.get(uid(obj)) || []) {
    m.position.x += dx;
    m.position.z += dz;
  }
}

// -------------------------------------------------------------- selection --

let highlighted = [];

function refreshHighlight() {
  for (const m of highlighted) highlight.removeMesh(m);
  highlighted = [];
  if (!selected) return;
  for (const m of meshesByUid.get(uid(selected.obj)) || []) {
    highlight.addMesh(m, new BABYLON.Color3(1.0, 0.85, 0.2));
    highlighted.push(m);
  }
}

function select(hit) {
  selected = hit;
  refreshHighlight();
  refreshProps();
}

function pickObject(cx, cy) {
  const rect = canvas.getBoundingClientRect();
  const pick = scene.pick(cx - rect.left, cy - rect.top,
    m => m.isPickable && m.metadata && m.metadata.obj);
  return pick && pick.hit ? { type: pick.pickedMesh.metadata.type, obj: pick.pickedMesh.metadata.obj } : null;
}

// ------------------------------------------------------- ground ray picking --

function groundPoint(cx, cy) {
  const rect = canvas.getBoundingClientRect();
  const ray = scene.createPickingRay(cx - rect.left, cy - rect.top, BABYLON.Matrix.Identity(), camera);
  if (Math.abs(ray.direction.y) < 1e-8) return null;
  const t = -ray.origin.y / ray.direction.y;
  if (!(t > 0)) return null;
  return { x: ray.origin.x + ray.direction.x * t, z: ray.origin.z + ray.direction.z * t };
}

// ------------------------------------------------------------------ ghost --

let ghostMeshes = [];
let ghostRoot = null;

function clearGhost() {
  for (const m of ghostMeshes) m.dispose();
  ghostMeshes = [];
  if (ghostRoot) { ghostRoot.dispose(); ghostRoot = null; }
}

function buildGhost() {
  clearGhost();
  if (!TOOL_KEY[tool]) return;
  ghostRoot = new BABYLON.TransformNode("ghost", scene);
  const add = (m) => { m.parent = ghostRoot; m.material = ghostMat; m.isPickable = false; ghostMeshes.push(m); };

  if (tool === "block") {
    const dft = DEFAULTS.block();
    add(BABYLON.MeshBuilder.CreateBox("g", { width: dft.w, depth: dft.d, height: dft.h }, scene));
    ghostMeshes[0].position.y = dft.h / 2;
  } else if (tool === "stairs") {
    for (const st of expandStair({ ...DEFAULTS.stairs(), x: 0, z: 0 })) {
      const b = BABYLON.MeshBuilder.CreateBox("g", { width: st.hx * 2, depth: st.hz * 2, height: st.h }, scene);
      b.position.set(st.x, st.h / 2, st.z);
      add(b);
    }
  } else if (tool === "weapon") {
    const disc = BABYLON.MeshBuilder.CreateCylinder("g", { diameter: 1.3, height: 0.04, tessellation: 24 }, scene);
    disc.position.y = 0.03;
    add(disc);
  } else if (tool === "spawn") {
    const cap = BABYLON.MeshBuilder.CreateCapsule("g", { radius: 0.28, height: 1.1 }, scene);
    cap.position.y = 0.55;
    add(cap);
  }
  ghostRoot.setEnabled(false);
}

function updateGhost(cx, cy) {
  if (!ghostRoot) return;
  const pt = (TOOL_KEY[tool] && !drag) ? groundPoint(cx, cy) : null;
  if (!pt) { ghostRoot.setEnabled(false); return; }
  ghostRoot.setEnabled(true);
  ghostRoot.position.set(snapVal(pt.x), 0, snapVal(pt.z));
}

// --------------------------------------------------- neighbour edge snapping --
//
// While dragging blocks/stairs with snap on, the edges (and centres) of nearby objects also
// act as snap targets, so walls line up flush when building little houses. Hold Alt while
// dragging to bypass this for that drag (plain grid snap only).

const EDGE_SNAP_DIST = 0.6;

function extentsOf(type, o) {
  if (type === "blocks") return { hx: o.w / 2, hz: o.d / 2 };
  if (type === "stairs") return stairHalfExtents(o);
  return null;
}

function snapWithEdges(type, obj, px, pz) {
  let x = snapVal(px), z = snapVal(pz);
  if (!snapOn) return { x, z };
  const me = extentsOf(type, obj);
  if (!me) return { x, z };
  const others = [];
  for (const o of map.blocks) if (o !== obj) others.push({ o, e: extentsOf("blocks", o) });
  for (const o of map.stairs) if (o !== obj) others.push({ o, e: extentsOf("stairs", o) });
  let bestX = x, bestXD = EDGE_SNAP_DIST;
  let bestZ = z, bestZD = EDGE_SNAP_DIST;
  for (const { o, e } of others) {
    // Align my left/right edge (x) or front/back edge (z) to their edges or centre.
    for (const c of [o.x - e.hx, o.x, o.x + e.hx]) {
      for (const cand of [c + me.hx, c - me.hx]) {
        const d = Math.abs(cand - x);
        if (d > 0 && d < bestXD) { bestXD = d; bestX = cand; }
      }
    }
    for (const c of [o.z - e.hz, o.z, o.z + e.hz]) {
      for (const cand of [c + me.hz, c - me.hz]) {
        const d = Math.abs(cand - z);
        if (d > 0 && d < bestZD) { bestZD = d; bestZ = cand; }
      }
    }
  }
  return { x: bestX, z: bestZ };
}

// ----------------------------------------------------- place / edit actions --

function pushUndo(snap) {
  undoStack.push(snap);
  if (undoStack.length > UNDO_LIMIT) undoStack.shift();
  redoStack.length = 0;
}

function placeAt(t, pt) {
  pushUndo(serialize(map));
  const obj = { x: snapVal(pt.x), z: snapVal(pt.z), ...DEFAULTS[t]() };
  uid(obj);
  map[TOOL_KEY[t]].push(obj);
  select({ type: TOOL_KEY[t], obj });
  rebuildObjects();
  changed();
}

function deleteObject(hit) {
  pushUndo(serialize(map));
  const list = map[hit.type];
  const i = list.indexOf(hit.obj);
  if (i >= 0) list.splice(i, 1);
  if (selected && selected.obj === hit.obj) select(null);
  rebuildObjects();
  changed();
}

function deleteSelected() { if (selected) deleteObject(selected); }

// Toggle climbable on the selected block (hotkey C). Climbable = brown, and in-game you
// can stand/walk on top of it; solid grey blocks are pure cover you bump into.
function toggleClimbable() {
  if (!selected || selected.type !== "blocks") return;
  pushUndo(serialize(map));
  selected.obj.climbable = !selected.obj.climbable;
  rebuildObjects();
  refreshProps();
  changed();
}

function duplicateSelected() {
  if (!selected) return;
  pushUndo(serialize(map));
  const copy = { ...selected.obj };
  delete copy._uid;
  uid(copy);
  copy.x = round3(copy.x + Math.max(snapStep * 2, 1));
  map[selected.type].push(copy);
  select({ type: selected.type, obj: copy });
  rebuildObjects();
  changed();
}

function rotateSelected() {
  if (!selected) return;
  const o = selected.obj;
  if (selected.type === "stairs") {
    pushUndo(serialize(map));
    o.dir = DIRS[(DIRS.indexOf(o.dir) + 1) % DIRS.length];
  } else if (selected.type === "blocks") {
    pushUndo(serialize(map));
    const t = o.w; o.w = o.d; o.d = t;
  } else return;
  rebuildObjects();
  refreshProps();
  changed();
}

function nudge(dx, dz) {
  if (!selected) return;
  pushUndo(serialize(map));
  selected.obj.x = round3(selected.obj.x + dx * snapStep);
  selected.obj.z = round3(selected.obj.z + dz * snapStep);
  rebuildObjects();
  changed();
}

function undo() {
  if (!undoStack.length) return;
  redoStack.push(serialize(map));
  loadMapData(undoStack.pop(), /*keepHistory*/ true);
}

function redo() {
  if (!redoStack.length) return;
  undoStack.push(serialize(map));
  loadMapData(redoStack.pop(), /*keepHistory*/ true);
}

function changed() { runValidation(); }

// --------------------------------------------------------------- undo/redo --
// Snapshots are plain serialized JSON — simple and robust at map-editor scale.

function loadMapData(data, keepHistory = false) {
  map = {
    id: String(data.id ?? "new-map"),
    name: String(data.name ?? "Untitled"),
    version: VERSION,
    arenaHalf: clamp(num(data.arenaHalf, 20), 1, 500),
    blocks: (Array.isArray(data.blocks) ? data.blocks : []).map(b => ({
      x: num(b.x, 0), z: num(b.z, 0), w: Math.max(0.05, num(b.w, 2)), d: Math.max(0.05, num(b.d, 2)),
      h: Math.max(0.05, num(b.h, 2.5)), climbable: !!b.climbable })),
    stairs: (Array.isArray(data.stairs) ? data.stairs : []).map(s => ({
      x: num(s.x, 0), z: num(s.z, 0), w: Math.max(0.05, num(s.w, 2)), length: Math.max(0.05, num(s.length, 4)),
      h: Math.max(0.05, num(s.h, 1.8)), steps: clamp(Math.round(num(s.steps, 6)), 1, 64),
      dir: DIRS.includes(s.dir) ? s.dir : "N" })),
    weapons: (Array.isArray(data.weapons) ? data.weapons : []).map(w => ({
      x: num(w.x, 0), z: num(w.z, 0), weapon: WEAPONS.includes(w.weapon) ? w.weapon : "pistol" })),
    spawns: (Array.isArray(data.spawns) ? data.spawns : []).map(p => ({ x: num(p.x, 0), z: num(p.z, 0) })),
  };
  for (const list of [map.blocks, map.stairs, map.weapons, map.spawns]) for (const o of list) uid(o);
  nextUid = Math.max(nextUid, ...[map.blocks, map.stairs, map.weapons, map.spawns].flat().map(o => o._uid + 1), 1);
  selected = null;
  if (!keepHistory) { undoStack = []; redoStack = []; }
  propSnap = null;
  buildArena();
  rebuildObjects();
  syncMapSettings();
  refreshProps();
  runValidation();
}

// ------------------------------------------------------------- validation --
// Same rules as the server's MapLoader (plus overlap / spawn-in-block / steepness
// warnings from the plan). Saving still works with warnings.

// Footprint half-extents of a stair, honouring its climb direction (the length runs
// along the axis you walk up: N/S = Z, E/W = X).
function stairHalfExtents(s) {
  const [ux, uz] = DIR_VEC[s.dir] || DIR_VEC.N;
  return { hx: ux !== 0 ? s.length / 2 : s.w / 2, hz: uz !== 0 ? s.length / 2 : s.w / 2 };
}

function validate(m) {
  const out = [];
  const add = (msg, type, obj) => out.push({ msg, type: type || null, obj: obj || null });

  if (!m.id || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(m.id)) add("Map id must start with a letter/digit and contain only letters, digits, '-' or '_'.");
  if (!(m.arenaHalf >= 10 && m.arenaHalf <= 150)) add(`arenaHalf must be between 10 and 150 (got ${m.arenaHalf}).`);
  if (m.spawns.length < 2) add(`Need at least 2 player spawns (got ${m.spawns.length}).`);
  if (m.blocks.length > 500) add(`Too many blocks (${m.blocks.length} > 500).`);
  if (m.stairs.length > 100) add(`Too many stairs (${m.stairs.length} > 100).`);
  if (m.weapons.length > 8) add(`Too many weapon spawns (${m.weapons.length} > 8) — the pickup bitmask is one byte.`);

  const half = m.arenaHalf;
  const EPS = 0.01;
  const boxes = []; // {type, obj, x, z, hx, hz, label}

  m.blocks.forEach((b, i) => {
    const label = `block ${i + 1}`;
    if (b.w <= 0 || b.d <= 0 || b.h <= 0) { add(`${label}: sizes must be positive.`, "blocks", b); return; }
    if (Math.abs(b.x) + b.w / 2 > half + EPS || Math.abs(b.z) + b.d / 2 > half + EPS)
      add(`${label} is outside the arena.`, "blocks", b);
    boxes.push({ type: "blocks", obj: b, x: b.x, z: b.z, hx: b.w / 2, hz: b.d / 2, label });
  });

  m.stairs.forEach((s, i) => {
    const label = `stair ${i + 1}`;
    if (s.w <= 0 || s.length <= 0 || s.h <= 0) { add(`${label}: sizes must be positive.`, "stairs", s); return; }
    const sh = stairHalfExtents(s);
    if (Math.abs(s.x) + sh.hx > half + EPS || Math.abs(s.z) + sh.hz > half + EPS)
      add(`${label} is outside the arena.`, "stairs", s);
    if (s.h / s.steps > 0.4)
      add(`${label} is too steep to walk (${s.h}/${s.steps} = ${(s.h / s.steps).toFixed(2)} > 0.4 step height) — you'd have to jump each step.`, "stairs", s);
    boxes.push({ type: "stairs", obj: s, x: s.x, z: s.z, hx: sh.hx, hz: sh.hz, label });
  });

  // Object-vs-object overlap (blocks and stairs footprints; touching edges are fine).
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      const ox = (a.hx + b.hx) - Math.abs(a.x - b.x);
      const oz = (a.hz + b.hz) - Math.abs(a.z - b.z);
      if (ox > EPS && oz > EPS) add(`${a.label} overlaps ${b.label}.`, a.type, a.obj);
    }
  }

  // Weapon spawns / player spawns must not sit inside a block or stair.
  const pointChecks = [
    ...m.weapons.map(w => ({ label: "weapon spawn", type: "weapons", obj: w })),
    ...m.spawns.map(p => ({ label: "player spawn", type: "spawns", obj: p })),
  ];
  for (const pc of pointChecks) {
    if (Math.abs(pc.obj.x) > half + EPS || Math.abs(pc.obj.z) > half + EPS)
      add(`${pc.label} at (${round3(pc.obj.x)}, ${round3(pc.obj.z)}) is outside the arena.`, pc.type, pc.obj);
    for (const b of boxes) {
      if (Math.abs(pc.obj.x - b.x) < b.hx - 0.05 && Math.abs(pc.obj.z - b.z) < b.hz - 0.05) {
        add(`${pc.label} at (${round3(pc.obj.x)}, ${round3(pc.obj.z)}) is inside ${b.label}.`, pc.type, pc.obj);
        break;
      }
    }
  }

  return out;
}

function runValidation() {
  issues = validate(map);
  const list = document.getElementById("warnings");
  const status = document.getElementById("validate-status");
  const count = document.getElementById("warn-count");
  list.innerHTML = "";
  if (!issues.length) {
    list.innerHTML = '<li class="empty">—</li>';
    status.textContent = "✓ no issues";
    status.className = "ok";
    count.textContent = "";
    return;
  }
  status.textContent = `⚠ ${issues.length} issue${issues.length > 1 ? "s" : ""}`;
  status.className = "warn";
  count.textContent = `(${issues.length})`;
  for (const it of issues) {
    const li = document.createElement("li");
    li.textContent = it.msg;
    li.title = it.obj ? "Click to select the offending object" : "";
    li.addEventListener("click", () => {
      if (!it.obj) return;
      select({ type: it.type, obj: it.obj });
      camera.setTarget(new BABYLON.Vector3(it.obj.x, 0, it.obj.z));
    });
    list.appendChild(li);
  }
}

// ----------------------------------------------------------- save / open --

// Save dialog: set the display name AND the file name before downloading, so the file
// name always matches the JSON id (the id is derived from the file name). Saves still go
// to the user's Downloads folder — drop the file into the server's maps/ directory.
const saveModal = document.getElementById("save-modal");
const saveNameEl = document.getElementById("save-name");
const saveFileEl = document.getElementById("save-file");

function saveMap() { openSaveDialog(); }

function openSaveDialog() {
  runValidation();
  saveNameEl.value = map.name;
  saveFileEl.value = `${map.id || "map"}.json`;
  const el = document.getElementById("save-issues");
  if (issues.length) {
    el.textContent = `⚠ ${issues.length} validation issue(s) — you can still save.`;
    el.className = "warn";
  } else {
    el.textContent = "✓ no validation issues";
    el.className = "ok";
  }
  saveModal.classList.remove("hidden");
  saveNameEl.focus();
  saveNameEl.select();
}

function closeSaveDialog() { saveModal.classList.add("hidden"); }

function confirmSave() {
  const name = saveNameEl.value.trim() || "Untitled";
  let file = saveFileEl.value.trim();
  if (!file) file = "map.json";
  if (!/\.json$/i.test(file)) file += ".json";
  const id = file.replace(/\.json$/i, "").toLowerCase()
                 .replace(/[^a-z0-9_-]+/g, "-").replace(/^[-_]+|[-_]+$/g, "") || "map";
  map.name = name;
  map.id = id;
  syncMapSettings();

  const data = JSON.stringify(serialize(map), null, 2) + "\n";
  const blob = new Blob([data], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${id}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  closeSaveDialog();
  runValidation();
}

document.getElementById("save-cancel").addEventListener("click", closeSaveDialog);
document.getElementById("save-confirm").addEventListener("click", confirmSave);
for (const inp of [saveNameEl, saveFileEl]) {
  inp.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); confirmSave(); } });
}
saveModal.addEventListener("pointerdown", e => { if (e.target === saveModal) closeSaveDialog(); });

const fileOpen = document.getElementById("file-open");
fileOpen.addEventListener("change", () => {
  const f = fileOpen.files && fileOpen.files[0];
  fileOpen.value = "";
  if (!f) return;
  const reader = new FileReader();
  reader.onload = () => {
    let data;
    try { data = JSON.parse(String(reader.result)); }
    catch (err) { alert(`Could not parse ${f.name}: ${err.message}`); return; }
    if (typeof data !== "object" || data === null) { alert(`${f.name} is not a map file.`); return; }
    if (undoStack.length && !confirm("Discard the current map (and its undo history)?")) return;
    loadMapData(data);
  };
  reader.readAsText(f);
});

// ------------------------------------------------------------- UI wiring --

function setTool(t) {
  tool = t;
  for (const b of document.querySelectorAll("#toolbar .tool")) b.classList.toggle("active", b.dataset.tool === t);
  document.getElementById("status-tool").textContent = "Tool: " + t.charAt(0).toUpperCase() + t.slice(1);
  canvas.style.cursor = t === "select" ? "default" : t === "delete" ? "not-allowed" : "crosshair";
  buildGhost();
}

for (const b of document.querySelectorAll("#toolbar .tool")) {
  b.addEventListener("click", () => setTool(b.dataset.tool));
}

document.getElementById("btn-new").addEventListener("click", () => {
  if (undoStack.length && !confirm("Start a new map? Unsaved changes are lost.")) return;
  loadMapData(blankMap());
});
document.getElementById("btn-open").addEventListener("click", () => fileOpen.click());
document.getElementById("btn-save").addEventListener("click", saveMap);
document.getElementById("btn-undo").addEventListener("click", undo);
document.getElementById("btn-redo").addEventListener("click", redo);
document.getElementById("btn-validate").addEventListener("click", () => { runValidation(); });
document.getElementById("btn-import-classic").addEventListener("click", () => importBuiltin("classic"));
document.getElementById("btn-import-towers").addEventListener("click", () => importBuiltin("towers"));

document.getElementById("validate-status").addEventListener("click", () => {
  if (issues.length) { const it = issues[0]; if (it.obj) select({ type: it.type, obj: it.obj }); }
});

function importBuiltin(key) {
  const src = window.BUILTIN_MAPS && window.BUILTIN_MAPS[key];
  if (!src) { alert("Built-in map data missing (editor/builtinMaps.js)."); return; }
  if (undoStack.length && !confirm(`Replace the current map with the built-in "${src.name}"?`)) return;
  loadMapData(JSON.parse(JSON.stringify(src)));
}

// ---- "Maps on disk": list the raw map JSON from a running game server ----
//
// The editor can't read the disk directly, so it asks the game server (which owns
// MAPS_PATH) for every maps/*.json via GET /api/maps/raw (CORS-enabled). After saving a
// map into maps/, restart the server (so MapLoader picks it up) and hit Refresh — it
// shows up in this list and can be opened like any other map.

const SERVER_URL_KEY = "bb-editor-server-url";
const serverUrlEl = document.getElementById("server-url");
const serverMapsEl = document.getElementById("server-maps");
serverUrlEl.value = localStorage.getItem(SERVER_URL_KEY) || "http://localhost:8080";

async function loadServerMaps() {
  const url = serverUrlEl.value.trim().replace(/\/+$/, "");
  localStorage.setItem(SERVER_URL_KEY, url);
  serverMapsEl.innerHTML = '<div class="empty">Loading…</div>';
  let list;
  try {
    const res = await fetch(`${url}/api/maps/raw`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    list = await res.json();
    if (!Array.isArray(list)) throw new Error("unexpected response");
  } catch (err) {
    serverMapsEl.innerHTML = "";
    const msg = document.createElement("div");
    msg.className = "empty";
    msg.textContent = `Server unreachable (${err.message}). Start it (dotnet run in server/) and hit Refresh.`;
    serverMapsEl.appendChild(msg);
    return;
  }
  serverMapsEl.innerHTML = "";
  if (!list.length) {
    serverMapsEl.innerHTML = '<div class="empty">No map files on the server.</div>';
    return;
  }
  for (const m of list) {
    const btn = document.createElement("button");
    const b = document.createElement("b");
    b.textContent = m.name || m.id || "Untitled";
    const s = document.createElement("small");
    const count = (Array.isArray(m.blocks) ? m.blocks.length : 0) + (Array.isArray(m.stairs) ? m.stairs.length : 0);
    s.textContent = `${m.id || "?"} · ${count} blocks/stairs`;
    btn.append(b, s);
    btn.title = "Open this map in the editor";
    btn.addEventListener("click", () => {
      if (undoStack.length && !confirm(`Open "${m.name || m.id}"? Unsaved changes to the current map are lost.`)) return;
      loadMapData(JSON.parse(JSON.stringify(m)));
    });
    serverMapsEl.appendChild(btn);
  }
}

document.getElementById("btn-refresh-maps").addEventListener("click", loadServerMaps);
serverUrlEl.addEventListener("keydown", e => { if (e.key === "Enter") loadServerMaps(); });

const chkSnap = document.getElementById("chk-snap");
const selSnapStep = document.getElementById("sel-snapstep");
chkSnap.addEventListener("change", () => { snapOn = chkSnap.checked; updateSnapStatus(); });
selSnapStep.addEventListener("change", () => { snapStep = parseFloat(selSnapStep.value); updateSnapStatus(); });
function updateSnapStatus() {
  document.getElementById("status-snap").textContent = snapOn ? `Snap: ${snapStep}` : "Snap: off";
}

// ---- map settings panel ----

const mapSettingsEl = document.getElementById("map-settings");
let mapSettingInputs = {};

function buildMapSettings() {
  mapSettingsEl.innerHTML = "";
  mapSettingInputs = {};
  const mk = (label, tag, apply) => {
    const row = document.createElement("label");
    row.className = "prop";
    const span = document.createElement("span");
    span.textContent = label;
    const inp = document.createElement(tag);
    inp.addEventListener("input", () => apply(inp));
    row.append(span, inp);
    mapSettingsEl.appendChild(row);
    return inp;
  };
  mapSettingInputs.id = mk("id", "input", inp => { map.id = inp.value.trim(); runValidation(); });
  mapSettingInputs.name = mk("name", "input", inp => { map.name = inp.value; });
  mapSettingInputs.arenaHalf = mk("arena half", "input", inp => {
    const v = parseFloat(inp.value);
    if (isFinite(v) && v > 0) { map.arenaHalf = clamp(v, 1, 500); buildArena(); runValidation(); }
  });
  mapSettingInputs.arenaHalf.type = "number";
  mapSettingInputs.arenaHalf.step = "1";
  syncMapSettings();
}

function syncMapSettings() {
  mapSettingInputs.id.value = map.id;
  mapSettingInputs.name.value = map.name;
  mapSettingInputs.arenaHalf.value = map.arenaHalf;
}

// ---- properties panel ----

const propsEl = document.getElementById("props");

function addPropRow(parent, labelText, control) {
  const row = document.createElement("label");
  row.className = "prop";
  const span = document.createElement("span");
  span.textContent = labelText;
  row.append(span, control);
  parent.appendChild(row);
  return control;
}

// Number input with undo-snapshot on focus, commit on change.
function numInput(value, step, onValue) {
  const inp = document.createElement("input");
  inp.type = "number";
  inp.step = String(step);
  inp.value = round3(value);
  inp.addEventListener("focus", () => { if (propSnap === null) propSnap = serialize(map); });
  inp.addEventListener("input", () => {
    const v = parseFloat(inp.value);
    if (!isFinite(v)) return;
    onValue(v);
    rebuildObjects();
    runValidation();
  });
  inp.addEventListener("change", () => {
    if (propSnap !== null) { pushUndo(propSnap); propSnap = null; }
  });
  return inp;
}

function selectInput(options, value, onValue) {
  const sel = document.createElement("select");
  for (const o of options) {
    const opt = document.createElement("option");
    opt.value = o; opt.textContent = o;
    sel.appendChild(opt);
  }
  sel.value = value;
  sel.addEventListener("focus", () => { if (propSnap === null) propSnap = serialize(map); });
  sel.addEventListener("change", () => {
    onValue(sel.value);
    if (propSnap !== null) { pushUndo(propSnap); propSnap = null; }
    rebuildObjects();
    runValidation();
  });
  return sel;
}

function checkboxInput(value, onValue) {
  const inp = document.createElement("input");
  inp.type = "checkbox";
  inp.checked = !!value;
  inp.addEventListener("focus", () => { if (propSnap === null) propSnap = serialize(map); });
  inp.addEventListener("change", () => {
    onValue(inp.checked);
    if (propSnap !== null) { pushUndo(propSnap); propSnap = null; }
    rebuildObjects();
    runValidation();
  });
  return inp;
}

function refreshProps() {
  propsEl.innerHTML = "";
  if (!selected) {
    propsEl.innerHTML = '<div class="empty">Nothing selected</div>';
    return;
  }
  const { type, obj } = selected;
  const edit = (fn) => { fn(obj); rebuildObjects(); runValidation(); };

  const head = document.createElement("div");
  head.className = "empty";
  const idx = map[type].indexOf(obj) + 1;
  head.textContent = `${type.replace(/s$/, "")} #${idx}`;
  propsEl.appendChild(head);

  addPropRow(propsEl, "x", numInput(obj.x, snapStep, v => edit(o => o.x = round3(v))));
  addPropRow(propsEl, "z", numInput(obj.z, snapStep, v => edit(o => o.z = round3(v))));

  if (type === "blocks") {
    addPropRow(propsEl, "width (w)", numInput(obj.w, 0.5, v => edit(o => o.w = Math.max(0.05, v))));
    addPropRow(propsEl, "depth (d)", numInput(obj.d, 0.5, v => edit(o => o.d = Math.max(0.05, v))));
    addPropRow(propsEl, "height (h)", numInput(obj.h, 0.5, v => edit(o => o.h = Math.max(0.05, v))));
    addPropRow(propsEl, "climbable", checkboxInput(obj.climbable, v => edit(o => o.climbable = v)));
  } else if (type === "stairs") {
    addPropRow(propsEl, "width (w)", numInput(obj.w, 0.5, v => edit(o => o.w = Math.max(0.05, v))));
    addPropRow(propsEl, "length", numInput(obj.length, 0.5, v => edit(o => o.length = Math.max(0.05, v))));
    addPropRow(propsEl, "height (h)", numInput(obj.h, 0.1, v => edit(o => o.h = Math.max(0.05, v))));
    addPropRow(propsEl, "steps", numInput(obj.steps, 1, v => edit(o => o.steps = clamp(Math.round(v), 1, 64))));
    addPropRow(propsEl, "dir (up)", selectInput(DIRS, obj.dir, v => edit(o => o.dir = v)));
  } else if (type === "weapons") {
    addPropRow(propsEl, "weapon", selectInput(WEAPONS, obj.weapon, v => edit(o => o.weapon = v)));
  }

  const del = document.createElement("button");
  del.textContent = "Delete (Del)";
  del.className = "danger";
  del.style.marginTop = "8px";
  del.addEventListener("click", deleteSelected);
  propsEl.appendChild(del);
}

// Refresh property values without rebuilding DOM (used while dragging).
function refreshPropsValues() {
  if (!selected) return;
  const inputs = propsEl.querySelectorAll('input[type="number"]');
  // x, z are always the first two numeric inputs.
  if (inputs[0]) inputs[0].value = round3(selected.obj.x);
  if (inputs[1]) inputs[1].value = round3(selected.obj.z);
}

// ----------------------------------------------------------- camera control --
// Right-drag rotates, middle-drag pans, wheel zooms, T toggles top-down ortho.
// The left button belongs to the tools, so Babylon's own camera input is disabled.

let ptrDown = false, ptrButton = -1, ptrMoved = false;
let ptrStart = { x: 0, y: 0 };
let ptrLast = { x: 0, y: 0 };
let drag = null;           // { type, obj, snapshot, active }
let pendingEmptyClick = false;
let topDown = false;
let savedCam = null;

function panCamera(dx, dy) {
  const speed = camera.radius * 0.0018;
  const target = camera.target;
  const fwd = target.subtract(camera.position);
  fwd.y = 0;
  if (fwd.lengthSquared() < 1e-9) return;
  fwd.normalize();
  const right = BABYLON.Vector3.Cross(BABYLON.Axis.Y, fwd);
  const nt = target.subtract(right.scale(dx * speed)).add(fwd.scale(dy * speed));
  camera.setTarget(nt);
}

function updateOrtho() {
  const aspect = engine.getRenderWidth() / Math.max(1, engine.getRenderHeight());
  const s = camera.radius * 0.55;
  camera.orthoLeft = -s * aspect;
  camera.orthoRight = s * aspect;
  camera.orthoTop = s;
  camera.orthoBottom = -s;
}

function toggleTopDown() {
  topDown = !topDown;
  if (topDown) {
    savedCam = { alpha: camera.alpha, beta: camera.beta, radius: camera.radius };
    camera.mode = BABYLON.Camera.ORTHOGRAPHIC_CAMERA;
    camera.alpha = -Math.PI / 2;
    camera.beta = 0.001;
    updateOrtho();
  } else {
    camera.mode = BABYLON.Camera.PERSPECTIVE_CAMERA;
    if (savedCam) { camera.alpha = savedCam.alpha; camera.beta = savedCam.beta; camera.radius = savedCam.radius; }
  }
}

canvas.addEventListener("contextmenu", e => e.preventDefault());
// Middle-drag pans; suppress the browser's middle-click autoscroll.
canvas.addEventListener("mousedown", e => { if (e.button === 1) e.preventDefault(); });

canvas.addEventListener("pointerdown", e => {
  canvas.setPointerCapture(e.pointerId);
  ptrDown = true;
  ptrButton = e.button;
  ptrMoved = false;
  ptrStart = { x: e.clientX, y: e.clientY };
  ptrLast = { x: e.clientX, y: e.clientY };

  if (e.button !== 0) return;
  if (tool === "delete") {
    const hit = pickObject(e.clientX, e.clientY);
    if (hit) deleteObject(hit);
  } else if (TOOL_KEY[tool]) {
    const pt = groundPoint(e.clientX, e.clientY);
    if (pt) placeAt(tool, pt);
  } else { // select
    const hit = pickObject(e.clientX, e.clientY);
    if (hit) {
      select(hit);
      drag = { type: hit.type, obj: hit.obj, snapshot: serialize(map), active: false };
    } else {
      pendingEmptyClick = true;
    }
  }
});

canvas.addEventListener("pointermove", e => {
  const pt = groundPoint(e.clientX, e.clientY);
  document.getElementById("status-coords").textContent = pt
    ? `x: ${round3(pt.x)}  z: ${round3(pt.z)}`
    : "x: — z: —";

  if (ptrDown && !ptrMoved && Math.hypot(e.clientX - ptrStart.x, e.clientY - ptrStart.y) > 3) ptrMoved = true;

  const dx = e.clientX - ptrLast.x, dy = e.clientY - ptrLast.y;
  if (ptrDown && ptrButton === 2) {
    camera.alpha -= dx * 0.006;
    camera.beta = clamp(camera.beta - dy * 0.006, 0.001, Math.PI / 2 - 0.02);
  } else if (ptrDown && ptrButton === 1) {
    panCamera(dx, dy);
  }
  ptrLast = { x: e.clientX, y: e.clientY };

  if (drag && ptrMoved) {
    if (pt) {
      drag.active = true;
      // Hold Alt while dragging to bypass neighbour edge-snapping (plain grid snap only).
      const s = e.altKey ? { x: snapVal(pt.x), z: snapVal(pt.z) }
                         : snapWithEdges(drag.type, drag.obj, pt.x, pt.z);
      const nx = s.x, nz = s.z;
      moveObjectMeshes(drag.obj, nx - drag.obj.x, nz - drag.obj.z);
      drag.obj.x = nx;
      drag.obj.z = nz;
      refreshPropsValues();
      refreshHighlightPositionsHack();
    }
  } else {
    updateGhost(e.clientX, e.clientY);
  }
});

// HighlightLayer meshes keep world positions; when we translate object meshes during a
// drag the glow would lag a frame behind — simplest fix is to re-add after the move.
function refreshHighlightPositionsHack() {
  if (!selected || !drag || !drag.active) return;
  for (const m of highlighted) highlight.removeMesh(m);
  highlighted = [];
  for (const m of meshesByUid.get(uid(selected.obj)) || []) {
    highlight.addMesh(m, new BABYLON.Color3(1.0, 0.85, 0.2));
    highlighted.push(m);
  }
}

window.addEventListener("pointerup", e => {
  if (!ptrDown) return;
  const button = ptrButton, moved = ptrMoved;
  ptrDown = false;
  ptrButton = -1;
  if (button !== 0) return;

  if (drag) {
    if (drag.active) {
      pushUndo(drag.snapshot);
      rebuildObjects();
      changed();
    }
    drag = null;
  } else if (pendingEmptyClick && !moved) {
    select(null);
  }
  pendingEmptyClick = false;
});

canvas.addEventListener("wheel", e => {
  e.preventDefault();
  const factor = 1 + Math.sign(e.deltaY) * 0.12;
  camera.radius = clamp(camera.radius * factor, camera.lowerRadiusLimit, camera.upperRadiusLimit);
  if (camera.mode === BABYLON.Camera.ORTHOGRAPHIC_CAMERA) updateOrtho();
}, { passive: false });

// ---------------------------------------------------------------- keyboard --

window.addEventListener("keydown", e => {
  if (!saveModal.classList.contains("hidden")) {
    if (e.key === "Escape") { e.preventDefault(); closeSaveDialog(); }
    return; // the dialog's inputs handle their own keys (Enter saves)
  }
  const tag = (e.target.tagName || "").toLowerCase();
  if (tag === "input" || tag === "select" || tag === "textarea") return;

  if (e.ctrlKey || e.metaKey) {
    const k = e.key.toLowerCase();
    if (k === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (k === "y") { e.preventDefault(); redo(); }
    else if (k === "d") { e.preventDefault(); duplicateSelected(); }
    else if (k === "s") { e.preventDefault(); saveMap(); }
    else if (k === "o") { e.preventDefault(); fileOpen.click(); }
    return;
  }

  switch (e.key) {
    case "ArrowUp": e.preventDefault(); nudge(0, -1); break;
    case "ArrowDown": e.preventDefault(); nudge(0, 1); break;
    case "ArrowLeft": e.preventDefault(); nudge(-1, 0); break;
    case "ArrowRight": e.preventDefault(); nudge(1, 0); break;
    case "Delete": case "Backspace": deleteSelected(); break;
    case "Escape": select(null); break;
    default: {
      switch (e.key.toLowerCase()) {
        case "v": setTool("select"); break;
        case "b": setTool("block"); break;
        case "s": setTool("stairs"); break;
        case "w": setTool("weapon"); break;
        case "p": setTool("spawn"); break;
        case "x": setTool("delete"); break;
        case "g": chkSnap.checked = !chkSnap.checked; snapOn = chkSnap.checked; updateSnapStatus(); break;
        case "t": toggleTopDown(); break;
        case "r": rotateSelected(); break;
        case "c": toggleClimbable(); break;
      }
    }
  }
});

// ------------------------------------------------------------------- boot --

buildMapSettings();
setTool("select");
updateSnapStatus();
loadMapData(blankMap());
loadServerMaps();

camera.radius = map.arenaHalf * 2.2;

engine.runRenderLoop(() => {
  for (const icon of iconNodes) icon.rotation.y += 0.01;
  if (camera.mode === BABYLON.Camera.ORTHOGRAPHIC_CAMERA) updateOrtho();
  scene.render();
});
window.addEventListener("resize", () => { engine.resize(); if (camera.mode === BABYLON.Camera.ORTHOGRAPHIC_CAMERA) updateOrtho(); });