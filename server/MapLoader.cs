using System.Text.Json;

namespace BlockBlitz.Server;

/// <summary>
/// Loads map JSON files (<c>maps/*.json</c>) into <see cref="MapDef"/>s at startup, so new
/// maps can be added (or edited in the standalone map editor) without a code change or
/// rebuild. Format spec and rationale: <c>docs/plans/map-editor.md</c>, Phase 1.
/// A bad file is logged and skipped — never fatal.
/// </summary>
public static class MapLoader
{
    // Caps: the pickup-availability bitmask in the state record is one byte (Lobby.BuildStateBinary),
    // so weapon spawns are hard-capped at 8. Stairs expand into many climbable boxes that
    // collision/hitscan loop over, so they're capped too.
    private const int MaxBlocks = 500;
    private const int MaxStairs = 100;
    private const int MaxWeapons = 8;
    private const int MaxSpawns = 64;
    private const int MaxStepsPerStair = 20;
    private const float MinArenaHalf = 10f;
    private const float MaxArenaHalf = 150f;

    private static readonly Dictionary<string, int> WeaponByName = new(StringComparer.OrdinalIgnoreCase)
    {
        ["pistol"] = Weapons.Pistol,
        ["smg"] = Weapons.Smg,
        ["rifle"] = Weapons.Rifle,
        ["shotgun"] = Weapons.Shotgun,
    };

    // Direction you walk to go UP a stair, in map coordinates. Matches the editor.
    private static readonly Dictionary<string, (float X, float Z)> StairDirs = new(StringComparer.OrdinalIgnoreCase)
    {
        ["N"] = (0f, -1f),
        ["S"] = (0f, 1f),
        ["E"] = (1f, 0f),
        ["W"] = (-1f, 0f),
    };

    // ---- File format DTOs (keys are camelCase, mirroring docs/plans/map-editor.md) ----

    private sealed class MapFile
    {
        public string? Id { get; set; }
        public string? Name { get; set; }
        public int Version { get; set; } = 1;
        public float ArenaHalf { get; set; }
        public BlockFile[]? Blocks { get; set; }
        public StairFile[]? Stairs { get; set; }
        public WeaponFile[]? Weapons { get; set; }
        public SpawnFile[]? Spawns { get; set; }
    }

    private sealed class BlockFile
    {
        public float X { get; set; }
        public float Z { get; set; }
        public float W { get; set; }
        public float D { get; set; }
        public float H { get; set; }
        public bool Climbable { get; set; }
    }

    private sealed class StairFile
    {
        public float X { get; set; }
        public float Z { get; set; }
        public float W { get; set; }
        public float Length { get; set; }
        public float H { get; set; }
        public int Steps { get; set; }
        public string Dir { get; set; } = "N";
    }

    private sealed class WeaponFile
    {
        public float X { get; set; }
        public float Z { get; set; }
        public string Weapon { get; set; } = "pistol";
    }

    private sealed class SpawnFile
    {
        public float X { get; set; }
        public float Z { get; set; }
    }

