"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { DataBanner, InjuryBadge, Loading, Risk, SortTable, Trend, fmt, type Col } from "@/components/ui";
import { findPlayer, type PlayerView } from "@/lib/analysis";
import { shortDate } from "@/lib/dates";
import { IR } from "@/lib/league";
import { useFantasy } from "@/lib/useFantasy";

export default function Waivers() {
  const { data, error, lg, views, index, byId, start, end } = useFantasy();
  const [q, setQ] = useState("");
  const [pos, setPos] = useState("");
  const [healthy, setHealthy] = useState(true);
  const [mode, setMode] = useState<"week" | "ros">("week");

  const { pool, mine } = useMemo(() => {
    if (!data || !index) return { pool: [] as PlayerView[], mine: [] as PlayerView[] };
    const taken = new Set<number>();
    const mineIds: number[] = [];
    for (const t of lg.league?.teams ?? []) {
      for (const e of t.roster) {
        const p = findPlayer(index, e.espnId, e.name);
        if (!p) continue;
        taken.add(p.id);
        if (t.id === lg.myTeam?.id && e.slotId !== IR) mineIds.push(p.id);
      }
    }
    return {
      pool: views.filter((v) => !taken.has(v.p.id) && v.perGame != null),
      mine: mineIds.map((id) => byId.get(id)).filter((v): v is PlayerView => !!v),
    };
  }, [data, index, lg.league, lg.myTeam, views, byId]);

  if (!data) return <Loading error={error} />;

  const metric = (v: PlayerView) => (mode === "week" ? v.winXfp : v.ros ?? 0);
  const drop = [...mine].sort((a, b) => metric(a) - metric(b))[0] ?? null;
  const positions = Array.from(new Set(data.players.map((p) => p.pos).filter(Boolean))).sort() as string[];
  const rows = pool.filter((v) =>
    (!q || v.p.name.toLowerCase().includes(q.toLowerCase())) &&
    (!pos || (v.p.pos ?? "").includes(pos)) &&
    (!healthy || !v.p.inj || !/out|susp/i.test(v.p.inj.s)));

  const cols: Col<PlayerView>[] = [
    { key: "name", label: "Player", sort: (v) => v.p.name,
      render: (v) => <><Link href={`/players/${v.p.id}`}>{v.p.name}</Link><span className="sub">{v.p.team} {v.p.pos ?? ""}</span><InjuryBadge p={v.p} /></> },
    { key: "wg", label: "Wk G", num: true, sort: (v) => v.winGames, render: (v) => v.winGames },
    { key: "wx", label: "Wk proj", num: true, title: "Expected FP rest of this fantasy week", sort: (v) => v.winXfp, render: (v) => <b>{fmt(v.winXfp)}</b> },
    { key: "n7", label: "Next 7d", num: true, sort: (v) => v.n7Xfp, render: (v) => fmt(v.n7Xfp) },
    { key: "pg", label: "Proj/G", num: true, title: "Projected FP per game if he plays", sort: (v) => v.perGame, render: (v) => fmt(v.perGame) },
    { key: "l5", label: "L5", num: true, sort: (v) => v.l5, render: (v) => fmt(v.l5) },
    { key: "avg", label: "Season", num: true, sort: (v) => v.avgFp, render: (v) => fmt(v.avgFp) },
    { key: "t", label: "Trend", num: true, sort: (v) => v.trend, render: (v) => <Trend v={v.trend} /> },
    { key: "min", label: "Min", num: true, title: "Projected minutes next game", sort: (v) => v.next?.s[0] ?? null, render: (v) => fmt(v.next?.s[0] ?? null, 0) },
    { key: "ros", label: "ROS", num: true, sort: (v) => v.ros, render: (v) => fmt(v.ros, 0) },
    { key: "risk", label: "Inj. risk", sort: (v) => v.p.risk, render: (v) => <Risk v={v.p.risk} /> },
  ];
  if (drop) {
    cols.splice(1, 0, {
      key: "gain", label: `vs ${drop.p.name.split(" ").slice(-1)[0]}`, num: true,
      title: `Gain over your weakest player (${drop.p.name}) by ${mode === "week" ? "rest-of-week" : "rest-of-season"} value`,
      sort: (v) => metric(v) - metric(drop),
      render: (v) => { const d = metric(v) - metric(drop); return <span className={d > 0 ? "good" : "muted"}>{d > 0 ? "+" : ""}{fmt(d, mode === "week" ? 1 : 0)}</span>; },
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
        <div className="banner info">
          Your weakest player by {mode === "week" ? "rest-of-week" : "rest-of-season"} value: <b>{drop.p.name}</b> ({fmt(metric(drop), mode === "week" ? 1 : 0)}).
          The &quot;vs&quot; column shows how much each free agent would add in his place.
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
