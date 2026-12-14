"use client";

import { DataBanner, Loading, fmt } from "@/components/ui";
import { useAppData } from "@/lib/data";

export default function About() {
  const { data, error } = useAppData();
  if (!data) return <Loading error={error} />;
  const m = data.meta.model;
  return (
    <>
      <div className="page-head"><div><h1>How the projections work</h1>
        <p className="muted">Season {data.meta.season} · data as of {data.meta.asOf} · last game in data {data.meta.lastGame ?? "–"}</p></div></div>
      <DataBanner meta={data.meta} />
      <div className="grid grid-2">
        <div className="card">
          <h2>Method</h2>
          <ol className="steps">
            <li>Every few hours a GitHub Action downloads new box scores, the schedule, rosters and the injury report from ESPN.</li>
            <li>For every player-game it builds ~120 features using only earlier games: last 3/5/10 averages, a weighted recent average,
              season and previous-season averages, minutes volatility, usage, shot profile (3PA rate, FT rate, true shooting), rest and back-to-backs,
              home/away, opponent pace, defensive rating and what each opponent allows by stat, teammates out (open minutes), and age.</li>
            <li>One gradient-boosted model per stat (16 of them) predicts the line <i>if he plays</i>. Your league&apos;s scoring is applied in your browser,
              so any points system works without retraining.</li>
            <li>The chance he plays comes from the injury report (Out, Doubtful, Questionable…) and whether he&apos;s been out of the rotation.
              Expected points = projection × chance he plays.</li>
          </ol>
        </div>
        <div className="card">
          <h2>Accuracy on unseen games</h2>
          <p className="small muted">Trained on games before {m.holdout_start || "–"}, tested on everything after ({m.rows ? `${m.rows.toLocaleString()} training rows` : ""}).</p>
          <div className="stat-tiles">
            <div className="tile"><div className="label">Model FP error</div><div className="value">{fmt(m.fp_mae_model, 2)}</div></div>
            <div className="tile"><div className="label">Last-10 avg error</div><div className="value">{fmt(m.fp_mae_l10, 2)}</div></div>
          </div>
          <div className="table-wrap"><table>
            <thead><tr><th>Stat</th><th className="num">Model MAE</th><th className="num">L10 MAE</th><th className="num">Better by</th></tr></thead>
            <tbody>{Object.entries(m.stats ?? {}).map(([k, s]) => (
              <tr key={k}><td>{k}</td><td className="num">{s.mae_model.toFixed(2)}</td><td className="num">{s.mae_l10.toFixed(2)}</td>
                <td className={`num ${s.mae_model < s.mae_l10 ? "good" : "bad"}`}>{(100 * (1 - s.mae_model / s.mae_l10)).toFixed(1)}%</td></tr>))}
            </tbody></table></div>
          <p className="small muted" style={{ marginTop: 8 }}>A single game is noisy; most of the remaining error is luck no model can predict. Gains add up over a week and a season.</p>
        </div>
        <div className="card">
          <h2>Data sources (last run)</h2>
          <dl className="kv">{Object.entries(data.meta.sources).map(([k, v]) => (
            <div key={k} style={{ display: "contents" }}><dt>{k}</dt><dd className={v.startsWith("failed") ? "bad" : ""}>{v}</dd></div>))}</dl>
        </div>
        <div className="card">
          <h2>Known limits</h2>
          <ul className="small">
            <li>Injury risk (0–100) is a heuristic, not a medical model: share of team games missed over the last two seasons
              (players under 15 min/game are skipped), plus age (rises after 28), plus current status (Out or day-to-day).</li>
            <li>Rest-of-season value = expected FP per game (projection blended with season and recent form) × games he&apos;ll play.
              Games played subtracts the expected absence from the injury report (season-ending = zero), healthy players out of the rotation, and a small injury-risk discount.</li>
            <li>Rookies and players with few games lean on small samples.</li>
            <li>Built for points leagues; category leagues are not modeled yet.</li>
          </ul>
        </div>
      </div>
    </>
  );
}
