"use client";

import Link from "next/link";
import { DataBanner, InjuryBadge, InjuryNote, Loading, Risk, SortTable, Spark, Trend, fmt, type Col } from "@/components/ui";
import { shortDate } from "@/lib/dates";
import { useFantasy } from "@/lib/useFantasy";
import type { PlayerView } from "@/lib/analysis";

export default function Today() {
  const { data, error, lg, start, views } = useFantasy();
  if (!data) return <Loading error={error} />;
  const games = data.schedule.filter((g) => g.d === start);
  const tonight = views.filter((v) => v.next?.d === start && v.next.p > 0);
  const regulars = views.filter((v) => v.p.gp >= 5 && v.l5 != null && v.avgFp >= 15);
  const hot = [...regulars].sort((a, b) => (b.trend ?? 0) - (a.trend ?? 0)).slice(0, 10);
  const cold = [...regulars].sort((a, b) => (a.trend ?? 0) - (b.trend ?? 0)).slice(0, 10);
  const injured = views.filter((v) => v.p.inj && v.avgFp >= 12).sort((a, b) => b.avgFp - a.avgFp);
  const stream = [...data.teams].sort((a, b) => b.g7 - a.g7 || (b.sos7 ?? 0) - (a.sos7 ?? 0)).slice(0, 8);
  const rostered = new Set(lg.league?.teams.flatMap((t) => t.roster.map((r) => r.espnId)) ?? []);
  const m = data.meta.model;

  const name: Col<PlayerView> = {
    key: "name", label: "Player",
    render: (v) => <><Link href={`/players/${v.p.id}`}>{v.p.name}</Link><span className="sub">{v.p.team}</span><InjuryBadge p={v.p} />
      {lg.league && v.p.espnId != null && !rostered.has(v.p.espnId) && <span className="badge dtd" title="Free agent in your league">FA</span>}</>,
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{shortDate(start)}</h1>
          <p className="muted">
            {games.length} games · scoring: {lg.scoring.source === "league" ? lg.league?.name : "ESPN default points"}
            {!lg.league && <> · <Link href="/league" style={{ color: "var(--accent)" }}>connect your ESPN league →</Link></>}
          </p>
        </div>
      </div>
      <DataBanner meta={data.meta} />

      <div className="stat-tiles">
        <div className="tile"><div className="label">Games today</div><div className="value">{games.length}</div></div>
        <div className="tile"><div className="label">Players projected</div><div className="value">{tonight.length}</div></div>
        <div className="tile" title="Average miss per player-game on recent games the model never saw">
          <div className="label">Model error (FP/game)</div><div className="value">{fmt(m.fp_mae_model)}</div></div>
        <div className="tile"><div className="label">vs. last-10 average</div>
          <div className="value good">{m.fp_mae_l10 && m.fp_mae_model ? `${(100 * (1 - m.fp_mae_model / m.fp_mae_l10)).toFixed(0)}% better` : "–"}</div></div>
      </div>

      <div className="grid grid-2">
        <div className="card flush">
          <h2>Top projections today</h2>
          <SortTable<PlayerView> rows={tonight} rowKey={(v) => v.p.id} limit={20}
            initial={{ key: "x", desc: true }}
            cols={[
              name,
              { key: "opp", label: "Opp", render: (v) => <>{v.next!.h ? "vs" : "@"} {v.next!.o}{v.next!.b2b ? <span className="badge b2b">B2B</span> : null}</> },
              { key: "min", label: "Min", num: true, sort: (v) => v.next!.s[0], render: (v) => fmt(v.next!.s[0], 0) },
              { key: "x", label: "Proj FP", num: true, title: "Expected fantasy points (x chance he plays)", sort: (v) => v.next!.xfp, render: (v) => <b>{fmt(v.next!.xfp)}</b> },
              { key: "l5", label: "L5", num: true, sort: (v) => v.l5, render: (v) => fmt(v.l5) },
            ]} />
        </div>

        <div className="card flush span-2">
          <h2>Injury report (fantasy-relevant, {injured.length})</h2>
          <div className="scroll">
            <SortTable<PlayerView> rows={injured} rowKey={(v) => v.p.id} initial={{ key: "avg", desc: true }}
              cols={[
                name,
                { key: "c", label: "Report", wrap: true, render: (v) => <InjuryNote p={v.p} est={v.val.avail.kind === "healthy" ? null : v.val.avail.label} /> },
                { key: "avg", label: "Avg FP", num: true, sort: (v) => v.avgFp, render: (v) => fmt(v.avgFp) },
                { key: "risk", label: "Inj. risk", sort: (v) => v.p.risk, render: (v) => <Risk v={v.p.risk} /> },
              ]} />
          </div>
        </div>

        <div className="card flush">
          <h2>Heating up (last 5 vs season)</h2>
          <SortTable<PlayerView> rows={hot} rowKey={(v) => v.p.id}
            cols={[name,
              { key: "s", label: "Last 10", render: (v) => <Spark values={v.fpLog.slice(-10).map((g) => g.fp)} /> },
              { key: "avg", label: "Season", num: true, render: (v) => fmt(v.avgFp) },
              { key: "l5", label: "L5", num: true, render: (v) => fmt(v.l5) },
              { key: "t", label: "Δ", num: true, render: (v) => <Trend v={v.trend} /> }]} />
        </div>

        <div className="card flush">
          <h2>Cooling off</h2>
          <SortTable<PlayerView> rows={cold} rowKey={(v) => v.p.id}
            cols={[name,
              { key: "s", label: "Last 10", render: (v) => <Spark values={v.fpLog.slice(-10).map((g) => g.fp)} /> },
              { key: "avg", label: "Season", num: true, render: (v) => fmt(v.avgFp) },
              { key: "l5", label: "L5", num: true, render: (v) => fmt(v.l5) },
              { key: "t", label: "Δ", num: true, render: (v) => <Trend v={v.trend} /> }]} />
        </div>

        <div className="card flush">
          <h2>Streaming: most games next 7 days</h2>
          <div className="table-wrap"><table>
            <thead><tr><th>Team</th><th className="num">Games</th><th className="num">B2B (14d)</th><th>Opponents</th></tr></thead>
            <tbody>{stream.map((t) => (
              <tr key={t.tri}><td className="name">{t.tri}</td><td className="num">{t.g7}</td><td className="num">{t.b2b14}</td>
                <td className="small muted">{t.next.slice(0, t.g7).map((n) => n.o).join(", ")}</td></tr>))}
            </tbody></table></div>
        </div>

        <div className="card">
          <h2>Today&apos;s games</h2>
          {games.length ? games.map((g) => (
            <div key={g.g} style={{ display: "flex", justifyContent: "space-between", padding: "5px 0", borderBottom: "1px solid var(--line)" }}>
              <span>{g.a} @ {g.h}</span>
              <span className="muted small">
                {g.st === 3 ? `Final ${g.as}-${g.hs}` : g.t ? new Date(g.t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : ""}
              </span>
            </div>)) : <p className="muted">No games today.</p>}
        </div>
      </div>
    </>
  );
}
