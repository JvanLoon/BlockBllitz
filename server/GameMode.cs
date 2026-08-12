namespace BlockBlitz.Server;

/// <summary>The two game modes a lobby can run. Free-for-all: every player for themself.
/// Team deathmatch: two auto-balanced teams, kills only count against the enemy team.</summary>
public enum GameMode
{
    Ffa,
    Tdm,
}

/// <summary>Where a lobby's current match stands.</summary>
public enum MatchPhase
{
    Playing,
    Ended,
}

/// <summary>Who won a finished match (or that it was a draw), and why the match ended.</summary>
public readonly record struct MatchWinner(string Kind, string? Id, string? Name, int Team, string Reason);
