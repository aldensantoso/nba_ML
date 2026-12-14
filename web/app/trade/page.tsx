"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import LeagueGate from "@/components/LeagueGate";
import { DataBanner, InjuryBadge, Loading, Risk, SortTable, Trend, fmt, type Col } from "@/components/ui";
import { buildMarket, evaluate, suggestTrades, type Market, type TradeEval, type TradePlayer } from "@/lib/trade";
import { useFantasy } from "@/lib/useFantasy";

export default function TradePage() {
  const f = useFantasy();
  if (!f.data) return <Loading error={f.error} />;
  return (
    <>
      <DataBanner meta={f.data.meta} />
      <LeagueGate lg={f.lg}><Trades f={f} /></LeagueGate>
    </>
  );
}

const signed = (v: number, d = 0) => `${v > 0 ? "+" : ""}${fmt(v, d)}`;

function Tags({ p }: { p: TradePlayer }) {
  return <>{p.tags.map((t) => <span key={t.text} className={`tag ${t.tone}`} title={t.tip}>{t.text}</span>)}</>;
}

function PlayerLine({ p }: { p: TradePlayer }) {
  return (
    <div>
      <Link href={`/players/${p.v.p.id}`}><b>{p.v.p.name}</b></Link>
      <span className="muted small"> {p.v.p.team} · {fmt(p.val.form, 1)} FP/G · ROS {fmt(p.ros, 0)}</span>
      <InjuryBadge p={p.v.p} espnStatus={p.e.injuryStatus} />
      <div><Tags p={p} /></div>
    </div>
  );
}

function AcceptTag({ a }: { a: TradeEval["accept"] }) {
  const tone = a === "likely" ? "good" : a === "possible" ? "warn" : "bad";
  return <span className={`tag ${tone}`} title="How the other manager is likely to see it, judging by season averages and current injuries">{a}</span>;
}

function Trades({ f }: { f: ReturnType<typeof useFantasy> }) {
  const { lg, index, byId, views, start, data } = f;
  const league = lg.league!, me = lg.myTeam!;
  const season = data!.meta.season;
  const market = useMemo(() => buildMarket(league, index!, views, byId, start, season), [league, index, views, byId, start, season]);
  const [partner, setPartner] = useState<number | "all">("all");
  const [minAccept, setMinAccept] = useState<"likely" | "possible" | "long shot">("possible");
  const [ideas, setIdeas] = useState<TradeEval[] | null>(null);

  useEffect(() => {
    setIdeas(null);
    const id = setTimeout(() => {   // let the page paint first; the search takes a moment
      setIdeas(suggestTrades(market, league, me.id, start, { partnerId: partner === "all" ? null : partner, minAccept, maxResults: 25 }));
    }, 30);
    return () => clearTimeout(id);
  }, [market, league, me.id, start, partner, minAccept]);

  const others = league.teams.filter((t) => t.id !== me.id);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Trades</h1>
          <p className="muted">{me.name} · {league.name} · values are rest-of-season fantasy points under your league&apos;s scoring</p>
        </div>
      </div>

      <Primer market={market} />

      <div className="card flush" style={{ marginBottom: 16 }}>
        <h2>Suggested trades</h2>
        <div className="controls" style={{ padding: "0 16px" }}>
          <select value={partner} onChange={(e) => setPartner(e.target.value === "all" ? "all" : Number(e.target.value))}>
            <option value="all">All teams</option>
            {others.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <div className="seg">
            {(["likely", "possible", "long shot"] as const).map((a) => (
              <button key={a} className={minAccept === a ? "on" : ""} onClick={() => setMinAccept(a)}>
                {a === "likely" ? "Likely accepted" : a === "possible" ? "Possible+" : "Everything"}
              </button>))}
          </div>
        </div>
        {ideas == null ? <div className="empty">Searching 1-for-1, 2-for-1, 1-for-2 and 2-for-2 deals…</div> : (
          <div className="table-wrap"><table>
            <thead><tr>
              <th>You give</th><th>You get</th><th>With</th>
              <th className="num" title="Change in your roster's rest-of-season value above replacement level">ROS gain</th>
              <th className="num" title="Change in your best-lineup points over the next 14 days (positions, games, opponents, injuries)">Next 14d</th>
              <th className="num" title="How the other manager would likely see it (season averages, current injuries)">They see</th>
              <th>Odds</th><th>Why</th>
            </tr></thead>
            <tbody>
              {ideas.map((ev, i) => (
                <tr key={i}>
                  <td className="wrap"><div className="trade-side">{ev.give.map((p) => <PlayerLine key={p.v.p.id} p={p} />)}</div></td>
                  <td className="wrap"><div className="trade-side">{ev.get.map((p) => <PlayerLine key={p.v.p.id} p={p} />)}</div></td>
                  <td className="small">{ev.partner.name}</td>
                  <td className="num good"><b>{signed(ev.me.vorp)}</b></td>
                  <td className={`num ${ev.me.near >= 0 ? "good" : "bad"}`}>{signed(ev.me.near)}</td>
                  <td className={`num ${ev.them.seen >= 0 ? "good" : "muted"}`}>{signed(ev.them.seen)}</td>
                  <td><AcceptTag a={ev.accept} /></td>
                  <td className="wrap small muted">{ev.notes.join(" · ") || "Straight value upgrade"}</td>
                </tr>))}
              {!ideas.length && <tr><td colSpan={8} className="empty">No trades clear the bar with these filters. Try &quot;Everything&quot; or another team.</td></tr>}
            </tbody>
          </table></div>
        )}
        <p className="small muted" style={{ padding: "8px 16px 14px" }}>
          Ranked by ROS gain + half the 14-day lineup gain. &quot;They see&quot; uses season averages and recent games with injured players marked down,
          which is how most managers judge offers. That gap is where good trades come from: buy players who are hurt short-term or filling in for an
          injured starter, sell players on a hot streak.
        </p>
      </div>

      <Analyzer market={market} f={f} />
      <Values market={market} myId={me.id} league={league} />
    </>
  );
}

