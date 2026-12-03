"use client";

import { useCallback, useEffect, useState } from "react";
import { defaultScoring, scoringFromEspn, type Scoring } from "./scoring";
import type { Meta } from "./types";

// ---------------------------------------------------------------- shapes returned by /api/espn/league
export interface RosterEntry {
  espnId: number;
  name: string;
  proTeam: string | null;
  slotId: number;
  eligible: number[];
  injuryStatus: string | null;
}
export interface LeagueTeam { id: number; name: string; abbrev: string; roster: RosterEntry[] }
export interface Matchup { period: number; home: { teamId: number; points: number }; away: { teamId: number; points: number } | null }
export interface League {
  id: number;
  name: string;
  seasonId: number;
  scoringPeriodId: number;
  currentMatchupPeriod: number;
  weekEndOffset: number | null;
  scoringType: string | null;
  scoringItems: { statId: number; points: number }[];
  slots: { slotId: number; count: number }[];
  teams: LeagueTeam[];
  matchups: Matchup[];
  myTeamId: number | null;
}

// ---------------------------------------------------------------- ESPN slot ids
export const SLOT_NAMES: Record<number, string> = {
  0: "PG", 1: "SG", 2: "SF", 3: "PF", 4: "C", 5: "G", 6: "F", 7: "SG/SF", 8: "G/F",
  9: "PF/C", 10: "F/C", 11: "UTIL", 12: "BE", 13: "IR",
};
export const BENCH = 12;
export const IR = 13;

// ---------------------------------------------------------------- saved settings (this browser only)
export interface LeagueConfig {
  leagueId: string;
  seasonId: string;
  s2?: string;
  swid?: string;
  myTeamId?: number;
}
const KEY = "nbaml.league";

export function readConfig(): LeagueConfig | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as LeagueConfig) : null;
  } catch {
    return null;
  }
}
export function writeConfig(c: LeagueConfig | null): void {
  try {
    if (c) window.localStorage.setItem(KEY, JSON.stringify(c));
    else window.localStorage.removeItem(KEY);
  } catch { /* storage unavailable */ }
  memo = null;
  window.dispatchEvent(new Event("nbaml-league"));
}

/** "https://fantasy.espn.com/basketball/league?leagueId=12345&seasonId=2027" or just "12345" */
export function parseLeagueInput(input: string): { leagueId?: string; seasonId?: string } {
  const t = input.trim();
  if (/^\d+$/.test(t)) return { leagueId: t };
  try {
    const u = new URL(t);
    return { leagueId: u.searchParams.get("leagueId") ?? undefined, seasonId: u.searchParams.get("seasonId") ?? undefined };
  } catch {
    const m = t.match(/leagueId=(\d+)/);
    return { leagueId: m?.[1] };
  }
}

/** ESPN names a season by the year it ends: NBA 2026-27 -> 2027 */
export function espnSeasonFor(season: string): string {
  return String(parseInt(season.slice(0, 4), 10) + 1);
}

// ---------------------------------------------------------------- fetching
let memo: { key: string; at: number; promise: Promise<League> } | null = null;

export async function fetchLeague(c: LeagueConfig | null): Promise<League> {
  const params = new URLSearchParams();
  if (c?.leagueId) params.set("leagueId", c.leagueId);
  if (c?.seasonId) params.set("seasonId", c.seasonId);
  const headers: Record<string, string> = {};
  if (c?.s2) headers["x-espn-s2"] = c.s2;
  if (c?.swid) headers["x-espn-swid"] = c.swid;
  const key = params.toString() + (c?.s2 ? "|auth" : "");
  if (memo && memo.key === key && Date.now() - memo.at < 5 * 60_000) return memo.promise;
  const promise = fetch(`/api/espn/league?${params}`, { headers }).then(async (r) => {
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(body.error ?? `ESPN request failed (${r.status})`);
    return body as League;
  });
  memo = { key, at: Date.now(), promise };
  promise.catch(() => { memo = null; });
  return promise;
}

export interface LeagueState {
  config: LeagueConfig | null;
  league: League | null;
  loading: boolean;
  error: string | null;
  scoring: Scoring;
  myTeam: LeagueTeam | null;
  setMyTeam: (id: number) => void;
}

export function useLeague(meta: Meta | null): LeagueState {
  const [config, setConfig] = useState<LeagueConfig | null>(null);
  const [league, setLeague] = useState<League | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const sync = () => setConfig(readConfig());
    sync();
    window.addEventListener("nbaml-league", sync);
    return () => window.removeEventListener("nbaml-league", sync);
  }, []);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    fetchLeague(config)
      .then((l) => { if (alive) { setLeague(l); setError(null); } })
      .catch((e: Error) => { if (alive) { setLeague(null); setError(config ? e.message : null); } })
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [config]);

  const setMyTeam = useCallback((id: number) => {
    const c = readConfig() ?? { leagueId: String(league?.id ?? ""), seasonId: String(league?.seasonId ?? "") };
    writeConfig({ ...c, myTeamId: id });
  }, [league]);

  const scoring = league && league.scoringItems.length
    ? scoringFromEspn(league.scoringItems)
    : defaultScoring(meta?.defaultScoring ?? {});
  const myId = config?.myTeamId ?? league?.myTeamId ?? null;
  const myTeam = league?.teams.find((t) => t.id === myId) ?? null;
  return { config, league, loading, error, scoring, myTeam, setMyTeam };
}
