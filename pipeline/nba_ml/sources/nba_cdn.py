"""NBA's public CDN (cdn.nba.com): season schedule and per-game box scores.

These static JSON files are what nba.com itself loads. Unlike stats.nba.com
(which nba_api uses) they are not blocked from cloud servers, so they work from
GitHub Actions.
"""
from __future__ import annotations

import logging
import re
import time
from datetime import date

import pandas as pd

from ..config import GAME_TYPES, STATS
from ..http import get_json

log = logging.getLogger(__name__)

SCHEDULE_URL = "https://cdn.nba.com/static/json/staticData/scheduleLeagueV2.json"
BOXSCORE_URL = "https://cdn.nba.com/static/json/liveData/boxscore/boxscore_{gid}.json"


def _parse_date(game: dict, fallback: str | None) -> str | None:
    for key in ("gameDateEst", "gameDateTimeEst"):
        v = game.get(key)
        if v and len(v) >= 10 and not v.startswith("1900"):
            return v[:10]
    if fallback:  # "10/21/2025 00:00:00"
        m = re.match(r"(\d{2})/(\d{2})/(\d{4})", fallback)
        if m:
            return f"{m.group(3)}-{m.group(1)}-{m.group(2)}"
    return None


def fetch_schedule() -> tuple[str, pd.DataFrame]:
    """Return (season string like '2026-27', one row per game)."""
    data = get_json(SCHEDULE_URL)
    ls = data["leagueSchedule"]
    season = ls.get("seasonYear")
    rows = []
    for gd in ls.get("gameDates", []):
        for g in gd.get("games", []):
            gid = str(g.get("gameId", ""))
            gtype = GAME_TYPES.get(gid[:3])
            if not gtype:
                continue  # preseason, All-Star, NBA Cup final (doesn't count for stats)
            home, away = g.get("homeTeam", {}), g.get("awayTeam", {})
            if not home.get("teamId") or not away.get("teamId"):
                continue  # TBD playoff / play-in slots
            rows.append({
                "game_id": gid,
                "game_date": _parse_date(g, gd.get("gameDate")),
                "tip_utc": g.get("gameDateTimeUTC") or g.get("gameDateUTC"),
                "game_type": gtype,
                "status": int(g.get("gameStatus") or 1),   # 1 scheduled, 2 live, 3 final
                "home_id": int(home["teamId"]), "home": home.get("teamTricode"),
                "away_id": int(away["teamId"]), "away": away.get("teamTricode"),
                "home_score": home.get("score"), "away_score": away.get("score"),
            })
    df = pd.DataFrame(rows).dropna(subset=["game_date"]).drop_duplicates("game_id")
    return season, df.sort_values(["game_date", "game_id"]).reset_index(drop=True)


def _minutes(v) -> float:
    if v is None:
        return 0.0
    if isinstance(v, (int, float)):
        return float(v)
    m = re.match(r"PT(\d+)M([\d.]+)S", str(v))
    if m:
        return int(m.group(1)) + float(m.group(2)) / 60
    try:
        mm, ss = str(v).split(":")
        return int(mm) + int(ss) / 60
    except ValueError:
        return 0.0


_STAT_KEYS = {
    "PTS": "points", "REB": "reboundsTotal", "AST": "assists", "STL": "steals",
    "BLK": "blocks", "TOV": "turnovers", "FG3M": "threePointersMade",
    "FG3A": "threePointersAttempted", "FGM": "fieldGoalsMade", "FGA": "fieldGoalsAttempted",
    "FTM": "freeThrowsMade", "FTA": "freeThrowsAttempted", "OREB": "reboundsOffensive",
    "DREB": "reboundsDefensive", "PF": "foulsPersonal",
}


def fetch_boxscore(game: dict, season: str) -> list[dict]:
    """Player lines (only players who played) for one finished game."""
    data = get_json(BOXSCORE_URL.format(gid=game["game_id"]))
    if not data or "game" not in data:
        return []
    g = data["game"]
    out = []
    for side, opp_side, is_home in (("homeTeam", "awayTeam", 1), ("awayTeam", "homeTeam", 0)):
        team, opp = g.get(side, {}), g.get(opp_side, {})
        for p in team.get("players", []):
            st = p.get("statistics", {}) or {}
            mins = _minutes(st.get("minutes") or st.get("minutesCalculated"))
            if mins <= 0:
                continue
            row = {
                "season": season, "game_id": game["game_id"], "game_date": game["game_date"],
                "game_type": game["game_type"],
                "player_id": int(p["personId"]),
                "player_name": p.get("name") or f"{p.get('firstName', '')} {p.get('familyName', '')}".strip(),
                "team_id": int(team["teamId"]), "team": team.get("teamTricode"),
                "opp_id": int(opp["teamId"]), "opp": opp.get("teamTricode"),
                "home": is_home, "starter": 1 if str(p.get("starter")) == "1" else 0,
                "MIN": round(mins, 2),
                "PLUS_MINUS": st.get("plusMinusPoints"),
            }
            for k, src in _STAT_KEYS.items():
                row[k] = st.get(src, 0) or 0
            out.append(row)
    return out


def fetch_new_boxscores(schedule: pd.DataFrame, season: str, have_game_ids: set[str],
                        max_games: int = 1500, pause: float = 0.25) -> pd.DataFrame:
    """Download box scores for finished games we don't have yet."""
    today = date.today().isoformat()
    todo = schedule[(schedule.status == 3) & (~schedule.game_id.isin(have_game_ids))
                    & (schedule.game_date <= today)]
    todo = todo.head(max_games)
    log.info("Box scores to fetch: %d", len(todo))
    rows: list[dict] = []
    for i, game in enumerate(todo.to_dict("records"), 1):
        try:
            rows.extend(fetch_boxscore(game, season))
        except Exception as err:  # noqa: BLE001
            log.warning("Skipping box score %s: %s", game["game_id"], err)
        if i % 50 == 0:
            log.info("  ...%d/%d", i, len(todo))
        time.sleep(pause)
    cols = ["season", "game_id", "game_date", "game_type", "player_id", "player_name",
            "team_id", "team", "opp_id", "opp", "home", "starter", *STATS, "PLUS_MINUS"]
    return pd.DataFrame(rows, columns=cols)