    /// <summary>Reads every <c>*.json</c> in <paramref name="mapsDir"/>, validates and
    /// converts each one, and appends the valid ones to <see cref="Maps.All"/>.
    /// Returns how many maps were loaded.</summary>
    public static int LoadAll(string mapsDir, ILogger log)
    {
        if (!Directory.Exists(mapsDir))
        {
            log.LogInformation("No maps directory at {Path}; using built-in maps only.", mapsDir);
            return 0;
        }

        var opts = new JsonSerializerOptions
        {
            PropertyNameCaseInsensitive = true,
            ReadCommentHandling = JsonCommentHandling.Skip,
            AllowTrailingCommas = true,
        };

        int loaded = 0;
        foreach (var path in Directory.EnumerateFiles(mapsDir, "*.json").OrderBy(f => f, StringComparer.Ordinal))
        {
            MapFile? parsed;
            try
            {
                parsed = JsonSerializer.Deserialize<MapFile>(File.ReadAllText(path), opts);
            }
            catch (JsonException ex)
            {
                log.LogWarning("Skipping {Path}: invalid JSON ({Message})", path, ex.Message);
                continue;
            }
            if (parsed is null)
            {
                log.LogWarning("Skipping {Path}: empty document", path);
                continue;
            }

            if (TryConvert(parsed, log, out var def))
            {
                if (Maps.All.Any(m => m.Id == def.Id))
                {
                    log.LogWarning("Skipping {Path}: map id '{Id}' is already registered", path, def.Id);
                    continue;
                }
                Maps.All.Add(def);
                loaded++;
                log.LogInformation("Loaded map '{Id}' ({Obstacles} obstacles, {Weapons} weapon spawns) from {Path}",
                    def.Id, def.Obstacles.Length, def.WeaponPickups.Length, path);
            }
        }
        return loaded;
    }

    /// <summary>Validates a parsed file and converts it to a MapDef. Every problem found is
    /// logged; the file is rejected as a whole if any error is present.</summary>
    private static bool TryConvert(MapFile f, ILogger log, out MapDef def)
    {
        var errors = new List<string>();
        void Err(string msg) => errors.Add(msg);

        string id = (f.Id ?? "").Trim();
        if (id.Length == 0 || id.Any(char.IsWhiteSpace)) Err("missing or invalid 'id'");
        if (f.Version != 1) Err($"unsupported version {f.Version} (expected 1)");
        if (!IsFinite(f.ArenaHalf) || f.ArenaHalf < MinArenaHalf || f.ArenaHalf > MaxArenaHalf)
            Err($"'arenaHalf' must be a finite number in [{MinArenaHalf}, {MaxArenaHalf}]");

        float half = IsFinite(f.ArenaHalf) ? f.ArenaHalf : 0f;

        var blocks = f.Blocks ?? Array.Empty<BlockFile>();
        var stairs = f.Stairs ?? Array.Empty<StairFile>();
        var weapons = f.Weapons ?? Array.Empty<WeaponFile>();
        var spawns = f.Spawns ?? Array.Empty<SpawnFile>();

        if (blocks.Length > MaxBlocks) Err($"too many blocks ({blocks.Length} > {MaxBlocks})");
        if (stairs.Length > MaxStairs) Err($"too many stairs ({stairs.Length} > {MaxStairs})");
        if (weapons.Length > MaxWeapons) Err($"too many weapon spawns ({weapons.Length} > {MaxWeapons}); the pickup bitmask is one byte");
        if (spawns.Length < 2) Err($"need at least 2 player spawns (got {spawns.Length})");
        if (spawns.Length > MaxSpawns) Err($"too many spawns ({spawns.Length} > {MaxSpawns})");

        bool InsideArena(float x, float hx, float z, float hz, string what)
        {
            if (!IsFinite(x) || !IsFinite(z)) { Err($"{what}: non-finite position"); return false; }
            if (Math.Abs(x) + hx > half || Math.Abs(z) + hz > half)
            { Err($"{what} at ({x}, {z}) is outside the arena (half={half})"); return false; }
            return true;
        }

        var obstacles = new List<Obstacle>();

        for (int i = 0; i < blocks.Length; i++)
        {
            var b = blocks[i];
            string what = $"block[{i}]";
            if (!IsFinite(b.W) || !IsFinite(b.D) || !IsFinite(b.H) || b.W <= 0 || b.D <= 0 || b.H <= 0)
            { Err($"{what}: sizes must be positive finite numbers"); continue; }
            if (!InsideArena(b.X, b.W / 2f, b.Z, b.D / 2f, what)) continue;
            obstacles.Add(new Obstacle(b.X, b.Z, b.W / 2f, b.D / 2f, b.H, b.Climbable));
        }

        for (int i = 0; i < stairs.Length; i++)
        {
            var s = stairs[i];
            string what = $"stairs[{i}]";
            if (!IsFinite(s.W) || !IsFinite(s.Length) || !IsFinite(s.H) || s.W <= 0 || s.Length <= 0 || s.H <= 0)
            { Err($"{what}: sizes must be positive finite numbers"); continue; }
            if (s.Steps < 1 || s.Steps > MaxStepsPerStair) { Err($"{what}: 'steps' must be in [1, {MaxStepsPerStair}]"); continue; }
            if (!StairDirs.ContainsKey(s.Dir)) { Err($"{what}: unknown dir '{s.Dir}' (expected N/E/S/W)"); continue; }
            if (!InsideArena(s.X, s.W / 2f, s.Z, s.Length / 2f, what)) continue;
            obstacles.AddRange(ExpandStair(s));
        }

        var pickups = new List<WeaponPickup>();
        for (int i = 0; i < weapons.Length; i++)
        {
            var w = weapons[i];
            if (!WeaponByName.TryGetValue(w.Weapon ?? "", out int idx))
            { Err($"weapons[{i}]: unknown weapon '{w.Weapon}' (expected pistol/smg/rifle/shotgun)"); continue; }
            if (!InsideArena(w.X, 0f, w.Z, 0f, $"weapons[{i}]")) continue;
            pickups.Add(new WeaponPickup(w.X, w.Z, idx));
        }

        var spawnPoints = new List<(float X, float Z)>();
        for (int i = 0; i < spawns.Length; i++)
        {
            var sp = spawns[i];
            if (!InsideArena(sp.X, 0f, sp.Z, 0f, $"spawns[{i}]")) continue;
            spawnPoints.Add((sp.X, sp.Z));
        }

        if (errors.Count > 0)
        {
            foreach (var e in errors) log.LogWarning("Map file invalid: {Error}", e);
            def = null!;
            return false;
        }

        def = new MapDef
        {
            Id = id,
            Name = string.IsNullOrWhiteSpace(f.Name) ? id : f.Name.Trim(),
            ArenaHalf = f.ArenaHalf,
            Obstacles = obstacles.ToArray(),
            SpawnPoints = spawnPoints.ToArray(),
            WeaponPickups = pickups.ToArray(),
        };
        return true;
    }

