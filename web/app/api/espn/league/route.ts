// Server-side proxy to ESPN Fantasy (browsers can't call ESPN directly because of CORS).
// Private leagues need two cookies from your logged-in espn.com session: espn_s2 and SWID.
// They come either from the browser (Connect League page) or from Vercel environment variables.
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const PRO_TEAMS: Record<number, string> = {
  1: "ATL", 2: "BOS", 3: "NOP", 4: "CHI", 5: "CLE", 6: "DAL", 7: "DEN", 8: "DET", 9: "GSW",
  10: "HOU", 11: "IND", 12: "LAC", 13: "LAL", 14: "MIA", 15: "MIL", 16: "MIN", 17: "BKN",
  18: "NYK", 19: "ORL", 20: "PHI", 21: "PHX", 22: "POR", 23: "SAC", 24: "SAS", 25: "OKC",
  26: "UTA", 27: "WAS", 28: "TOR", 29: "MEM", 30: "CHA",
};

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const leagueId = q.get("leagueId") || process.env.ESPN_LEAGUE_ID;
  const seasonId = q.get("seasonId") || process.env.ESPN_SEASON_ID || defaultSeason();
  const s2 = req.headers.get("x-espn-s2") || process.env.ESPN_S2 || "";
  const swidRaw = req.headers.get("x-espn-swid") || process.env.ESPN_SWID || "";
  if (!leagueId) return NextResponse.json({ error: "No league connected yet." }, { status: 400 });
  if (!/^\d+$/.test(leagueId) || !/^\d{4}$/.test(seasonId)) {
    return NextResponse.json({ error: "League id and season must be numbers." }, { status: 400 });
  }
  const swid = swidRaw ? (swidRaw.startsWith("{") ? swidRaw : `{${swidRaw}}`) : "";

  const url = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/fba/seasons/${seasonId}` +
    `/segments/0/leagues/${leagueId}?view=mTeam&view=mRoster&view=mSettings&view=mMatchupScore`;
  const headers: Record<string, string> = { Accept: "application/json", "User-Agent": "Mozilla/5.0" };
  if (s2 && swid) headers.Cookie = `espn_s2=${s2}; SWID=${swid}`;

  let res: Response;
  try {
    res = await fetch(url, { headers, cache: "no-store" });
  } catch (e) {
    return NextResponse.json({ error: `Could not reach ESPN: ${(e as Error).message}` }, { status: 502 });
  }
  if (res.status === 401 || res.status === 403) {
    return NextResponse.json({
      error: s2 ? "ESPN rejected the cookies (they may have expired). Copy fresh espn_s2 and SWID values."
        : "This league is private. Add your espn_s2 and SWID cookies on the Connect League page.",
    }, { status: 401 });
  }
  if (res.status === 404) {
    return NextResponse.json({ error: `League ${leagueId} not found for season ${seasonId}.` }, { status: 404 });
  }
  const text = await res.text();
  let raw: Any;
  try {
    raw = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "ESPN returned something unexpected (not JSON). Try again later." }, { status: 502 });
  }
  if (!res.ok) return NextResponse.json({ error: raw?.messages?.[0] ?? `ESPN error ${res.status}` }, { status: res.status });
  return NextResponse.json(simplify(raw, swid), { headers: { "Cache-Control": "no-store" } });
}

function defaultSeason(): string {
  // NBA seasons start in October; ESPN names a season by the year it ends.
  const now = new Date();
  return String(now.getUTCMonth() >= 8 ? now.getUTCFullYear() + 1 : now.getUTCFullYear());
}

function simplify(raw: Any, swid: string) {
  const settings = raw.settings ?? {};
  const scoringPeriodId: number = raw.scoringPeriodId ?? 1;
  const currentMatchupPeriod: number = raw.status?.currentMatchupPeriod ?? 1;
  const periods: number[] = settings.scheduleSettings?.matchupPeriods?.[String(currentMatchupPeriod)] ?? [];
  const weekEndOffset = periods.length ? Math.max(...periods) - scoringPeriodId : null;

  const slotCounts: Record<string, number> = settings.rosterSettings?.lineupSlotCounts ?? {};
  const slots = Object.entries(slotCounts)
    .map(([k, v]) => ({ slotId: Number(k), count: Number(v) }))
    .filter((s) => s.count > 0 && s.slotId !== 12 && s.slotId !== 13);

  const teams = (raw.teams ?? []).map((t: Any) => ({
    id: t.id,
    name: t.name ?? [t.location, t.nickname].filter(Boolean).join(" ") ?? `Team ${t.id}`,
    abbrev: t.abbrev ?? "",
    owners: t.owners ?? (t.primaryOwner ? [t.primaryOwner] : []),
    roster: (t.roster?.entries ?? []).map((e: Any) => {
      const pl = e.playerPoolEntry?.player ?? {};
      return {
        espnId: pl.id ?? e.playerId,
        name: pl.fullName ?? "Unknown",
        proTeam: PRO_TEAMS[pl.proTeamId] ?? null,
        slotId: e.lineupSlotId,
        eligible: (pl.eligibleSlots ?? []).filter((s: number) => s <= 13),
        injuryStatus: pl.injuryStatus ?? null,
      };
    }),
  }));

  const swidNorm = swid.toUpperCase();
  const mine = swidNorm ? teams.find((t: Any) => t.owners.some((o: string) => String(o).toUpperCase() === swidNorm)) : null;

  const pts = (side: Any) => side ? { teamId: side.teamId, points: side.totalPointsLive ?? side.totalPoints ?? 0 } : null;
  const matchups = (raw.schedule ?? [])
    .filter((m: Any) => m.matchupPeriodId === currentMatchupPeriod)
    .map((m: Any) => ({ period: m.matchupPeriodId, home: pts(m.home), away: pts(m.away) }));

  return {
    id: raw.id,
    name: settings.name ?? `League ${raw.id}`,
    seasonId: raw.seasonId,
    scoringPeriodId,
    currentMatchupPeriod,
    weekEndOffset,
    scoringType: settings.scoringSettings?.scoringType ?? null,
    scoringItems: (settings.scoringSettings?.scoringItems ?? []).map((s: Any) => ({ statId: s.statId, points: s.points })),
    slots,
    teams: teams.map(({ owners, ...t }: Any) => t),
    matchups,
    myTeamId: mine?.id ?? null,
  };
}
