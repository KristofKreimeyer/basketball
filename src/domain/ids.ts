/**
 * Branded ID types. Prevents accidentally passing a TeamId where a PlayerId is
 * expected, while staying just strings at runtime (UUIDs).
 */
type Brand<K, T> = K & { readonly __brand: T };

export type UserId = Brand<string, "UserId">;
export type TeamId = Brand<string, "TeamId">;
export type PlayerId = Brand<string, "PlayerId">;
export type ContractId = Brand<string, "ContractId">;
export type BuildingId = Brand<string, "BuildingId">;
export type LeagueId = Brand<string, "LeagueId">;
export type SeasonId = Brand<string, "SeasonId">;
export type MatchId = Brand<string, "MatchId">;

/** Wall-clock timestamp as epoch milliseconds (UTC). */
export type EpochMs = number;