// ---------------------------------------------------------------- build-your-own trade
function Analyzer({ market, f }: { market: Market; f: ReturnType<typeof useFantasy> }) {
  const league = f.lg.league!, me = f.lg.myTeam!;
  const others = league.teams.filter((t) => t.id !== me.id);
  const [pid, setPid] = useState<number>(others[0]?.id ?? 0);
  const [give, setGive] = useState<Set<number>>(new Set());
  const [get, setGet] = useState<Set<number>>(new Set());
  const mine = [...(market.byTeam.get(me.id) ?? [])].sort((a, b) => b.ros - a.ros);
  const theirs = [...(market.byTeam.get(pid) ?? [])].sort((a, b) => b.ros - a.ros);
  const toggle = (s: Set<number>, set: (x: Set<number>) => void, id: number) => {
    const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); set(n);
  };
  const g = mine.filter((p) => give.has(p.v.p.id)), r = theirs.filter((p) => get.has(p.v.p.id));
  const ev = g.length && r.length ? evaluate(market, league, me.id, pid, g, r, f.start, true) : null;

  const list = (ps: TradePlayer[], sel: Set<number>, set: (x: Set<number>) => void) => (
    <div className="scroll" style={{ maxHeight: 380 }}>
      {ps.map((p) => (
        <label key={p.v.p.id} className="pick">
          <input type="checkbox" checked={sel.has(p.v.p.id)} onChange={() => toggle(sel, set, p.v.p.id)} />
          <span style={{ flex: 1 }}><b>{p.v.p.name}</b> <span className="muted small">{p.v.p.team} {p.v.p.pos ?? ""}</span>
            <InjuryBadge p={p.v.p} espnStatus={p.e.injuryStatus} /><br /><Tags p={p} /></span>
          <span className="num small">{fmt(p.ros, 0)}</span>
        </label>))}
    </div>
  );

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <h2>Trade analyzer</h2>
      <div className="grid grid-2">
        <div><p className="small muted">You give ({me.name}) · ROS value on the right</p>{list(mine, give, setGive)}</div>
        <div>
          <div className="controls" style={{ marginBottom: 4 }}>
            <select value={pid} onChange={(e) => { setPid(Number(e.target.value)); setGet(new Set()); }}>
              {others.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </div>
          {list(theirs, get, setGet)}
        </div>
      </div>
      {ev ? (
        <div style={{ marginTop: 12 }}>
          <div className="stat-tiles">
            <div className="tile"><div className="label">Your ROS gain</div><div className={`value ${ev.me.vorp >= 0 ? "good" : "bad"}`}>{signed(ev.me.vorp)}</div></div>
            <div className="tile"><div className="label">Your next 14 days</div><div className={`value ${ev.me.near >= 0 ? "good" : "bad"}`}>{signed(ev.me.near)}</div></div>
            <div className="tile"><div className="label">Their ROS gain (real)</div><div className="value">{signed(ev.them.vorp)}</div></div>
            <div className="tile"><div className="label">How they&apos;ll see it</div><div className="value">{signed(ev.them.seen)} <AcceptTag a={ev.accept} /></div></div>
          </div>
          <p className="small">
            {ev.me.vorp > 0 && ev.me.near >= 0 ? <b className="good">Good for you now and for the rest of the season.</b>
              : ev.me.vorp > 0 ? <b className="warn">Better for the rest of the season, slightly worse in the next two weeks.</b>
              : ev.me.near > 0 ? <b className="warn">Helps the next two weeks but costs rest-of-season value.</b>
              : <b className="bad">Not worth it for you.</b>}
            {ev.notes.length ? <span className="muted"> {ev.notes.join(" · ")}</span> : null}
          </p>
        </div>
      ) : <p className="small muted" style={{ marginTop: 10 }}>Tick players on both sides to see what the trade does for each team.</p>}
    </div>
  );
}

