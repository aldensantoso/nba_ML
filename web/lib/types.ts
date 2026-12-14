// Shapes of the JSON files written by pipeline/nba_ml/export.py

export type StatName =
  | "MIN" | "PTS" | "REB" | "AST" | "STL" | "BLK" | "TOV" | "FG3M" | "FG3A"
  | "FGM" | "FGA" | "FTM" | "FTA" | "OREB" | "DREB" | "PF";

/** A stat line, in the order given by meta.stats */
export type StatArray = (number | null)[];

export interface GameLog { d: string; o: string; h: number; s: StatArray }

export interface ProjGame {
  g: string;      // game id
  d: string;      // date (ET), YYYY-MM-DD
  o: string;      // opponent tricode
  h: number;      // 1 = home
  b2b: number;    // 1 = second night of a back-to-back
  p: number;      // chance he plays (0-1)
  s: StatArray;   // projected stats *if he plays*
}

export interface Player {
  id: number;
  espnId: number | null;
  name: string;
  team: string;
  pos: string | null;
  age: number | null;
  img: string | null;
  /** s status, c short comment, l full write-up, t injury type ("Knee (Left) - Sprain"),
   *  r ESPN return date, u date of the report. l/t/u appear after the pipeline update. */
  inj: { s: string; c: string | null; r: string | null; l?: string | null; t?: string | null; u?: string | null } | null;
  risk: number | null;
  gp: number;
  lastGame: string;
  avg: StatArray;
  avgSeason: string;
  log: GameLog[];
  shot: { fg3aRate: number | null; ftr: number | null; ts: number | null; usg36: number | null };
  dd: number | null;
  td: number | null;
  rosG: number;
  proj: ProjGame[];
}

export interface Team {
  id: number; tri: string; w: number; l: number; gp: number | null;
  pace: number | null; ortg: number | null; drtg: number | null; net: number | null;
  g7: number; g14: number; b2b14: number; sos7: number | null; remaining: number;
  next: { d: string; o: string }[];
}

export interface ScheduleGame {
  g: string; d: string; t: string | null; h: string; a: string; st: number;
  hs: number | null; as: number | null;
}

export interface StatMetric { mae_model: number; mae_l10: number; iters: number }

export interface Meta {
  updated: string;
  season: string;
  asOf: string;
  lastGame: string | null;
  stats: StatName[];
  defaultScoring: Partial<Record<StatName, number>>;
  model: {
    holdout_start?: string; rows?: number; fp_mae_model?: number; fp_mae_l10?: number;
    stats?: Record<string, StatMetric>; train_seconds?: number; features_used?: number;
  };
  sources: Record<string, string>;
  playerCount: number;
}

export interface AppData { meta: Meta; players: Player[]; teams: Team[]; schedule: ScheduleGame[] }
