// Pre-exported copies of the server's built-in maps (server/Maps.cs) in the editor's JSON
// format — starting points for new maps ("Import built-in" in the toolbar).
//
// Note: these use the same ids as the C# built-ins on purpose. If you save one into
// maps/ the server's MapLoader will skip it (duplicate id, logged) — the built-in wins.
// Edit these by hand only if Maps.cs changes; keep the stair/dir conventions in sync
// with server/MapLoader.cs and editor/editor.js.

window.BUILTIN_MAPS = {
  classic: {
    id: "classic",
    name: "Classic Arena",
    version: 1,
    arenaHalf: 19,
    blocks: [
      { x: -6, z: -6, w: 3, d: 3, h: 2.5, climbable: false },
      { x: 6, z: -6, w: 3, d: 3, h: 2.5, climbable: false },
      { x: -6, z: 6, w: 3, d: 3, h: 2.5, climbable: false },
      { x: 6, z: 6, w: 3, d: 3, h: 2.5, climbable: false },
      { x: 0, z: 0, w: 8, d: 1.2, h: 3, climbable: false },
      { x: 0, z: -11, w: 2, d: 2, h: 1.6, climbable: false },
      { x: 0, z: 11, w: 2, d: 2, h: 1.6, climbable: false }
    ],
    stairs: [],
    weapons: [
      { x: -6, z: 0, weapon: "pistol" },
      { x: 6, z: 0, weapon: "shotgun" },
      { x: 0, z: -6, weapon: "smg" },
      { x: 0, z: 6, weapon: "rifle" }
    ],
    spawns: [
      { x: -15, z: -15 }, { x: 15, z: -15 }, { x: -15, z: 15 }, { x: 15, z: 15 },
      { x: 0, z: -16 }, { x: 0, z: 16 }, { x: -16, z: 0 }, { x: 16, z: 0 }
    ]
  },

  towers: {
    id: "towers",
    name: "Towers & House",
    version: 1,
    arenaHalf: 79,
    blocks: [
      { x: -65, z: -65, w: 5, d: 5, h: 12, climbable: false },
      { x: 65, z: -65, w: 5, d: 5, h: 12, climbable: false },
      { x: -65, z: 65, w: 5, d: 5, h: 12, climbable: false },
      { x: 65, z: 65, w: 5, d: 5, h: 12, climbable: false },
      { x: 0, z: 0, w: 10, d: 10, h: 1.8, climbable: true }
    ],
    stairs: [],
    weapons: [
      { x: -24, z: 0, weapon: "pistol" },
      { x: 24, z: 0, weapon: "shotgun" },
      { x: 0, z: -24, weapon: "smg" },
      { x: 0, z: 24, weapon: "rifle" }
    ],
    spawns: [
      { x: -60, z: -60 }, { x: 60, z: -60 }, { x: -60, z: 60 }, { x: 60, z: 60 },
      { x: 0, z: -64 }, { x: 0, z: 64 }, { x: -64, z: 0 }, { x: 64, z: 0 }
    ]
  }
};