// ---------------------------------------------------------------- league-wide trade values
function Values({ market, myId, league }: { market: Market; myId: number; league: NonNullable<ReturnType<typeof useFantasy>["lg"]["league"]> }) {
  const [who, setWho] = useState<"others" | "mine" | "all">("others");
  const teamName = new Map(league.teams.map((t) => [t.id, t.name]));
  const rows = market.players.filter((p) => who === "all" || (who === "mine" ? p.teamId === myId : p.teamId !== myId));
  const cols: Col<TradePlayer>[] = [
    { key: "name", label: "Player", sort: (p) => p.v.p.name,
      render: (p) => <><Link href={`/players/${p.v.p.id}`}>{p.v.p.name}</Link><span className="sub">{p.v.p.team} {p.v.p.pos ?? ""}</span><InjuryBadge p={p.v.p} espnStatus={p.e.injuryStatus} /></> },
    { key: "owner", label: "Fantasy team", sort: (p) => teamName.get(p.teamId) ?? "", render: (p) => <span className="small muted">{teamName.get(p.teamId)}</span> },
    { key: "ros", label: "ROS value", num: true, title: "Our rest-of-season value", sort: (p) => p.ros, render: (p) => <b>{fmt(p.ros, 0)}</b> },
    { key: "seen", label: "Market", num: true, title: "What a typical manager thinks he's worth (season avg, recent games, injuries marked down)", sort: (p) => p.seen, render: (p) => fmt(p.seen, 0) },
    { key: "gap", label: "Gap", num: true, title: "ROS value minus market view: positive = buy, negative = sell", sort: (p) => p.ros - p.seen,
      render: (p) => { const d = p.ros - p.seen; return <span className={d > 100 ? "good" : d < -100 ? "bad" : "muted"}>{signed(d)}</span>; } },
    { key: "form", label: "FP/G", num: true, sort: (p) => p.val.form, render: (p) => fmt(p.val.form) },
    { key: "trend", label: "Trend", num: true, sort: (p) => p.v.trend, render: (p) => <Trend v={p.v.trend} /> },
    { key: "games", label: "Games", num: true, title: "Games we expect him to play rest of season", sort: (p) => p.val.games, render: (p) => fmt(p.val.games, 0) },
    { key: "s14", label: "Next 14d", num: true, title: "Games and expected FP next 14 days (schedule + opponents)", sort: (p) => p.sched14.fp,
      render: (p) => <span>{fmt(p.sched14.fp, 0)} <span className="muted small">({p.sched14.games}g)</span></span> },
    { key: "risk", label: "Inj. risk", sort: (p) => p.v.p.risk, render: (p) => <Risk v={p.v.p.risk} /> },
    { key: "tags", label: "Notes", wrap: true, render: (p) => <Tags p={p} /> },
  ];
  return (
    <div className="card flush">
      <h2>Trade values</h2>
      <div className="controls" style={{ padding: "0 16px" }}>
        <div className="seg">
          <button className={who === "others" ? "on" : ""} onClick={() => setWho("others")}>Other teams (targets)</button>
          <button className={who === "mine" ? "on" : ""} onClick={() => setWho("mine")}>My team</button>
          <button className={who === "all" ? "on" : ""} onClick={() => setWho("all")}>Everyone</button>
        </div>
        <span className="small muted">Replacement level (a typical waiver pickup): {fmt(market.replacement, 0)} ROS points</span>
      </div>
      <SortTable<TradePlayer> key={who} rows={rows} cols={cols} rowKey={(p) => p.v.p.id} initial={{ key: "ros", desc: true }} limit={200} />
    </div>
  );
}

// ---------------------------------------------------------------- short guide for new managers
function Primer({ market }: { market: Market }) {
  return (
    <details className="card" style={{ marginBottom: 16 }}>
      <summary style={{ cursor: "pointer" }}><b>New to fantasy basketball trades? How value works here</b></summary>
      <div className="grid grid-2" style={{ marginTop: 10 }}>
        <ul className="small">
          <li><b>Games matter as much as talent.</b> Unlike football&apos;s one game a week, NBA teams play 3–4 times a week and you set lineups daily.
            Rest-of-season value = FP per game × games he&apos;ll actually play.</li>
          <li><b>Consolidate.</b> Two good players for one great one usually wins: only ~10 players start each day, and the open roster spot gets
            a free waiver pickup (worth about {fmt(market.replacement, 0)} ROS points here). Value is counted <i>above</i> that level.</li>
          <li><b>Short injuries are buying opportunities.</b> A star out two weeks still has most of the season left, but his manager sees zeros.
            Season-ending injuries are the opposite: no value this year.</li>
        </ul>
        <ul className="small">
          <li><b>Follow the minutes.</b> When a starter goes down for weeks, his backup&apos;s minutes and usage jump. Players tagged
            <span className="tag acc">Fills in for…</span> have already shown that bump.</li>
          <li><b>Sell hot streaks, buy slumps</b> (if minutes are steady). Most managers judge by recent box scores; our value leans on the model&apos;s projection.</li>
          <li><b>Mind the next two weeks.</b> If you&apos;re on a losing streak, the 14-day column shows whether a deal helps your lineup right away,
            including positions you&apos;re short at and how many games each team plays.</li>
        </ul>
      </div>
    </details>
  );
}
