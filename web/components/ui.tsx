"use client";

import { useMemo, useState, type ReactNode } from "react";
import { etToday } from "@/lib/dates";
import type { Meta, Player } from "@/lib/types";

export const fmt = (v: number | null | undefined, d = 1) =>
  v == null || Number.isNaN(v) ? "–" : v.toFixed(d);

/** The day projections start from: real today, or the replay date for sample data. */
export function startDay(meta: Meta): string {
  const today = etToday();
  return meta.sources?.mode ? meta.asOf : today < meta.asOf ? meta.asOf : today;
}

export function InjuryBadge({ p, espnStatus }: { p: Player | null; espnStatus?: string | null }) {
  const s = (p?.inj?.s ?? espnStatus ?? "").toLowerCase().replace(/_/g, "-");
  if (!s || s === "active") return null;
  const out = ["out", "injury-reserve", "injured reserve", "suspension"].includes(s);
  const label = out ? (s.includes("susp") ? "SUSP" : "OUT")
    : s.includes("doubt") ? "D" : s.includes("quest") ? "Q" : s.includes("prob") ? "P" : "DTD";
  const tip = [p?.inj?.s, p?.inj?.t, p?.inj?.c, p?.inj?.l, p?.inj?.r ? `ESPN return date ${p.inj.r}` : null].filter(Boolean).join(" · ");
  return <span className={`badge ${out ? "out" : "dtd"}`} title={tip || s}>{label}</span>;
}

/** The whole injury report for a player: type, full news blurb, ESPN's longer write-up, return estimate. */
export function InjuryNote({ p, est }: { p: Player; est?: string | null }) {
  const inj = p.inj;
  if (!inj) return null;
  return (
    <div className="injnote">
      <div className="small">
        <b className={/out|susp/i.test(inj.s) ? "bad" : "warn"}>{inj.s}</b>
        {inj.t && <> · {inj.t}</>}
        {est ? <> · <span className="muted">{est}</span></> : null}
        {inj.r && <span className="muted"> · ESPN return date {inj.r.slice(0, 10)}</span>}
        {inj.u && <span className="muted"> · updated {inj.u}</span>}
      </div>
      {inj.c && <p className="small">{inj.c}</p>}
      {inj.l && <p className="small muted">{inj.l}</p>}
    </div>
  );
}

export function Risk({ v }: { v: number | null }) {
  if (v == null) return <span className="muted">–</span>;
  const color = v >= 50 ? "var(--bad)" : v >= 30 ? "var(--warn)" : "var(--good)";
  return (
    <span title={`Injury risk ${v}/100: share of team games missed over the last two seasons, age (rises after 28), and current injury status. A heuristic, not a medical model.`}>
      <span className="risk"><span style={{ width: `${Math.min(v, 100)}%`, background: color }} /></span>
      <span className="small muted" style={{ marginLeft: 6 }}>{v}</span>
    </span>
  );
}

export function Trend({ v }: { v: number | null }) {
  if (v == null) return <span className="muted">–</span>;
  const cls = v > 2 ? "good" : v < -2 ? "bad" : "muted";
  return <span className={cls}>{v > 0 ? "▲" : v < 0 ? "▼" : ""} {Math.abs(v).toFixed(1)}</span>;
}

export function Loading({ error }: { error?: string | null }) {
  if (error) {
    return (
      <div className="card empty">
        <p className="bad">{error}</p>
        <p className="small">Run the data pipeline (see README) so <code>web/public/data/</code> has JSON files.</p>
      </div>
    );
  }
  return <div className="card empty">Loading…</div>;
}

export function DataBanner({ meta }: { meta: Meta }) {
  if (!meta.sources?.mode) return null;
  return (
    <div className="banner">
      <b>Sample data.</b> This is a replay ({meta.sources.mode}) built from your historical logs so you can try
      the site. Live data appears after the GitHub Action runs for the first time.
    </div>
  );
}

export function Spark({ values, width = 120, height = 28 }: { values: number[]; width?: number; height?: number }) {
  if (values.length < 2) return null;
  const max = Math.max(...values, 1), min = Math.min(...values, 0);
  const x = (i: number) => (i / (values.length - 1)) * (width - 4) + 2;
  const y = (v: number) => height - 2 - ((v - min) / (max - min || 1)) * (height - 4);
  const d = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  return (
    <svg width={width} height={height} aria-hidden>
      <path d={d} fill="none" stroke="var(--accent)" strokeWidth={1.6} strokeLinejoin="round" />
      <circle cx={x(values.length - 1)} cy={y(values[values.length - 1])} r={2.4} fill="var(--accent)" />
    </svg>
  );
}

// ---------------------------------------------------------------- sortable table
export interface Col<T> {
  key: string;
  label: string;
  title?: string;
  num?: boolean;
  wrap?: boolean;        // let long text wrap instead of staying on one line
  sort?: (row: T) => number | string | null;
  render: (row: T) => ReactNode;
}

export function SortTable<T>({ rows, cols, initial, rowKey, rowClass, limit }: {
  rows: T[]; cols: Col<T>[]; initial?: { key: string; desc?: boolean }; rowKey: (r: T) => string | number;
  rowClass?: (r: T) => string; limit?: number;
}) {
  const [sort, setSort] = useState(initial ?? { key: "", desc: true });
  const sorted = useMemo(() => {
    const col = cols.find((c) => c.key === sort.key);
    if (!col?.sort) return rows;
    const get = col.sort;
    return [...rows].sort((a, b) => {
      const va = get(a), vb = get(b);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      const c = va < vb ? -1 : va > vb ? 1 : 0;
      return sort.desc ? -c : c;
    });
  }, [rows, cols, sort]);
  const shown = limit ? sorted.slice(0, limit) : sorted;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {cols.map((c) => (
              <th key={c.key} title={c.title}
                className={`${c.sort ? "sortable" : ""} ${sort.key === c.key ? "sorted" : ""} ${c.num ? "num" : ""}`}
                onClick={() => c.sort && setSort((s) => ({ key: c.key, desc: s.key === c.key ? !s.desc : true }))}>
                {c.label}{sort.key === c.key ? (sort.desc ? " ↓" : " ↑") : ""}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => (
            <tr key={rowKey(r)} className={rowClass?.(r)}>
              {cols.map((c) => <td key={c.key} className={c.num ? "num" : c.wrap ? "wrap" : c.key === "name" ? "name" : ""}>{c.render(r)}</td>)}
            </tr>
          ))}
          {!shown.length && <tr><td colSpan={cols.length} className="empty">Nothing to show</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
