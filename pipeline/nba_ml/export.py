"""Write the JSON files the website reads (web/public/data/)."""
from __future__ import annotations

import json
import logging
from datetime import date, datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

from .config import DEFAULT_SCORING, STATS

log = logging.getLogger(__name__)


def _r(x, nd=1):
    if x is None or (isinstance(x, float) and (np.isnan(x) or np.isinf(x))):
        return None
    return round(float(x), nd)


def _arr(row, nd=1):
    return [_r(row[s], nd) for s in STATS]


def _dump(obj, path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w") as fh:
        json.dump(obj, fh, separators=(",", ":"), allow_nan=False)
    log.info("wrote %s (%.0f KB)", path.name, path.stat().st_size / 1024)


def _dd_td(g: pd.DataFrame) -> tuple[float, float]:
    tens = (g[["PTS", "REB", "AST", "STL", "BLK"]] >= 10).sum(axis=1)
    return float((tens >= 2).mean()), float((tens >= 3).mean())


def players_json(cands: pd.DataFrame, logs: pd.DataFrame, proj: pd.DataFrame, season: str,
                 info: pd.DataFrame, ros_games: dict, risk: dict, today: date) -> list[dict]:
    logs = logs.sort_values("game_date")
    by_player = dict(tuple(logs[logs.season >= _prev(season)].groupby("player_id")))
    proj_by = dict(tuple(proj.groupby("player_id"))) if len(proj) else {}
    info = info.set_index("player_id") if len(info) else info
    out = []
    for c in cands.itertuples():
        g = by_player.get(c.player_id)
        if g is None or g.empty:
            continue
        cur = g[g.season == season]
        base = cur if len(cur) >= 5 else g.tail(max(len(cur), 20))
        last10 = g.tail(10)
        fga, fta = last10.FGA.sum(), last10.FTA.sum()
        dd, td = _dd_td(base)
        meta = info.loc[c.player_id] if len(info) and c.player_id in info.index else None
        get = (lambda k: (None if meta is None or pd.isna(meta.get(k)) else meta.get(k)))
        inj = None
        if get("inj_status"):
            inj = {"s": get("inj_status"), "c": get("inj_comment"), "r": get("inj_return"),
                   "l": get("inj_long"), "t": get("inj_type"),
                   "u": str(get("inj_updated"))[:10] if get("inj_updated") else None}
        pj = []
        for p in (proj_by.get(c.player_id, pd.DataFrame()).sort_values("game_date").itertuples()
                  if c.player_id in proj_by else []):
            pj.append({"g": p.game_id, "d": p.game_date, "o": p.opp, "h": int(p.home),
                       "b2b": int(p.b2b), "p": _r(p.play_prob, 2),
                       "s": [_r(getattr(p, s), 2) for s in STATS]})
        out.append({
            "id": int(c.player_id), "espnId": None if get("espn_id") is None else int(get("espn_id")),
            "name": c.player_name, "team": c.team, "pos": get("pos"),
            "age": _r(get("age"), 1), "img": get("headshot"),
            "inj": inj, "risk": risk.get(c.player_id),
            "gp": int(len(cur)), "lastGame": c.last_game,
            "avg": _arr(base[STATS].mean()),
            "avgSeason": season if len(cur) >= 5 else "recent",
            "log": [{"d": r.game_date, "o": r.opp, "h": int(r.home), "s": [_r(getattr(r, s), 0 if s != "MIN" else 1) for s in STATS]}
                    for r in g.tail(20).itertuples()],
            "shot": {"fg3aRate": _r(last10.FG3A.sum() / fga, 3) if fga else None,
                     "ftr": _r(fta / fga, 3) if fga else None,
                     "ts": _r(last10.PTS.sum() / (2 * (fga + 0.44 * fta)), 3) if fga else None,
                     "usg36": _r(36 * (fga + 0.44 * fta + last10.TOV.sum()) / last10.MIN.sum(), 1)
                     if last10.MIN.sum() else None},
            "dd": _r(dd, 3), "td": _r(td, 3),
            "rosG": int(ros_games.get(c.team, 0)),
            "proj": pj,
        })
    return out


def _prev(season: str) -> str:
    y = int(season[:4]) - 1
    return f"{y}-{str(y + 1)[-2:]}"


def teams_json(ratings: pd.DataFrame, schedule: pd.DataFrame, season: str, today: date,
               teams: dict) -> list[dict]:
    done = schedule[(schedule.status == 3) & (schedule.game_type == "reg")]
    rec = {t: [0, 0] for t in teams.values()}
    for g in done.itertuples():
        try:
            hs, as_ = int(g.home_score), int(g.away_score)
        except (TypeError, ValueError):
            continue
        if g.home in rec and g.away in rec:
            rec[g.home][0 if hs > as_ else 1] += 1
            rec[g.away][0 if as_ > hs else 1] += 1
    up = schedule[(schedule.status != 3) & (schedule.game_date >= today.isoformat())]
    net = {}
    for tid, tri in teams.items():
        r = ratings.loc[tid] if tid in ratings.index else None
        net[tri] = None if r is None else float(r.ortg - r.drtg)
    out = []
    for tid, tri in teams.items():
        r = ratings.loc[tid] if tid in ratings.index else None
        mine = up[(up.home == tri) | (up.away == tri)].sort_values("game_date")
        opps = [g.away if g.home == tri else g.home for g in mine.itertuples()]
        days = sorted(mine.game_date.tolist())
        end14 = date.fromordinal(today.toordinal() + 14).isoformat()
        days14 = [d for d in days if d < end14]
        b2b = sum(1 for a, b in zip(days14, days14[1:])
                  if (date.fromisoformat(b) - date.fromisoformat(a)).days == 1)
        def window(n):
            end = date.fromordinal(today.toordinal() + n).isoformat()
            return [o for o, d in zip(opps, days) if d < end]
        w7 = window(7)
        sos = [net[o] for o in w7 if net.get(o) is not None]
        out.append({
            "id": tid, "tri": tri, "w": rec[tri][0], "l": rec[tri][1],
            "gp": None if r is None else int(r.gp),
            "pace": None if r is None else _r(r.pace), "ortg": None if r is None else _r(r.ortg),
            "drtg": None if r is None else _r(r.drtg), "net": _r(net[tri]),
            "g7": len(w7), "g14": len(window(14)), "b2b14": b2b,
            "sos7": _r(np.mean(sos)) if sos else None,
            "remaining": int(len(mine[mine.game_type == "reg"])) if "game_type" in mine else len(mine),
            "next": [{"d": d, "o": o} for d, o in list(zip(days, opps))[:7]],
        })
    return out


def schedule_json(schedule: pd.DataFrame, today: date, days: int) -> list[dict]:
    end = date.fromordinal(today.toordinal() + days).isoformat()
    s = schedule[(schedule.game_date >= date.fromordinal(today.toordinal() - 1).isoformat())
                 & (schedule.game_date <= end)]
    def clean(v):
        if v is None or (isinstance(v, float) and np.isnan(v)):
            return None
        return int(v) if isinstance(v, (int, float, np.integer, np.floating)) else v
    return [{"g": g.game_id, "d": g.game_date, "t": clean(g.tip_utc), "h": g.home, "a": g.away,
             "st": int(g.status), "hs": clean(g.home_score), "as": clean(g.away_score)}
            for g in s.itertuples()]


def write_all(out_dir: Path, *, season: str, today: date, players: list, teams: list,
              schedule: list, metrics: dict, sources: dict, last_game: str | None) -> None:
    _dump(players, out_dir / "players.json")
    _dump(teams, out_dir / "teams.json")
    _dump(schedule, out_dir / "schedule.json")
    _dump({
        "updated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "season": season, "asOf": today.isoformat(), "lastGame": last_game,
        "stats": STATS, "defaultScoring": DEFAULT_SCORING,
        "model": metrics, "sources": sources, "playerCount": len(players),
    }, out_dir / "meta.json")
