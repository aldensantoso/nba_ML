/**
 * Trade suggestions for an ESPN points league.
 *
 * Each player gets a rest-of-season value (form x games he will actually play, see value.ts), plus the
 * extra production from filling in for an injured teammate. A trade is scored for each side by:
 *   1. Value over replacement: what the players are worth above the best free agents, after
 *      roster limits (getting 2-for-1 opens a spot; getting 1-for-2 forces a drop).
 *   2. Lineup gain over the next 14 days: the best daily lineup is re-solved with the new roster, so
 *      positions (team fit), how many games each team plays, opponents and current injuries all count.
 * What the other manager *sees* is estimated from season averages and recent box scores, with
 * injured players discounted, which is roughly how most people judge trades.
 */
import { findPlayer, type PlayerIndex, type PlayerView } from "./analysis";
import { addDays } from "./dates";
import { BENCH, IR, type League, type LeagueTeam, type RosterEntry } from "./league";
import { planWeek, type RosterRow } from "./teamproj";
import { findOpportunities, rosWithOpportunity, valuePlayer, type Opportunity, type Valuation } from "./value";

export interface TradePlayer {
  e: RosterEntry;
  v: PlayerView;
  teamId: number;
  val: Valuation;
  opp?: Opportunity;
  ros: number;           // our rest-of-season value (with opportunity)
  seen: number;          // what a typical manager thinks he's worth rest of season
  sched14: { games: number; fp: number };  // next 14 days: games and expected FP
  tags: { text: string; tone: "good" | "bad" | "warn" | "acc" | "" ; tip?: string }[];
}

export interface Side { teamId: number; vorp: number; seen: number; near: number; dropped: TradePlayer[] }
export interface TradeEval {
  give: TradePlayer[]; get: TradePlayer[]; partner: LeagueTeam;
  me: Side; them: Side;
  score: number;         // what we rank by (for me)
  accept: "likely" | "possible" | "long shot";
  notes: string[];
}

export interface Market {
  players: TradePlayer[];
  byTeam: Map<number, TradePlayer[]>;
  replacement: number;   // ROS value of a typical waiver pickup
  seenReplacement: number;
  freeAgents: PlayerView[];
}

const NEAR_DAYS = 14;

export function buildMarket(league: League, ix: PlayerIndex, views: PlayerView[], byId: Map<number, PlayerView>,
  today: string, season: string): Market {
  const opps = findOpportunities(views, today, season);
  const taken = new Set<number>();
  const players: TradePlayer[] = [];
  const nearEnd = addDays(today, NEAR_DAYS - 1);
  for (const t of league.teams) {
    for (const e of t.roster) {
      const p = findPlayer(ix, e.espnId, e.name);
      const v = p ? byId.get(p.id) : undefined;
      if (!v) continue;
      taken.add(v.p.id);
      players.push(makePlayer(e, v, t.id, today, season, opps.get(v.p.id), nearEnd));
    }
  }
  // Replacement level: about the 3rd-best free agent (the best one may get claimed first).
  const freeAgents = views.filter((v) => !taken.has(v.p.id) && v.perGame != null);
  const faRos = freeAgents.map((v) => rosWithOpportunity(v.val, opps.get(v.p.id), v.p.rosG)).sort((a, b) => b - a);
  const faSeen = freeAgents.map(seenValue).sort((a, b) => b - a);
  const byTeam = new Map<number, TradePlayer[]>();
  for (const tp of players) byTeam.set(tp.teamId, [...(byTeam.get(tp.teamId) ?? []), tp]);
  return { players, byTeam, replacement: faRos[2] ?? 0, seenReplacement: faSeen[2] ?? 0, freeAgents };
}

/** Season average and last 5, at full health, minus a discount for anyone currently injured. */
function seenValue(v: PlayerView): number {
  const perG = 0.65 * v.avgFp + 0.35 * (v.l5 ?? v.avgFp);
  const s = (v.p.inj?.s ?? "").toLowerCase();
  const injuredNow = /out|susp/.test(s) ? 0.55 : s ? 0.9 : 1;
  return perG * v.p.rosG * 0.92 * injuredNow;
}

