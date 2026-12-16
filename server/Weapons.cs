namespace BlockBlitz.Server;

/// <summary>
/// Static definition of one weapon's combat stats. The server is authoritative for all of
/// these — damage, fire rate, ammo, reload time, range, and (for shotgun-style weapons)
/// pellet count/spread — so a client can never lie about what it's carrying.
/// </summary>
/// <remarks>
/// Fire rate and reload are tuned in real seconds, not raw ticks — <see cref="FireIntervalTicks"/>
/// and <see cref="ReloadTicks"/> convert to <see cref="Lobby.TickRate"/> ticks on demand, so
/// weapon balance stays identical if the tick rate ever changes (a raw tick count would
/// silently speed up or slow down every gun along with it).
/// </remarks>
public readonly record struct WeaponDef(
    string Name,
    float Damage,
    float FireIntervalSec,
    int MagSize,
    float ReloadSec,
    float Range,
    int Pellets,
    float SpreadDeg,
    bool SemiAuto,
    bool InfiniteAmmo)
{
    public int FireIntervalTicks => Math.Max(1, (int)MathF.Round(FireIntervalSec * Lobby.TickRate));
    public int ReloadTicks => (int)MathF.Round(ReloadSec * Lobby.TickRate);
}

/// <summary>
/// The five weapon slots, indexed 0-4 (matches the client's 1-5 keys). Every player owns
/// the knife from the start; the four guns must be picked up from a weapon spawn on the
/// map (<see cref="Arena.WeaponPickups"/>) — see <c>Player.Owned</c>.
/// </summary>
public static class Weapons
{
    public const int Knife = 0;
    public const int Pistol = 1;
    public const int Smg = 2;
    public const int Rifle = 3;
    public const int Shotgun = 4;

    // Fire interval / reload are written as "N ticks at the original 60Hz tuning, in seconds"
    // (N/60f) rather than re-deriving the seconds by hand, so the numbers stay traceable to
    // the values these weapons were originally balanced at.
    public static readonly WeaponDef[] All =
    {
        // Knife: melee. Infinite ammo, short range, one swing per click, hits hard.
        new("Knife", Damage: 55f, FireIntervalSec: 24f / 60f, MagSize: 1, ReloadSec: 0f,
            Range: 2.4f, Pellets: 1, SpreadDeg: 0f, SemiAuto: true, InfiniteAmmo: true),

        // Pistol: semi-auto (one shot per click), hard-hitting, small mag.
        new("Pistol", Damage: 34f, FireIntervalSec: 17f / 60f, MagSize: 10, ReloadSec: 66f / 60f,
            Range: 100f, Pellets: 1, SpreadDeg: 0f, SemiAuto: true, InfiniteAmmo: false),

        // SMG: full-auto, fast fire rate, low per-shot damage, mild spread, short-ish range.
        new("SMG", Damage: 13f, FireIntervalSec: 5f / 60f, MagSize: 30, ReloadSec: 90f / 60f,
            Range: 55f, Pellets: 1, SpreadDeg: 1.2f, SemiAuto: false, InfiniteAmmo: false),

        // Rifle (machine gun): steady full-auto all-rounder.
        new("Rifle", Damage: 20f, FireIntervalSec: 6f / 60f, MagSize: 35, ReloadSec: 120f / 60f,
            Range: 100f, Pellets: 1, SpreadDeg: 0.6f, SemiAuto: false, InfiniteAmmo: false),

        // Shotgun: multi-pellet cone, devastating up close, useless at range.
        new("Shotgun", Damage: 9f, FireIntervalSec: 45f / 60f, MagSize: 6, ReloadSec: 132f / 60f,
            Range: 28f, Pellets: 8, SpreadDeg: 6f, SemiAuto: false, InfiniteAmmo: false),
    };

    private const float EquipSec = 12f / 60f; // 0.2s at the original 60Hz tuning

    /// <summary>Ticks between a weapon switch and being able to fire again.</summary>
    public static int EquipTicks => (int)MathF.Round(EquipSec * Lobby.TickRate);

    public static int Clamp(int weaponIndex) => weaponIndex >= 0 && weaponIndex < All.Length ? weaponIndex : Knife;
}
