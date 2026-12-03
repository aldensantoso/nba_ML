"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { DataBanner, InjuryBadge, Loading, Risk, Trend, fmt } from "@/components/ui";
import { fantasyPoints } from "@/lib/scoring";
import { shortDate } from "@/lib/dates";
import { useFantasy } from "@/lib/useFantasy";

const SHOW = ["MIN", "PTS", "REB", "AST", "STL", "BLK", "TOV", "FG3M", "FGM", "FGA", "FTM", "FTA"] as const;

export default function PlayerPage() {
  const params = useParams<{ id: string }>();
  const { data, error, byId, lg } = useFantasy();
  if (!data) return <Loading error={error} />;
  const v = byId.get(Number(params?.id));
  if (!v) return <div className="card empty">Player not found. <Link href="/players">Back to players</Link></div>;
  const p = v.p, S = data.meta.stats;
  const idx = (k: string) => S.indexOf(k as (typeof S)[number]);
  const fpMax = Math.max(...v.fpLog.map((g) => g.fp), 1);

  return (
    <>
      <DataBanner meta={data.meta} />
      <div className="page-head">
        <div style={{ display: "flex", gap: 14, alignItems: "center" }}>
          {p.img && /* eslint-disable-next-line @next/next/no-img-element */ <img className="headshot" src={p.img} alt="" />}
          <div>
            <h1>{p.name}<InjuryBadge p={p} /></h1>
            <p className="muted">{p.team} · {p.pos ?? "–"} · age {fmt(p.age, 0)} · {p.gp} games this season</p>
            {p.inj && <p className="small warn">{p.inj.s}{p.inj.c ? ` — ${p.inj.c}` : ""}{p.inj.r ? ` (expected back ${p.inj.r})` : ""}</p>}
          </div>
        </div>
      </div>

      <div className="stat-tiles">
        <div className="tile"><div className="label">Season FP/G</div><div className="value">{fmt(v.avgFp)}</div></div>
        <div className="tile"><div className="label">Last 3 / 5 / 10</div><div className="value" style={{ fontSize: 18 }}>{fmt(v.l3)} / {fmt(v.l5)} / {fmt(v.l10)}</div></div>
        <div className="tile"><div className="label">Trend (L5 − season)</div><div className="value"><Trend v={v.trend} /></div></div>
        <div className="tile"><div className="label">Projected FP/G</div><div className="value">{fmt(v.perGame)}</div></div>
        <div className="tile"><div className="label">Injury risk</div><div className="value"><Risk v={p.risk} /></div></div>
      </div>

      <div className="grid grid-2" style={{ marginBottom: 16 }}>
        <div className="card">
          <h2>Fantasy points, last {v.fpLog.length} games</h2>
          <div style={{ display: "flex", alignItems: "flex-end", gap: 3, height: 140 }}>
            {v.fpLog.map((g) => (
              <div key={g.d} title={`${g.d} vs ${g.o}: ${g.fp.toFixed(1)} FP, ${g.min.toFixed(0)} min`}
                style={{ flex: 1, height: `${Math.max(2, (g.fp / fpMax) * 100)}%`, background: g.fp >= v.avgFp ? "var(--accent)" : "var(--panel-2)", borderRadius: "3px 3px 0 0", border: "1px solid var(--line)" }} />
            ))}
          </div>
          <p className="small muted" style={{ marginTop: 6 }}>Orange = above his season average ({fmt(v.avgFp)}).</p>
        </div>
        <div className="card">
          <h2>Profile (last 10 games)</h2>
          <dl className="kv">
            <dt>Usage per 36</dt><dd>{fmt(p.shot.usg36)}</dd>
            <dt>True shooting</dt><dd>{p.shot.ts == null ? "–" : `${(p.shot.ts * 100).toFixed(1)}%`}</dd>
            <dt>3PA rate</dt><dd>{p.shot.fg3aRate == null ? "–" : `${(p.shot.fg3aRate * 100).toFixed(0)}% of shots`}</dd>
            <dt>FT rate</dt><dd>{p.shot.ftr == null ? "–" : `${(p.shot.ftr * 100).toFixed(0)} FTA per 100 FGA`}</dd>
            <dt>Double-double rate</dt><dd>{p.dd == null ? "–" : `${(p.dd * 100).toFixed(0)}%`}</dd>
            <dt>Triple-double rate</dt><dd>{p.td == null ? "–" : `${(p.td * 100).toFixed(0)}%`}</dd>
            <dt>Games left (team)</dt><dd>{p.rosG}</dd>
            <dt>Rest-of-season value</dt><dd>{fmt(v.ros, 0)} FP</dd>
          </dl>
        </div>
      </div>

      <div className="card flush" style={{ marginBottom: 16 }}>
        <h2>Upcoming projections</h2>
        <div className="table-wrap"><table>
          <thead><tr><th>Date</th><th>Opp</th><th className="num">Plays</th>{SHOW.map((k) => <th key={k} className="num">{k}</th>)}<th className="num">FP</th><th className="num">Expected</th></tr></thead>
          <tbody>{v.games.map((g) => (
            <tr key={g.g}>
              <td>{shortDate(g.d)}</td>
              <td>{g.h ? "vs" : "@"} {g.o}{g.b2b ? <span className="badge b2b">B2B</span> : null}</td>
              <td className="num">{(g.p * 100).toFixed(0)}%</td>
              {SHOW.map((k) => <td key={k} className="num">{fmt(g.s[idx(k)], k === "MIN" ? 0 : 1)}</td>)}
              <td className="num">{fmt(g.fp)}</td><td className="num"><b>{fmt(g.xfp)}</b></td>
            </tr>))}
            {!v.games.length && <tr><td colSpan={SHOW.length + 5} className="empty">No upcoming games in the projection window.</td></tr>}
          </tbody>
        </table></div>
      </div>

      <div className="card flush">
        <h2>Game log</h2>
        <div className="table-wrap"><table>
          <thead><tr><th>Date</th><th>Opp</th>{SHOW.map((k) => <th key={k} className="num">{k}</th>)}<th className="num">FP</th></tr></thead>
          <tbody>{[...p.log].reverse().map((g) => (
            <tr key={g.d}>
              <td>{shortDate(g.d)}</td><td>{g.h ? "vs" : "@"} {g.o}</td>
              {SHOW.map((k) => <td key={k} className="num">{fmt(g.s[idx(k)], 0)}</td>)}
              <td className="num"><b>{fmt(fantasyPoints(g.s, S, lg.scoring))}</b></td>
            </tr>))}
          </tbody>
        </table></div>
      </div>
    </>
  );
}
