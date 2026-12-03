"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import LeagueGate from "@/components/LeagueGate";
import { DataBanner, InjuryBadge, Loading, Risk, SortTable, Spark, Trend, fmt, type Col } from "@/components/ui";
import { shortDate } from "@/lib/dates";
import { BENCH, IR, SLOT_NAMES } from "@/lib/league";
import { planWeek, rosterRows, type RosterRow } from "@/lib/teamproj";
import { useFantasy } from "@/lib/useFantasy";

export default function MyTeam() {
  const f = useFantasy();
  const { data, lg } = f;
  if (!data) return <Loading error={f.error} />;
  return (
    <>
      <DataBanner meta={data.meta} />
      <LeagueGate lg={lg}><TeamView f={f} /></LeagueGate>
    </>
  );
}

function TeamView({ f }: { f: ReturnType<typeof useFantasy> }) {
  const { lg, index, byId, start, end } = f;
  const league = lg.league!, team = lg.myTeam!;
  const rows = useMemo(() => rosterRows(team, index!, byId), [team, index, byId]);
  const plan = useMemo(() => planWeek(rows, league, start, end), [rows, league, start, end]);
  const [day, setDay] = useState(start);
  const today = plan.find((p) => p.day === day) ?? plan[0];
  const byEspn = new Map(rows.map((r) => [r.e.espnId, r]));
  const weekTotal = plan.reduce((a, p) => a + p.total, 0);
  const startersToday = new Set(today?.lineup.slots.map((s) => s.key));
  const benchWithGames = rows.filter((r) => r.v?.games.some((g) => g.d === day && g.p > 0) && !startersToday.has(r.e.espnId) && r.e.slotId !== IR);
  const unmatched = rows.filter((r) => !r.v);

  const cols: Col<RosterRow>[] = [
    { key: "slot", label: "Slot", sort: (r) => (r.e.slotId === IR ? 99 : r.e.slotId === BENCH ? 50 : r.e.slotId),
      render: (r) => <span className="badge slot">{SLOT_NAMES[r.e.slotId] ?? r.e.slotId}</span> },
    { key: "name", label: "Player", sort: (r) => r.e.name,
      render: (r) => <>{r.v ? <Link href={`/players/${r.v.p.id}`}>{r.e.name}</Link> : r.e.name}
        <span className="sub">{r.e.proTeam}</span><InjuryBadge p={r.v?.p ?? null} espnStatus={r.e.injuryStatus} /></> },
    { key: "next", label: "Next", render: (r) => r.v?.next ? <span className="small">{shortDate(r.v.next.d).replace(/^\w+, /, "")} {r.v.next.h ? "vs" : "@"} {r.v.next.o}</span> : <span className="muted">–</span> },
    { key: "proj", label: "Proj next", num: true, title: "Expected FP next game (x chance he plays)", sort: (r) => r.v?.next?.xfp ?? null, render: (r) => <b>{fmt(r.v?.next?.xfp)}</b> },
    { key: "l3", label: "L3", num: true, sort: (r) => r.v?.l3 ?? null, render: (r) => fmt(r.v?.l3) },
    { key: "l5", label: "L5", num: true, sort: (r) => r.v?.l5 ?? null, render: (r) => fmt(r.v?.l5) },
    { key: "l10", label: "L10", num: true, sort: (r) => r.v?.l10 ?? null, render: (r) => fmt(r.v?.l10) },
    { key: "avg", label: "Season", num: true, sort: (r) => r.v?.avgFp ?? null, render: (r) => fmt(r.v?.avgFp) },
    { key: "trend", label: "Trend", num: true, title: "Last-5 average minus season average", sort: (r) => r.v?.trend ?? null, render: (r) => <Trend v={r.v?.trend ?? null} /> },
    { key: "spark", label: "Last 10", render: (r) => <Spark values={(r.v?.fpLog ?? []).slice(-10).map((g) => g.fp)} width={90} /> },
    { key: "wg", label: "Wk G", num: true, title: "Games left this fantasy week", sort: (r) => r.v?.winGames ?? 0, render: (r) => r.v?.winGames ?? 0 },
    { key: "wx", label: "Wk proj", num: true, title: "Expected FP rest of week if always started", sort: (r) => r.v?.winXfp ?? 0, render: (r) => fmt(r.v?.winXfp) },
    { key: "ros", label: "ROS", num: true, title: "Rough rest-of-season value", sort: (r) => r.v?.ros ?? null, render: (r) => fmt(r.v?.ros, 0) },
    { key: "risk", label: "Inj. risk", sort: (r) => r.v?.p.risk ?? null, render: (r) => <Risk v={r.v?.p.risk ?? null} /> },
  ];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{team.name}</h1>
          <p className="muted">{league.name} · week ends {shortDate(end)}</p>
        </div>
        <select value={team.id} onChange={(e) => lg.setMyTeam(Number(e.target.value))}>
          {league.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </div>

      <div className="stat-tiles">
        <div className="tile"><div className="label">Projected rest of week</div><div className="value">{fmt(weekTotal, 0)}</div></div>
        <div className="tile"><div className="label">Player-games left</div><div className="value">{plan.reduce((a, p) => a + p.lineup.slots.filter((s) => s.key != null).length, 0)}</div></div>
        <div className="tile"><div className="label">Injured / questionable</div><div className="value">{rows.filter((r) => r.v?.p.inj || (r.e.injuryStatus && r.e.injuryStatus !== "ACTIVE")).length}</div></div>
      </div>

      <div className="grid grid-2" style={{ marginBottom: 16 }}>
        <div className="card flush">
          <h2>Best lineup</h2>
          <div className="controls" style={{ padding: "0 16px" }}>
            <div className="seg">
              {plan.map((p) => (
                <button key={p.day} className={p.day === day ? "on" : ""} onClick={() => setDay(p.day)}>
                  {shortDate(p.day).split(",")[0]} <span className="muted small">{p.withGames}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="table-wrap"><table>
            <thead><tr><th>Slot</th><th>Start</th><th className="num">Proj</th><th>Now in</th></tr></thead>
            <tbody>
              {today?.lineup.slots.map((s, i) => {
                const r = s.key != null ? byEspn.get(s.key) : null;
                const moved = r && r.e.slotId === BENCH;
                return (
                  <tr key={i}>
                    <td><span className="badge slot">{SLOT_NAMES[s.slotId]}</span></td>
                    <td className="name">{r ? r.e.name : <span className="muted">empty</span>}<InjuryBadge p={r?.v?.p ?? null} espnStatus={r?.e.injuryStatus} /></td>
                    <td className="num">{fmt(s.value)}</td>
                    <td className={moved ? "warn small" : "muted small"}>{r ? (moved ? "Bench → start" : SLOT_NAMES[r.e.slotId]) : ""}</td>
                  </tr>);
              })}
              {benchWithGames.length > 0 && <tr className="section"><td colSpan={4}>Has a game but sits</td></tr>}
              {benchWithGames.map((r) => (
                <tr key={r.e.espnId} className="dim"><td /><td className="name">{r.e.name}</td>
                  <td className="num">{fmt(r.v?.games.find((g) => g.d === day)?.xfp)}</td><td className="small">{SLOT_NAMES[r.e.slotId]}</td></tr>))}
            </tbody>
          </table></div>
          <p className="small muted" style={{ padding: "8px 16px" }}>Total {fmt(today?.total)} FP. &quot;Now in&quot; is your current ESPN slot (ESPN shows today&apos;s lineup).</p>
        </div>

        <div className="card">
          <h2>Rest of week by day</h2>
          {plan.map((p) => (
            <div key={p.day} style={{ display: "grid", gridTemplateColumns: "110px 1fr 60px", gap: 10, alignItems: "center", padding: "4px 0" }}>
              <span className="small">{shortDate(p.day)}</span>
              <div className="bar"><span style={{ width: `${Math.min(100, (p.total / Math.max(...plan.map((x) => x.total), 1)) * 100)}%`, background: "var(--accent)" }} /></div>
              <span className="num">{fmt(p.total, 0)}</span>
            </div>
          ))}
          {unmatched.length > 0 && <p className="small muted" style={{ marginTop: 10 }}>No projection for: {unmatched.map((r) => r.e.name).join(", ")}</p>}
        </div>
      </div>

      <div className="card flush">
        <h2>Roster</h2>
        <SortTable<RosterRow> rows={rows} cols={cols} rowKey={(r) => r.e.espnId} initial={{ key: "slot", desc: false }}
          rowClass={(r) => (r.e.slotId === IR ? "dim" : "")} />
      </div>
    </>
  );
}