    /// <summary>
    /// Expands one stair into <c>Steps</c> climbable boxes of rising height: step <c>i</c> is
    /// <c>H * (i+1) / Steps</c> tall and covers the footprint slice from step <c>i</c> to the
    /// top of the stair. Collision, hitscan blocking and surface-height logic then work
    /// unchanged, because they already handle climbable boxes. Mirrored by the editor's
    /// renderer (editor/editor.js, expandStair) — keep the two in sync.
    /// </summary>
    private static Obstacle[] ExpandStair(StairFile s)
    {
        var (ux, uz) = StairDirs[s.Dir];
        int steps = Math.Clamp(s.Steps, 1, MaxStepsPerStair);
        var boxes = new List<Obstacle>(steps);
        for (int i = 0; i < steps; i++)
        {
            float height = s.H * (i + 1) / steps;
            // Position along the climb axis, measured from the stair's centre: the box spans
            // from the start of slice i to the top end of the footprint.
            float near = -s.Length / 2f + i * s.Length / steps;
            float far = s.Length / 2f;
            float mid = (near + far) / 2f;
            float halfSpan = (far - near) / 2f;
            float cx = s.X + ux * mid;
            float cz = s.Z + uz * mid;
            // The width axis is perpendicular to the climb axis.
            float halfX = ux != 0f ? halfSpan : s.W / 2f;
            float halfZ = uz != 0f ? halfSpan : s.W / 2f;
            boxes.Add(new Obstacle(cx, cz, halfX, halfZ, height, Climbable: true));
        }
        return boxes.ToArray();
    }

    private static bool IsFinite(float v) => !float.IsNaN(v) && !float.IsInfinity(v);
}
