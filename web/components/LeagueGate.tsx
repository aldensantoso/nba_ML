"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import type { LeagueState } from "@/lib/league";

/** Shows a prompt instead of the page when no league / team is connected. */
export default function LeagueGate({ lg, needTeam = true, children }: { lg: LeagueState; needTeam?: boolean; children: ReactNode }) {
  if (lg.loading && !lg.league) return <div className="card empty">Loading your league from ESPN…</div>;
  if (!lg.league) {
    return (
      <div className="card empty">
        {lg.error ? <p className="bad">{lg.error}</p> : <p>Connect your ESPN league to use this page.</p>}
        <p><Link href="/league" style={{ color: "var(--accent)" }}>Go to League setup →</Link></p>
      </div>
    );
  }
  if (needTeam && !lg.myTeam) {
    return (
      <div className="card">
        <h2>Which team is yours?</h2>
        <div className="controls">
          {lg.league.teams.map((t) => (
            <button key={t.id} onClick={() => lg.setMyTeam(t.id)}>{t.name}</button>
          ))}
        </div>
      </div>
    );
  }
  return <>{children}</>;
}
