import type { StatArray, StatName } from "./types";

/** A league's points scoring, translated to the stats we project. */
export interface Scoring {
  weights: Partial<Record<StatName, number>>;
  dd: number;          // points for a double-double
  td: number;          // points for a triple-double
  gp: number;          // points just for playing
  unsupported: string[];
  source: "default" | "league";
}

// ESPN fantasy basketball stat ids -> our stat names
const DIRECT: Record<number, StatName> = {
  0: "PTS", 1: "BLK", 2: "STL", 3: "AST", 4: "OREB", 5: "DREB", 6: "REB", 9: "PF",
  11: "TOV", 13: "FGM", 14: "FGA", 15: "FTM", 16: "FTA", 17: "FG3M", 18: "FG3A", 40: "MIN",
};
// "Missed" shots = attempts - makes
const MISSED: Record<number, [StatName, StatName]> = {
  23: ["FGA", "FGM"], 24: ["FTA", "FTM"], 25: ["FG3A", "FG3M"],
};
const NAMES: Record<number, string> = {
  7: "Ejections", 8: "Flagrant fouls", 10: "Technical fouls", 12: "Disqualifications",
  39: "Quadruple-doubles", 41: "Games started",
};

export function defaultScoring(weights: Partial<Record<StatName, number>>): Scoring {
  return { weights: { ...weights }, dd: 0, td: 0, gp: 0, unsupported: [], source: "default" };
}

export function scoringFromEspn(items: { statId: number; points: number }[]): Scoring {
  const s: Scoring = { weights: {}, dd: 0, td: 0, gp: 0, unsupported: [], source: "league" };
  const add = (k: StatName, v: number) => { s.weights[k] = (s.weights[k] ?? 0) + v; };
  for (const { statId, points } of items) {
    if (!points) continue;
    if (statId in DIRECT) add(DIRECT[statId], points);
    else if (statId in MISSED) { const [att, made] = MISSED[statId]; add(att, points); add(made, -points); }
    else if (statId === 37) s.dd += points;
    else if (statId === 38) s.td += points;
    else if (statId === 42) s.gp += points;
    else s.unsupported.push(`${NAMES[statId] ?? `stat #${statId}`} (${points > 0 ? "+" : ""}${points})`);
  }
  return s;
}

/** Fantasy points for one stat line. ddRate/tdRate are used for projections (expected value);
 *  for actual game logs pass the line itself and we detect the double-/triple-double. */
export function fantasyPoints(
  line: StatArray, stats: StatName[], sc: Scoring, opts: { ddRate?: number | null; tdRate?: number | null } = {},
): number {
  let total = sc.gp;
  stats.forEach((name, i) => {
    const w = sc.weights[name];
    const v = line[i];
    if (w && v != null) total += w * v;
  });
  if (sc.dd || sc.td) {
    if (opts.ddRate != null || opts.tdRate != null) {
      total += sc.dd * (opts.ddRate ?? 0) + sc.td * (opts.tdRate ?? 0);
    } else {
      const tens = (["PTS", "REB", "AST", "STL", "BLK"] as StatName[])
        .filter((k) => (line[stats.indexOf(k)] ?? 0) >= 10).length;
      if (tens >= 2) total += sc.dd;
      if (tens >= 3) total += sc.td;
    }
  }
  return total;
}

export function describeScoring(sc: Scoring): string {
  const parts = Object.entries(sc.weights)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k} ${v! > 0 ? "+" : ""}${+v!.toFixed(2)}`);
  if (sc.dd) parts.push(`DD +${sc.dd}`);
  if (sc.td) parts.push(`TD +${sc.td}`);
  if (sc.gp) parts.push(`GP +${sc.gp}`);
  return parts.join(" · ");
}
