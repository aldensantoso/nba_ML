"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { DataBanner, InjuryBadge, Loading, Risk, SortTable, Trend, fmt, type Col } from "@/components/ui";
import { findPlayer, type PlayerView } from "@/lib/analysis";
import { shortDate } from "@/lib/dates";
import { IR } from "@/lib/league";
import { useFantasy } from "@/lib/useFantasy";
import { findOpportunities, rosWithOpportunity, valuePlayer, type Valuation } from "@/lib/value";

interface Mine { v: PlayerView; val: Valuation; keep: number; why: string }

/** Why a rostered player's keep value is what it is, in a few words. */
function explain(v: PlayerView, val: Valuation): string {
  const a = val.avail;
  if (a.kind === "season") return "Out for the season: no value left this year";
  if (a.kind === "long" || a.kind === "short") return `${a.label}, then ~${fmt(val.form, 0)} FP/G for ${fmt(val.games, 0)} games: still valuable`;
  if (a.kind === "dtd" || a.kind === "susp") return `${a.label}: short absence, value barely changes`;
  if (v.trend != null && v.trend < -3) return `Underperforming: last 5 at ${fmt(v.l5, 0)} vs ${fmt(v.avgFp, 0)} season`;
  return `${fmt(val.form, 0)} FP/G over ~${fmt(val.games, 0)} games`;
}

