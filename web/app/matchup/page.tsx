"use client";

import { useMemo } from "react";
import LeagueGate from "@/components/LeagueGate";
import { DataBanner, Loading, fmt } from "@/components/ui";
import { phi } from "@/lib/analysis";
import { shortDate } from "@/lib/dates";
import type { LeagueTeam } from "@/lib/league";
import { planWeek, rosterRows, type DayPlan } from "@/lib/teamproj";
import { useFantasy } from "@/lib/useFantasy";

export default function MatchupPage() {
  const f = useFantasy();
  if (!f.data) return <Loading error={f.error} />;
  return (
    <>
      <DataBanner meta={f.data.meta} />
      <LeagueGate lg={f.lg}><Matchup f={f} /></LeagueGate>
    </>
  );
}

interface Side { team: LeagueTeam; now: number; plan: DayPlan[]; rest: number; variance: number }

function Matchup({ f }: { f: ReturnType<typeof useFantasy> }) {
  const { lg, index, byId, start, end } = f;
  const league = lg.league!, me = lg.myTeam!;

  const sides = useMemo(() => {
    const side = (team: LeagueTeam, now: number): Side => {
      const plan = planWeek(rosterRows(team, index!, byId), league, start, end);
      return { team, now, plan, rest: plan.reduce((a, p) => a + p.total, 0), variance: plan.reduce((a, p) => a + p.variance, 0) };
    };
    return league.matchups.filter((m) => m.away).map((m) => {
      const h = league.teams.find((t) => t.id === m.home.teamId)!, a = league.teams.find((t) => t.id === m.away!.teamId)!;
      return { home: side(h, m.home.points), away: side(a, m.away!.points) };
    });
  }, [league, index, byId, start, end]);

  const mine = sides.find((s) => s.home.team.id === me.id || s.away.team.id === me.id);
  const odds = (a: Side, b: Side) => {
    const diff = a.now + a.rest - (b.now + b.rest);
    return phi(diff / Math.sqrt(a.variance + b.variance + 1));
  };

  return (
    <>
      <div className="page-head">
        <div><h1>Matchup {league.currentMatchupPeriod}</h1>
          <p className="muted">Projected through {shortDate(end)} with your best lineup every day</p></div>
      </div>

      {mine ? (() => {
        const [a, b] = mine.home.team.id === me.id ? [mine.home, mine.away] : [mine.away, mine.home];
        const p = odds(a, b);
        return (
          <div className="card" style={{ marginBottom: 16 }}>
            <div className="versus">
              <div>
                <div className="muted small">You</div>
                <div style={{ fontSize: 20, fontWeight: 700 }}>{a.team.name}</div>
                <div className="small muted">Now {fmt(a.now, 1)} + proj {fmt(a.rest, 0)}</div>
                <div style={{ fontSize: 30, fontWeight: 800 }}>{fmt(a.now + a.rest, 0)}</div>
              </div>
              <div style={{ textAlign: "center" }}>
                <div className="muted small">Win chance</div>
                <div style={{ fontSize: 34, fontWeight: 800 }} className={p >= 0.5 ? "good" : "bad"}>{(p * 100).toFixed(0)}%</div>
              </div>
              <div style={{ textAlign: "right" }}>
                <div className="muted small">Opponent</div>
                <div style={{ fontSize: 20, fontWeight: 700 }}>{b.team.name}</div>
                <div className="small muted">Now {fmt(b.now, 1)} + proj {fmt(b.rest, 0)}</div>
                <div style={{ fontSize: 30, fontWeight: 800 }}>{fmt(b.now + b.rest, 0)}</div>
              </div>
            </div>
            <div className="table-wrap" style={{ marginTop: 14 }}>
              <table>
                <thead><tr><th>Day</th><th className="num">You (players)</th><th className="num">Proj</th><th className="num">Opp (players)</th><th className="num">Proj</th><th className="num">Edge</th></tr></thead>
                <tbody>{a.plan.map((d, i) => {
                  const o = b.plan[i];
                  const used = (x: DayPlan) => x.lineup.slots.filter((s) => s.key != null).length;
                  return (
                    <tr key={d.day}><td>{shortDate(d.day)}</td>
                      <td className="num">{used(d)}</td><td className="num">{fmt(d.total)}</td>
                      <td className="num">{used(o)}</td><td className="num">{fmt(o.total)}</td>
                      <td className={`num ${d.total >= o.total ? "good" : "bad"}`}>{d.total >= o.total ? "+" : ""}{fmt(d.total - o.total)}</td></tr>);
                })}</tbody>
              </table>
            </div>
            <p className="small muted" style={{ marginTop: 8 }}>
              &quot;Now&quot; comes from ESPN and may already include some of today&apos;s games. Win chance assumes typical game-to-game swings.
            </p>
          </div>
        );
      })() : <div className="card empty">No head-to-head matchup found for your team this period.</div>}

      <div className="card flush">
        <h2>All matchups</h2>
        <div className="table-wrap"><table>
          <thead><tr><th>Home</th><th className="num">Proj</th><th className="num">Win %</th><th>Away</th><th className="num">Proj</th></tr></thead>
          <tbody>{sides.map((s) => {
            const p = odds(s.home, s.away);
            return (
              <tr key={s.home.team.id}>
                <td className="name">{s.home.team.name}</td><td className="num">{fmt(s.home.now + s.home.rest, 0)}</td>
                <td className="num">{(p * 100).toFixed(0)}% – {(100 - p * 100).toFixed(0)}%</td>
                <td className="name">{s.away.team.name}</td><td className="num">{fmt(s.away.now + s.away.rest, 0)}</td>
              </tr>);
          })}</tbody>
        </table></div>
      </div>
    </>
  );
}
