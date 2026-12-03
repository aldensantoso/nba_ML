"use client";

import Link from "next/link";
import { useState } from "react";
import { DataBanner, InjuryBadge, Loading, Risk, SortTable, Spark, Trend, fmt, type Col } from "@/components/ui";
import type { PlayerView } from "@/lib/analysis";
import { useFantasy } from "@/lib/useFantasy";

export default function Players() {
  const { data, error, views, lg } = useFantasy();
  const [q, setQ] = useState("");
  const [team, setTeam] = useState("");
  const [minGp, setMinGp] = useState(5);
  if (!data) return <Loading error={error} />;
  const S = data.meta.stats;
  const idx = (k: string) => S.indexOf(k as (typeof S)[number]);
  const rows = views.filter((v) =>
    (!q || v.p.name.toLowerCase().includes(q.toLowerCase())) && (!team || v.p.team === team) && v.p.gp >= minGp);
  const teams = Array.from(new Set(data.players.map((p) => p.team))).sort();
  const avgStat = (v: PlayerView, k: string) => v.p.avg[idx(k)];

  const cols: Col<PlayerView>[] = [
    { key: "name", label: "Player", sort: (v) => v.p.name,
      render: (v) => <><Link href={`/players/${v.p.id}`}>{v.p.name}</Link><span className="sub">{v.p.team} {v.p.pos ?? ""}</span><InjuryBadge p={v.p} /></> },
    { key: "age", label: "Age", num: true, sort: (v) => v.p.age, render: (v) => fmt(v.p.age, 0) },
    { key: "gp", label: "GP", num: true, sort: (v) => v.p.gp, render: (v) => v.p.gp },
    { key: "min", label: "Min", num: true, sort: (v) => avgStat(v, "MIN"), render: (v) => fmt(avgStat(v, "MIN")) },
    { key: "avg", label: "FP/G", num: true, sort: (v) => v.avgFp, render: (v) => <b>{fmt(v.avgFp)}</b> },
    { key: "l3", label: "L3", num: true, sort: (v) => v.l3, render: (v) => fmt(v.l3) },
    { key: "l5", label: "L5", num: true, sort: (v) => v.l5, render: (v) => fmt(v.l5) },
    { key: "l10", label: "L10", num: true, sort: (v) => v.l10, render: (v) => fmt(v.l10) },
    { key: "t", label: "Trend", num: true, sort: (v) => v.trend, render: (v) => <Trend v={v.trend} /> },
    { key: "sp", label: "Last 10", render: (v) => <Spark values={v.fpLog.slice(-10).map((g) => g.fp)} width={90} /> },
    { key: "pg", label: "Proj/G", num: true, title: "Model projection per game, next few games", sort: (v) => v.perGame, render: (v) => fmt(v.perGame) },
    { key: "n7", label: "Next 7d", num: true, sort: (v) => v.n7Xfp, render: (v) => fmt(v.n7Xfp) },
    { key: "usg", label: "Usg/36", num: true, title: "Shots + FT trips + turnovers per 36 min (last 10)", sort: (v) => v.p.shot.usg36, render: (v) => fmt(v.p.shot.usg36) },
    { key: "ts", label: "TS%", num: true, sort: (v) => v.p.shot.ts, render: (v) => (v.p.shot.ts == null ? "–" : (v.p.shot.ts * 100).toFixed(0)) },
    { key: "3r", label: "3PA rate", num: true, sort: (v) => v.p.shot.fg3aRate, render: (v) => (v.p.shot.fg3aRate == null ? "–" : (v.p.shot.fg3aRate * 100).toFixed(0) + "%") },
    { key: "ros", label: "ROS", num: true, sort: (v) => v.ros, render: (v) => fmt(v.ros, 0) },
    { key: "risk", label: "Inj. risk", sort: (v) => v.p.risk, render: (v) => <Risk v={v.p.risk} /> },
  ];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Players</h1>
          <p className="muted">Fantasy points use {lg.scoring.source === "league" ? `${lg.league?.name} scoring` : "ESPN default points scoring"}. Click a column to sort.</p>
        </div>
      </div>
      <DataBanner meta={data.meta} />
      <div className="controls">
        <input placeholder="Search player" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={team} onChange={(e) => setTeam(e.target.value)}>
          <option value="">All teams</option>
          {teams.map((t) => <option key={t}>{t}</option>)}
        </select>
        <label className="small muted">Min games <input type="number" min={0} style={{ width: 64 }} value={minGp}
          onChange={(e) => setMinGp(Number(e.target.value) || 0)} /></label>
        <span className="small muted">{rows.length} players</span>
      </div>
      <div className="card flush">
        <SortTable<PlayerView> rows={rows} cols={cols} rowKey={(v) => v.p.id} initial={{ key: "avg", desc: true }} limit={250} />
      </div>
    </>
  );
}