function makePlayer(e: RosterEntry, v: PlayerView, teamId: number, today: string, season: string,
  opp: Opportunity | undefined, nearEnd: string): TradePlayer {
  const val = valuePlayer(v, today, season, e.injuryStatus);
  const ros = rosWithOpportunity(val, opp, v.p.rosG);
  const near = v.games.filter((g) => g.d >= today && g.d <= nearEnd);
  const tp: TradePlayer = {
    e, v, teamId, val, opp, ros, seen: seenValue(v),
    sched14: { games: near.filter((g) => g.p > 0).length, fp: near.reduce((a, g) => a + g.xfp, 0) },
    tags: [],
  };
  const a = val.avail;
  if (a.kind === "season") tp.tags.push({ text: "Out for season", tone: "bad" });
  else if (a.kind === "long") tp.tags.push({ text: a.label, tone: "warn", tip: "Long absence, but he keeps the value of the games after he returns" });
  else if (a.kind === "short" || a.kind === "dtd") tp.tags.push({ text: a.label, tone: "warn" });
  if (opp) tp.tags.push({
    text: `Fills in for ${opp.because.name.split(" ").slice(-1)[0]}`, tone: "acc",
    tip: `Since ${opp.because.name} went out (${opp.because.kind === "season" ? "for the season" : `~${opp.because.gamesOut} more games`}): ` +
      `${opp.minBefore.toFixed(0)} → ${opp.minSince.toFixed(0)} min, ${opp.fpBefore.toFixed(0)} → ${opp.fpSince.toFixed(0)} FP/G over ${opp.gamesSince} games`,
  });
  if (v.trend != null && v.trend > 5) tp.tags.push({ text: "Hot streak", tone: "good", tip: `Last 5: ${v.l5?.toFixed(1)} vs ${v.avgFp.toFixed(1)} season` });
  if (v.trend != null && v.trend < -5 && a.kind === "healthy") tp.tags.push({ text: "Slumping", tone: "bad", tip: `Last 5: ${v.l5?.toFixed(1)} vs ${v.avgFp.toFixed(1)} season` });
  if ((v.p.risk ?? 0) >= 55) tp.tags.push({ text: "High injury risk", tone: "bad", tip: `Risk ${v.p.risk}/100` });
  // Market gaps: where what managers see differs most from what we expect.
  if (tp.seen > 0 && ros > tp.seen * 1.2 && ros - tp.seen > 150) tp.tags.push({ text: "Buy low", tone: "good", tip: "Worth more than his season numbers or injury status suggest" });
  if (tp.seen > 0 && ros < tp.seen * 0.8 && tp.seen - ros > 150) tp.tags.push({ text: "Sell high", tone: "warn", tip: "Managers will value him more than we expect him to produce" });
  return tp;
}

// ---------------------------------------------------------------- scoring one trade for one side
function sideAfter(roster: TradePlayer[], out: TradePlayer[], inc: TradePlayer[]): { after: TradePlayer[]; dropped: TradePlayer[] } {
  const outIds = new Set(out.map((p) => p.v.p.id));
  const kept = roster.filter((p) => !outIds.has(p.v.p.id));
  const activeBefore = roster.filter((p) => p.e.slotId !== IR).length;
  const incoming = inc.map((p) => ({ ...p, e: { ...p.e, slotId: BENCH } }));
  let after = [...kept, ...incoming];
  const dropped: TradePlayer[] = [];
  // Over the roster limit? Drop the least valuable non-IR players (never one we just got).
  const incIds = new Set(inc.map((p) => p.v.p.id));
  while (after.filter((p) => p.e.slotId !== IR).length > activeBefore) {
    const cand = after.filter((p) => p.e.slotId !== IR && !incIds.has(p.v.p.id)).sort((a, b) => a.ros - b.ros)[0];
    if (!cand) break;
    dropped.push(cand);
    after = after.filter((p) => p !== cand);
  }
  return { after, dropped };
}

const vorp = (ps: TradePlayer[], repl: number) => ps.reduce((a, p) => a + Math.max(0, p.ros - repl), 0);
const seenVorp = (ps: TradePlayer[], repl: number) => ps.reduce((a, p) => a + Math.max(0, p.seen - repl), 0);

const baseNear = new WeakMap<TradePlayer[], number>();
function nearBase(ps: TradePlayer[], league: League, today: string): number {
  let v = baseNear.get(ps);
  if (v == null) { v = nearTerm(ps, league, today); baseNear.set(ps, v); }
  return v;
}

function nearTerm(ps: TradePlayer[], league: League, today: string): number {
  const rows: RosterRow[] = ps.map((p) => ({ e: p.e, v: p.v }));
  return planWeek(rows, league, today, addDays(today, NEAR_DAYS - 1)).reduce((a, d) => a + d.total, 0);
}

