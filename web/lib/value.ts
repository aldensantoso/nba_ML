/**
 * Rest-of-season value that understands *how long* a player is out.
 *
 * A player who is out for two weeks still has most of the season left, so he stays valuable.
 * A player who is out for the season is worth (almost) nothing. A healthy player who is simply
 * underperforming is worth what his current form says. Used by Waivers (who to drop) and Trades.
 */
import type { PlayerView } from "./analysis";
import { addDays, daysBetween } from "./dates";
import type { Player } from "./types";

export type AvailKind = "healthy" | "dtd" | "short" | "long" | "season" | "susp";

export interface Availability {
  kind: AvailKind;
  gamesOut: number;      // team games he is expected to miss from today
  returnEst: string | null;
  label: string;         // short human explanation
}

/** Approximate last day of the regular season (mid-April of the season's second year). */
export function seasonEnd(season: string): string {
  return `${parseInt(season.slice(0, 4), 10) + 1}-04-12`;
}

const SEASON_RE = new RegExp([
  "(rest|remainder|balance) of the (20\\d\\d-\\d\\d )?(season|year|campaign|regular season)",
  "season[- ]ending",
  "out for the (season|year)",
  "ruled out for the (season|year)",
  "miss the (entire|whole|rest of the) (season|year)",
  "(won't|will not) (return|play) (this|again this) season",
  "stepping away from basketball",
  "\\bretire",
].join("|"), "i");

const WORD_NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12 };
const num = (s: string) => (/^\d+$/.test(s) ? parseInt(s, 10) : WORD_NUM[s.toLowerCase()] ?? NaN);

/** Days out implied by phrases like "two-to-four weeks", "6-8 weeks", "a month", "several months". */
function timelineDays(text: string): number | null {
  const n = "(\\d+|one|two|three|four|five|six|seven|eight|nine|ten|twelve)";
  const range = new RegExp(`${n}(?:[- ]?(?:to|-|or)[- ]?${n})?[- ](week|month)s?`, "i").exec(text);
  if (range) {
    const a = num(range[1]), b = range[2] ? num(range[2]) : a;
    const mid = (a + (Number.isNaN(b) ? a : b)) / 2;
    if (!Number.isNaN(mid)) return Math.round(mid * (range[3].toLowerCase() === "month" ? 30 : 7));
  }
  if (/several months|multiple months/i.test(text)) return 90;
  if (/a month|one month/i.test(text)) return 30;
  if (/\bmonths\b/i.test(text)) return 60;
  if (/a week|one week/i.test(text)) return 7;
  return null;
}

/** Vague phrases, used only when there is no timeline and no return date. */
function vagueDays(text: string): number | null {
  if (/several weeks|multiple weeks|extended period|indefinitely|extended absence/i.test(text)) return 35;
  if (/surgery/i.test(text)) return 42;
  return null;
}

/** ESPN fantasy roster status ("OUT", "DAY_TO_DAY", ...) -> injury-report wording. */
function normStatus(s: string | null | undefined): string {
  return (s ?? "").toLowerCase().replace(/_/g, "-").replace("injury-reserve", "out").trim();
}

export function availability(p: Player, today: string, season: string, espnStatus?: string | null): Availability {
  const s = normStatus(p.inj?.s ?? espnStatus);
  const text = [p.inj?.c, p.inj?.l].filter(Boolean).join(" ");
  const end = seasonEnd(season);
  const daysLeft = Math.max(1, daysBetween(today, end));
  const toGames = (days: number) => Math.min(p.rosG, Math.round(p.rosG * Math.min(1, Math.max(0, days) / daysLeft)));

  if (!s || s === "active") return { kind: "healthy", gamesOut: 0, returnEst: null, label: "Healthy" };

  if (s.includes("susp")) {
    const m = /(\d+)[- ]game/i.exec(text);
    const g = Math.min(p.rosG, m ? parseInt(m[1], 10) : 3);
    return { kind: "susp", gamesOut: g, returnEst: null, label: `Suspended (~${g} games)` };
  }

  if (s === "out") {
    const r = p.inj?.r?.slice(0, 10) ?? null;
    if (SEASON_RE.test(text) || (r && r >= end) || /torn (acl|achilles)|ruptured achilles/i.test(text)) {
      return { kind: "season", gamesOut: p.rosG, returnEst: null, label: "Out for the season" };
    }
    // Timeline in the news beats ESPN's return date, which is often a placeholder.
    let days = timelineDays(text);
    if (days == null && r) {
      const d = daysBetween(today, r);
      days = d > 0 ? d : 7;                 // return date already passed but still Out -> about a week more
    }
    if (days == null) days = vagueDays(text) ?? 7;
    const ret = addDays(today, days);
    const g = toGames(days);
    if (ret >= end || g >= p.rosG) return { kind: "season", gamesOut: p.rosG, returnEst: null, label: "Out for the season" };
    const weeks = Math.max(1, Math.round(days / 7));
    const span = days < 7 ? `~${days} day${days > 1 ? "s" : ""}` : `~${weeks} wk${weeks > 1 ? "s" : ""}`;
    return {
      kind: days >= 21 ? "long" : "short", gamesOut: g, returnEst: ret,
      label: `Out ${span} (~${g} game${g === 1 ? "" : "s"})`,
    };
  }

  const g = s.includes("doubt") ? 1.5 : s.includes("quest") ? 0.6 : s.includes("prob") ? 0.1 : 1;
  return { kind: "dtd", gamesOut: g, returnEst: null, label: s.includes("prob") ? "Probable" : s.includes("quest") ? "Questionable" : s.includes("doubt") ? "Doubtful" : "Day-to-day" };
}

