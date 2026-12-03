"use client";

import { DataBanner, Loading, SortTable, fmt, type Col } from "@/components/ui";
import { useAppData } from "@/lib/data";
import type { Team } from "@/lib/types";

export default function Teams() {
  const { data, error } = useAppData();
  if (!data) return <Loading error={error} />;
  const cols: Col<Team>[] = [
    { key: "tri", label: "Team", sort: (t) => t.tri, render: (t) => <b>{t.tri}</b> },
    { key: "w", label: "W-L", num: true, sort: (t) => t.w / Math.max(t.w + t.l, 1), render: (t) => `${t.w}-${t.l}` },
    { key: "net", label: "Net rtg", num: true, title: "Points per 100 possessions, scored minus allowed (early season is pulled toward average)", sort: (t) => t.net,
      render: (t) => <span className={(t.net ?? 0) > 0 ? "good" : "bad"}>{t.net != null && t.net > 0 ? "+" : ""}{fmt(t.net)}</span> },
    { key: "ortg", label: "Off rtg", num: true, sort: (t) => t.ortg, render: (t) => fmt(t.ortg) },
    { key: "drtg", label: "Def rtg", num: true, title: "Lower is better defense; higher = better fantasy matchup", sort: (t) => t.drtg, render: (t) => fmt(t.drtg) },
    { key: "pace", label: "Pace", num: true, title: "Possessions per game; faster = more fantasy stats for both teams", sort: (t) => t.pace, render: (t) => fmt(t.pace) },
    { key: "g7", label: "G next 7", num: true, sort: (t) => t.g7, render: (t) => t.g7 },
    { key: "g14", label: "G next 14", num: true, sort: (t) => t.g14, render: (t) => t.g14 },
    { key: "b2b", label: "B2B (14d)", num: true, sort: (t) => t.b2b14, render: (t) => t.b2b14 },
    { key: "sos", label: "SOS 7d", num: true, title: "Average net rating of opponents in the next 7 days (higher = tougher)", sort: (t) => t.sos7, render: (t) => fmt(t.sos7) },
    { key: "next", label: "Next opponents", render: (t) => <span className="small muted">{t.next.slice(0, 5).map((n) => n.o).join(", ")}</span> },
  ];
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Teams</h1>
          <p className="muted">Team strength, pace and schedule. Playoff and championship odds are the next phase of this project.</p>
        </div>
      </div>
      <DataBanner meta={data.meta} />
      <div className="card flush">
        <SortTable<Team> rows={data.teams} cols={cols} rowKey={(t) => t.tri} initial={{ key: "net", desc: true }} />
      </div>
    </>
  );
}