export function evaluate(m: Market, league: League, myId: number, partnerId: number,
  give: TradePlayer[], get: TradePlayer[], today: string, withNear = true): TradeEval {
  const mine = m.byTeam.get(myId) ?? [], theirs = m.byTeam.get(partnerId) ?? [];
  const partner = league.teams.find((t) => t.id === partnerId)!;
  const a = sideAfter(mine, give, get), b = sideAfter(theirs, get, give);
  // An opened roster spot gets filled with a replacement-level pickup (worth ~0 over replacement).
  const me: Side = {
    teamId: myId,
    vorp: vorp(a.after, m.replacement) - vorp(mine, m.replacement),
    seen: seenVorp(a.after, m.seenReplacement) - seenVorp(mine, m.seenReplacement),
    near: withNear ? nearTerm(a.after, league, today) - nearBase(mine, league, today) : 0,
    dropped: a.dropped,
  };
  const them: Side = {
    teamId: partnerId,
    vorp: vorp(b.after, m.replacement) - vorp(theirs, m.replacement),
    seen: seenVorp(b.after, m.seenReplacement) - seenVorp(theirs, m.seenReplacement),
    near: withNear ? nearTerm(b.after, league, today) - nearBase(theirs, league, today) : 0,
    dropped: b.dropped,
  };
  const involved = [...give, ...get].reduce((s, p) => s + Math.max(p.seen - m.seenReplacement, 0), 0) || 1;
  const theirView = them.seen / involved;   // relative change as they'd see it
  const accept = theirView >= -0.02 ? "likely" : theirView >= -0.12 ? "possible" : "long shot";
  const notes: string[] = [];
  for (const p of get) {
    if (p.opp) notes.push(`${p.v.p.name} has taken over minutes from ${p.opp.because.name}`);
    if ((p.val.avail.kind === "long" || p.val.avail.kind === "short") && p.val.avail.gamesOut >= 2) notes.push(`${p.v.p.name} is hurt now (${p.val.avail.label}) — buy-low window`);
  }
  for (const p of give) if (p.tags.some((t) => t.text === "Sell high")) notes.push(`Selling ${p.v.p.name} near his peak`);
  if (get.length < give.length) notes.push("Consolidation: frees a roster spot for a waiver pickup");
  if (a.dropped.length) notes.push(`You'd drop ${a.dropped.map((p) => p.v.p.name).join(", ")} to make room`);
  return { give, get, partner, me, them, score: me.vorp + 0.5 * me.near, accept, notes };
}

// ---------------------------------------------------------------- search
function* combos<T>(xs: T[], k: number): Generator<T[]> {
  if (k === 1) { for (const x of xs) yield [x]; return; }
  for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++) yield [xs[i], xs[j]];
}

export function suggestTrades(m: Market, league: League, myId: number, today: string,
  opts: { maxResults?: number; partnerId?: number | null; minAccept?: "likely" | "possible" | "long shot" } = {}): TradeEval[] {
  const mine = (m.byTeam.get(myId) ?? []).filter((p) => p.val.avail.kind !== "season");
  const myTop = [...mine].sort((a, b) => b.ros - a.ros).slice(0, 11);
  const rank = { likely: 2, possible: 1, "long shot": 0 } as const;
  const minRank = rank[opts.minAccept ?? "possible"];
  const prelim: TradeEval[] = [];
  for (const t of league.teams) {
    if (t.id === myId || (opts.partnerId != null && t.id !== opts.partnerId)) continue;
    const theirs = (m.byTeam.get(t.id) ?? []).filter((p) => p.val.avail.kind !== "season");
    const theirTop = [...theirs].sort((a, b) => b.ros - a.ros).slice(0, 10);
    for (const [ng, nt] of [[1, 1], [2, 1], [1, 2], [2, 2]] as const) {
      const gPool = ng === 1 ? mine : myTop.slice(0, 9);
      const tPool = nt === 1 ? theirs : theirTop.slice(0, 9);
      for (const give of combos(gPool, ng)) {
        for (const get of combos(tPool, nt)) {
          const ev = evaluate(m, league, myId, t.id, give, get, today, false);
          if (ev.me.vorp <= 25 || rank[ev.accept] < minRank) continue;
          prelim.push(ev);
        }
      }
    }
  }
  // Re-score the most promising ones with the 14-day lineup simulation (fit, schedule, injuries).
  prelim.sort((a, b) => b.me.vorp - a.me.vorp);
  const seen = new Set<string>();
  const out: TradeEval[] = [];
  for (const ev of prelim.slice(0, 160)) {
    const full = evaluate(m, league, myId, ev.partner.id, ev.give, ev.get, today, true);
    if (full.score <= 0) continue;
    const key = full.give.map((p) => p.v.p.id).sort().join(",") + ">" + full.get.map((p) => p.v.p.id).sort().join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(full);
  }
  out.sort((a, b) => b.score - a.score);
  // Keep the list varied: at most 3 suggestions built around the same player we receive.
  const perTarget = new Map<number, number>();
  const varied: TradeEval[] = [];
  for (const ev of out) {
    const k = ev.get[0].v.p.id;
    if ((perTarget.get(k) ?? 0) >= 3) continue;
    perTarget.set(k, (perTarget.get(k) ?? 0) + 1);
    varied.push(ev);
    if (varied.length >= (opts.maxResults ?? 25)) break;
  }
  return varied;
}