export default function Waivers() {
  const { data, error, lg, views, index, byId, start, end } = useFantasy();
  const [q, setQ] = useState("");
  const [pos, setPos] = useState("");
  const [healthy, setHealthy] = useState(true);
  const [mode, setMode] = useState<"week" | "ros">("week");
  const season = data?.meta.season ?? "";

  const opps = useMemo(() => (data ? findOpportunities(views, start, season) : new Map()), [data, views, start, season]);

  const { pool, mine } = useMemo(() => {
    if (!data || !index) return { pool: [] as PlayerView[], mine: [] as Mine[] };
    const taken = new Set<number>();
    const mineRows: Mine[] = [];
    for (const t of lg.league?.teams ?? []) {
      for (const e of t.roster) {
        const p = findPlayer(index, e.espnId, e.name);
        if (!p) continue;
        taken.add(p.id);
        // IR players don't hold a bench spot, so dropping them doesn't open room for a pickup.
        if (t.id === lg.myTeam?.id && e.slotId !== IR) {
          const v = byId.get(p.id);
          if (!v) continue;
          const val = valuePlayer(v, start, season, e.injuryStatus);
          mineRows.push({ v, val, keep: rosWithOpportunity(val, opps.get(p.id), p.rosG), why: explain(v, val) });
        }
      }
    }
    return {
      pool: views.filter((v) => !taken.has(v.p.id) && v.perGame != null),
      mine: mineRows.sort((a, b) => a.keep - b.keep),
    };
  }, [data, index, lg.league, lg.myTeam, views, byId, start, season, opps]);

  if (!data) return <Loading error={error} />;

  // Who to drop is always decided by rest-of-season value, never by this week's games:
  // a star who is hurt for two weeks (or whose team just doesn't play today) is not droppable.
  const drop = mine[0] ?? null;
  const faRos = (v: PlayerView) => rosWithOpportunity(v.val, opps.get(v.p.id), v.p.rosG);
  const metric = (v: PlayerView) => (mode === "week" ? v.winXfp : faRos(v));
  const dropMetric = drop ? (mode === "week" ? drop.v.winXfp : drop.keep) : 0;
  const positions = Array.from(new Set(data.players.map((p) => p.pos).filter(Boolean))).sort() as string[];
  const rows = pool.filter((v) =>
    (!q || v.p.name.toLowerCase().includes(q.toLowerCase())) &&
    (!pos || (v.p.pos ?? "").includes(pos)) &&
    (!healthy || !v.p.inj || !/out|susp/i.test(v.p.inj.s)));

  const cols: Col<PlayerView>[] = [
    { key: "name", label: "Player", sort: (v) => v.p.name,
      render: (v) => {
        const o = opps.get(v.p.id);
        return <><Link href={`/players/${v.p.id}`}>{v.p.name}</Link><span className="sub">{v.p.team} {v.p.pos ?? ""}</span><InjuryBadge p={v.p} />
          {o && <span className="tag acc" style={{ marginLeft: 6 }} title={`Minutes ${fmt(o.minBefore, 0)} → ${fmt(o.minSince, 0)} and FP ${fmt(o.fpBefore, 0)} → ${fmt(o.fpSince, 0)} over ${o.gamesSince} games since ${o.because.name} went out`}>
            fills in for {o.because.name.split(" ").slice(-1)[0]}</span>}</>;
      } },
    { key: "wg", label: "Wk G", num: true, sort: (v) => v.winGames, render: (v) => v.winGames },
    { key: "wx", label: "Wk proj", num: true, title: "Expected FP rest of this fantasy week", sort: (v) => v.winXfp, render: (v) => <b>{fmt(v.winXfp)}</b> },
    { key: "n7", label: "Next 7d", num: true, sort: (v) => v.n7Xfp, render: (v) => fmt(v.n7Xfp) },
    { key: "pg", label: "Proj/G", num: true, title: "Projected FP per game if he plays", sort: (v) => v.perGame, render: (v) => fmt(v.perGame) },
    { key: "l5", label: "L5", num: true, sort: (v) => v.l5, render: (v) => fmt(v.l5) },
    { key: "avg", label: "Season", num: true, sort: (v) => v.avgFp, render: (v) => fmt(v.avgFp) },
    { key: "t", label: "Trend", num: true, sort: (v) => v.trend, render: (v) => <Trend v={v.trend} /> },
    { key: "min", label: "Min", num: true, title: "Projected minutes next game", sort: (v) => v.next?.s[0] ?? null, render: (v) => fmt(v.next?.s[0] ?? null, 0) },
    { key: "ros", label: "ROS", num: true, title: "Rest-of-season value: form x games he'll play (injuries, risk, and injury opportunities included)", sort: (v) => faRos(v), render: (v) => fmt(faRos(v), 0) },
    { key: "risk", label: "Inj. risk", sort: (v) => v.p.risk, render: (v) => <Risk v={v.p.risk} /> },
  ];
  if (drop) {
    cols.splice(1, 0, {
      key: "gain", label: `vs ${drop.v.p.name.split(" ").slice(-1)[0]}`, num: true,
      title: `Gain over your least valuable player (${drop.v.p.name}) by ${mode === "week" ? "rest-of-week" : "rest-of-season"} points`,
      sort: (v) => metric(v) - dropMetric,
      render: (v) => { const d = metric(v) - dropMetric; return <span className={d > 0 ? "good" : "muted"}>{d > 0 ? "+" : ""}{fmt(d, mode === "week" ? 1 : 0)}</span>; },
    });
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Waiver wire</h1>
          <p className="muted">
            {lg.league ? `${pool.length} unrostered players in ${lg.league.name}` : "All players (connect your league to hide rostered ones)"}
            {" · "}week ends {shortDate(end)}
          </p>
        </div>
      </div>
      <DataBanner meta={data.meta} />
      {drop && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h2>Least valuable on your roster</h2>
          <p>
            <b>{drop.v.p.name}</b> <span className="muted">· {drop.why} · ROS value {fmt(drop.keep, 0)}</span>
          </p>
          <p className="small muted">
            Ranked by rest-of-season value: expected FP per game × games he&apos;ll actually play. Season-ending injuries count as zero,
            underperformers count at their current form, and players hurt for days or weeks keep the value of the games they have left.
            The &quot;vs&quot; column shows what each free agent adds over him {mode === "week" ? "this week" : "for the rest of the season"}.
          </p>
          <div className="table-wrap"><table>
            <thead><tr><th>Next least valuable</th><th>Why</th><th className="num">ROS value</th></tr></thead>
            <tbody>{mine.slice(0, 4).map((m) => (
              <tr key={m.v.p.id} className={m === drop ? "" : "dim"}>
                <td className="name"><Link href={`/players/${m.v.p.id}`}>{m.v.p.name}</Link><InjuryBadge p={m.v.p} /></td>
                <td className="small" style={{ whiteSpace: "normal" }}>{m.why}</td>
                <td className="num">{fmt(m.keep, 0)}</td>
              </tr>))}
            </tbody>
          </table></div>
        </div>
      )}
      <div className="controls">
        <input placeholder="Search player" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={pos} onChange={(e) => setPos(e.target.value)}>
          <option value="">All positions</option>
          {positions.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
        <div className="seg">
          <button className={mode === "week" ? "on" : ""} onClick={() => setMode("week")}>This week (streaming)</button>
          <button className={mode === "ros" ? "on" : ""} onClick={() => setMode("ros")}>Rest of season</button>
        </div>
        <label className="small muted"><input type="checkbox" checked={healthy} onChange={(e) => setHealthy(e.target.checked)} /> hide OUT</label>
      </div>
      <div className="card flush">
        <SortTable<PlayerView> key={mode} rows={rows} cols={cols} rowKey={(v) => v.p.id} limit={150}
          initial={{ key: mode === "week" ? "wx" : "ros", desc: true }} />
      </div>
    </>
  );
}
