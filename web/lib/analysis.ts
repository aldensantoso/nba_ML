import { fantasyPoints, type Scoring } from "./scoring";
import type { Meta, Player, ProjGame } from "./types";
import { valuePlayer, type Valuation } from "./value";

export interface ProjFp extends ProjGame { fp: number; xfp: number }

/** Everything the tables show for one player, under a given scoring system. */
export interface PlayerView {
  p: Player;
  fpLog: { d: string; o: string; fp: number; min: number }[];
  avgFp: number;
  l3: number | null;
  l5: number | null;
  l10: number | null;
  trend: number | null;        // last-5 average minus season average
  games: ProjFp[];
  next: ProjFp | null;
  perGame: number | null;      // projected FP per game if healthy (next few games)
  winGames: number;            // games in the chosen window (e.g. rest of this fantasy week)
  winXfp: number;              // expected FP in the window (x chance he plays)
  n7Games: number;
  n7Xfp: number;
  ros: number | null;          // rest-of-season expected FP, aware of how long he's out (see value.ts)
  val: Valuation;              // availability + form behind `ros`
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export function viewPlayer(p: Player, meta: Meta, sc: Scoring, win: { start: string; end: string }): PlayerView {
  const stats = meta.stats;
  const minIdx = stats.indexOf("MIN");
  const fpLog = p.log.map((g) => ({ d: g.d, o: g.o, fp: fantasyPoints(g.s, stats, sc), min: g.s[minIdx] ?? 0 }));
  const last = (n: number) => mean(fpLog.slice(-n).map((g) => g.fp));
  const avgFp = fantasyPoints(p.avg, stats, sc, { ddRate: p.dd, tdRate: p.td });
  const games: ProjFp[] = p.proj.map((g) => {
    const fp = fantasyPoints(g.s, stats, sc, { ddRate: p.dd, tdRate: p.td });
    return { ...g, fp, xfp: fp * g.p };
  });
  const inWin = games.filter((g) => g.d >= win.start && g.d <= win.end);
  const n7End = addDaysLocal(win.start, 6);
  const in7 = games.filter((g) => g.d >= win.start && g.d <= n7End);
  const perGame = mean(games.slice(0, 5).map((g) => g.fp));
  const l5 = last(5);
  const view: Omit<PlayerView, "ros" | "val"> = {
    p, fpLog, avgFp,
    l3: last(3), l5, l10: last(10),
    trend: l5 != null && p.log.length >= 5 ? l5 - avgFp : null,
    games,
    next: games.find((g) => g.d >= win.start) ?? null,
    perGame,
    winGames: inWin.length,
    winXfp: inWin.reduce((a, g) => a + g.xfp, 0),
    n7Games: in7.length,
    n7Xfp: in7.reduce((a, g) => a + g.xfp, 0),
  };
  const val = valuePlayer(view as PlayerView, win.start, meta.season);
  return { ...view, val, ros: val.ros };
}

function addDaysLocal(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------- joining ESPN rosters to our players
export function normName(s: string): string {
  return s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[.'`’-]/g, " ").replace(/\b(jr|sr|ii|iii|iv|v)\b/g, "").replace(/\s+/g, " ").trim();
}

export interface PlayerIndex { byEspn: Map<number, Player>; byName: Map<string, Player> }

export function indexPlayers(players: Player[]): PlayerIndex {
  const byEspn = new Map<number, Player>();
  const byName = new Map<string, Player>();
  for (const p of players) {
    if (p.espnId != null) byEspn.set(p.espnId, p);
    byName.set(normName(p.name), p);
  }
  return { byEspn, byName };
}

export function findPlayer(ix: PlayerIndex, espnId: number, name: string): Player | null {
  return ix.byEspn.get(espnId) ?? ix.byName.get(normName(name)) ?? null;
}

/** Rough standard deviation of one player-game's fantasy points (used for win odds). */
export function gameSd(fp: number): number {
  return 0.35 * fp + 4;
}

/** Standard normal CDF */
export function phi(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}
