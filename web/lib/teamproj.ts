import { findPlayer, gameSd, type PlayerIndex, type PlayerView } from "./analysis";
import { addDays, daysBetween } from "./dates";
import { IR, type League, type LeagueTeam, type RosterEntry } from "./league";
import { bestLineup, type LineupResult } from "./lineup";

export interface RosterRow { e: RosterEntry; v: PlayerView | null }

export function rosterRows(team: LeagueTeam, ix: PlayerIndex, byId: Map<number, PlayerView>): RosterRow[] {
  return team.roster.map((e) => {
    const p = findPlayer(ix, e.espnId, e.name);
    return { e, v: p ? byId.get(p.id) ?? null : null };
  });
}

export interface DayPlan { day: string; lineup: LineupResult; total: number; variance: number; withGames: number }

/** Best lineup for every day from start..end and the projected total (daily lineup leagues). */
export function planWeek(rows: RosterRow[], league: League, start: string, end: string): DayPlan[] {
  const days = daysBetween(start, end);
  const out: DayPlan[] = [];
  for (let i = 0; i <= days; i++) {
    const day = addDays(start, i);
    const players = rows
      .filter((r) => r.e.slotId !== IR && r.v)
      .map((r) => {
        const g = r.v!.games.find((x) => x.d === day);
        return { key: r.e.espnId, eligible: r.e.eligible, value: g ? g.xfp : 0, fp: g?.fp ?? 0 };
      });
    const lineup = bestLineup(league.slots, players);
    const started = new Set(lineup.slots.map((s) => s.key));
    const variance = players.filter((p) => started.has(p.key)).reduce((a, p) => a + gameSd(p.fp) ** 2, 0);
    out.push({ day, lineup, total: lineup.total, variance, withGames: players.filter((p) => p.value > 0).length });
  }
  return out;
}