/** Production we expect per game when he plays: model projection blended with season and recent form. */
export function formPerGame(v: PlayerView): number {
  const base = v.perGame ?? v.avgFp;
  const recent = v.l5 ?? v.avgFp;
  return 0.6 * base + 0.25 * v.avgFp + 0.15 * recent;
}

export interface Valuation {
  avail: Availability;
  form: number;          // FP per game when playing
  games: number;         // expected games he plays rest of season
  ros: number;           // rest-of-season expected FP
}

export function valuePlayer(v: PlayerView, today: string, season: string, espnStatus?: string | null): Valuation {
  const avail = availability(v.p, today, season, espnStatus);
  const form = formPerGame(v);
  // Healthy but out of the rotation (G League, DNPs): the projections' play chance says so.
  const nextP = v.games.slice(0, 5).map((g) => g.p);
  const rotation = avail.kind === "healthy" && nextP.length ? nextP.reduce((a, b) => a + b, 0) / nextP.length : 1;
  // Injury risk: share of the *remaining* games we expect him to miss on top of known absences.
  const durability = 1 - 0.12 * Math.min(1, (v.p.risk ?? 20) / 100);
  const games = Math.max(0, v.p.rosG - avail.gamesOut) * rotation * durability;
  return { avail, form, games, ros: avail.kind === "season" ? 0 : form * games };
}

// ---------------------------------------------------------------- injury opportunities
export interface Opportunity {
  playerId: number;
  because: { id: number; name: string; gamesOut: number; kind: AvailKind };
  minBefore: number; minSince: number;
  fpBefore: number; fpSince: number;
  gamesSince: number;
  uplift: number;        // extra FP per game we expect while the starter is out
}

/**
 * Who is getting more minutes because a key teammate is out for weeks or the season?
 * Compares each teammate's games since the injured player last played with his games before.
 */
export function findOpportunities(views: PlayerView[], today: string, season: string): Map<number, Opportunity> {
  const out = new Map<number, Opportunity>();
  const byTeam = new Map<string, PlayerView[]>();
  for (const v of views) byTeam.set(v.p.team, [...(byTeam.get(v.p.team) ?? []), v]);
  const minIdx = 0; // MIN is the first stat
  for (const star of views) {
    const a = availability(star.p, today, season);
    if (a.kind !== "long" && a.kind !== "season") continue;
    const starMin = star.p.avg[minIdx] ?? 0;
    if (starMin < 22 || star.avgFp < 18) continue;   // only absences that free real minutes
    const since = star.p.lastGame;
    for (const t of byTeam.get(star.p.team) ?? []) {
      if (t.p.id === star.p.id) continue;
      const after = t.fpLog.filter((g) => g.d > since);
      const before = t.fpLog.filter((g) => g.d <= since);
      if (after.length < 3 || before.length < 3) continue;
      const m = (xs: number[]) => xs.reduce((x, y) => x + y, 0) / xs.length;
      const minB = m(before.map((g) => g.min)), minA = m(after.map((g) => g.min));
      const fpB = m(before.map((g) => g.fp)), fpA = m(after.map((g) => g.fp));
      if (minA - minB < 4 || fpA - fpB < 3) continue;
      const uplift = Math.max(0, 0.7 * (fpA - formPerGame(t)));
      const prev = out.get(t.p.id);
      if (!prev || uplift > prev.uplift) {
        out.set(t.p.id, {
          playerId: t.p.id, because: { id: star.p.id, name: star.p.name, gamesOut: a.gamesOut, kind: a.kind },
          minBefore: minB, minSince: minA, fpBefore: fpB, fpSince: fpA, gamesSince: after.length, uplift,
        });
      }
    }
  }
  return out;
}

/** ROS value including the extra production from an injury opportunity. */
export function rosWithOpportunity(val: Valuation, opp: Opportunity | undefined, rosG: number): number {
  if (!opp || val.avail.kind === "season") return val.ros;
  const games = Math.min(opp.because.gamesOut, rosG) * (val.games / Math.max(1, rosG));
  return val.ros + opp.uplift * games;
}
