"use client";

import { useEffect, useState } from "react";
import { Loading } from "@/components/ui";
import { useAppData } from "@/lib/data";
import { espnSeasonFor, parseLeagueInput, readConfig, useLeague, writeConfig, SLOT_NAMES } from "@/lib/league";
import { describeScoring } from "@/lib/scoring";

export default function LeaguePage() {
  const { data, error } = useAppData();
  const lg = useLeague(data?.meta ?? null);
  const [input, setInput] = useState("");
  const [season, setSeason] = useState("");
  const [s2, setS2] = useState("");
  const [swid, setSwid] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    const c = readConfig();
    if (c) { setInput(c.leagueId); setSeason(c.seasonId); setS2(c.s2 ?? ""); setSwid(c.swid ?? ""); }
  }, []);
  useEffect(() => {
    if (!season && data) setSeason(espnSeasonFor(data.meta.season));
  }, [data, season]);

  if (!data) return <Loading error={error} />;

  const save = () => {
    const parsed = parseLeagueInput(input);
    if (!parsed.leagueId) { setMsg("Couldn't find a league id. Paste your ESPN league URL or the number after leagueId="); return; }
    writeConfig({
      leagueId: parsed.leagueId, seasonId: parsed.seasonId ?? season,
      s2: s2.trim() || undefined, swid: swid.trim() || undefined,
    });
    setMsg("Saved. Loading league…");
  };

  return (
    <>
      <div className="page-head">
        <div><h1>Connect your ESPN league</h1>
          <p className="muted">Your league's scoring and rosters drive every fantasy number on the site.</p></div>
      </div>

      <div className="grid grid-2">
        <div className="card">
          <h2>League</h2>
          <div style={{ display: "grid", gap: 12 }}>
            <label className="field">League URL or ID
              <input placeholder="https://fantasy.espn.com/basketball/league?leagueId=123456" value={input} onChange={(e) => setInput(e.target.value)} />
            </label>
            <label className="field">Season (ESPN uses the year the season ends)
              <input value={season} onChange={(e) => setSeason(e.target.value)} style={{ width: 120 }} />
            </label>
            <details>
              <summary className="small" style={{ cursor: "pointer" }}>Private league? Add your ESPN cookies</summary>
              <div style={{ display: "grid", gap: 10, marginTop: 10 }}>
                <label className="field">espn_s2<input value={s2} onChange={(e) => setS2(e.target.value)} placeholder="AEB…long string" /></label>
                <label className="field">SWID<input value={swid} onChange={(e) => setSwid(e.target.value)} placeholder="{XXXXXXXX-XXXX-…}" /></label>
                <ol className="steps small muted">
                  <li>Log in at espn.com in Chrome.</li>
                  <li>Open DevTools (⌥⌘I) → <b>Application</b> → <b>Cookies</b> → <code>https://www.espn.com</code>.</li>
                  <li>Copy the values of <code>espn_s2</code> and <code>SWID</code> into the boxes above.</li>
                </ol>
                <p className="small muted">They&apos;re saved only in this browser and sent only to this site&apos;s own server, which passes them to ESPN.
                  To use the site on your phone without re-entering them, set <code>ESPN_S2</code>, <code>ESPN_SWID</code> and <code>ESPN_LEAGUE_ID</code> in Vercel instead (see README).</p>
              </div>
            </details>
            <div className="controls">
              <button className="primary" onClick={save}>Save &amp; connect</button>
              {lg.config && <button onClick={() => { writeConfig(null); setMsg("Disconnected."); }}>Disconnect</button>}
            </div>
            {msg && <p className="small muted">{msg}</p>}
            {lg.error && <p className="bad">{lg.error}</p>}
          </div>
        </div>

        <div className="card">
          <h2>Status</h2>
          {lg.loading ? <p className="muted">Checking…</p> : lg.league ? (
            <>
              <p className="good">Connected to <b>{lg.league.name}</b> ({lg.league.teams.length} teams, season {lg.league.seasonId}).</p>
              <label className="field" style={{ margin: "10px 0" }}>My team
                <select value={lg.myTeam?.id ?? ""} onChange={(e) => lg.setMyTeam(Number(e.target.value))}>
                  <option value="" disabled>Choose…</option>
                  {lg.league.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </label>
              <p className="small"><span className="muted">Scoring:</span> {describeScoring(lg.scoring)}</p>
              {lg.scoring.unsupported.length > 0 && <p className="small warn">Not modeled: {lg.scoring.unsupported.join(", ")}</p>}
              {lg.league.scoringType && !/POINTS/i.test(lg.league.scoringType) && (
                <p className="small warn">This league scores {lg.league.scoringType.toLowerCase().replace(/_/g, " ")}; the site is built for points leagues.</p>)}
              <p className="small"><span className="muted">Starting slots:</span> {lg.league.slots.map((s) => `${SLOT_NAMES[s.slotId] ?? s.slotId}×${s.count}`).join(", ")}</p>
            </>
          ) : <p className="muted">Not connected. Until you connect, the site uses ESPN&apos;s default points scoring.</p>}
        </div>
      </div>
    </>
  );
}
