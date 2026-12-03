"""ESPN public site API: season schedule and per-game box scores.

Replaces cdn.nba.com, which started answering 403 Forbidden in December 2026.

ESPN uses its own ids, while the model's history (data/history) uses NBA.com ids. So:
- teams: ESPN team id -> tricode -> NBA team id (fixed tables in config.py)
- games: the ESPN event id, zero-padded to 10 characters ("0401910068"). It can never
  collide with an NBA game id, which starts with "002", "004" or "005".
- players: matched to their NBA id by name (data/history/player_bio.csv first, then the
  names in the history). Players new to the league get ESPN_ID_OFFSET + their ESPN id,
  which stays the same from run to run.
"""
from __future__ import annotations

import logging
import time
from datetime import date, datetime
from zoneinfo import ZoneInfo

import pandas as pd

from .. import ids
from ..config import BIO_FILE, ESPN_TEAMS, STATS, TRI_TO_NBA_ID
from ..http import get_json

log = logging.getLogger(__name__)

TEAM_SCHEDULE_URL = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/{tid}/schedule"
SUMMARY_URL = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary"
_HEADERS = {"Referer": "https://www.espn.com/", "Origin": "https://www.espn.com"}

# ESPN season types: 2 regular season, 3 postseason, 5 play-in.
SEASON_TYPES = {2: "reg", 3: "playoff", 5: "playin"}
ESPN_ID_OFFSET = 100_000_000   # NBA.com person ids are below 2 million
ET = ZoneInfo("America/New_York")

# ESPN box score key -> our stat. Made-attempted pairs ("17-23") are split below.
_SIMPLE = {"points": "PTS", "rebounds": "REB", "assists": "AST", "steals": "STL", "blocks": "BLK",
           "turnovers": "TOV", "offensiveRebounds": "OREB", "defensiveRebounds": "DREB",
           "fouls": "PF"}
_PAIRS = {"fieldGoalsMade-fieldGoalsAttempted": ("FGM", "FGA"),
          "threePointFieldGoalsMade-threePointFieldGoalsAttempted": ("FG3M", "FG3A"),
          "freeThrowsMade-freeThrowsAttempted": ("FTM", "FTA")}


def current_espn_season(today: date) -> int:
    """ESPN names a season by the year it ends: 2026-27 -> 2027."""
    return today.year + 1 if today.month >= 8 else today.year


def season_label(espn_year: int) -> str:
    return f"{espn_year - 1}-{str(espn_year)[2:]}"


def _team(espn_team_id) -> tuple[int, str] | None:
    tri = ESPN_TEAMS.get(int(espn_team_id))
    return (TRI_TO_NBA_ID[tri], tri) if tri else None


def _score(v):
    if isinstance(v, dict):
        v = v.get("value", v.get("displayValue"))
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return None


def _is_cup_final(comp: dict) -> bool:
    """The NBA Cup final doesn't count toward regular-season stats."""
    for n in comp.get("notes") or []:
        h = (n.get("headline") or "").lower()
        if "cup" in h and ("final" in h or "championship" in h) and "semi" not in h and "quarter" not in h:
            return True
    return False


def _game_row(ev: dict, gtype: str) -> dict | None:
    comp = (ev.get("competitions") or [{}])[0]
    if _is_cup_final(comp):
        return None
    sides = {c.get("homeAway"): c for c in comp.get("competitors", [])}
    if "home" not in sides or "away" not in sides:
        return None
    home, away = _team(sides["home"]["team"]["id"]), _team(sides["away"]["team"]["id"])
    if not home or not away:
        return None  # TBD playoff slot or a non-NBA opponent
    st = (comp.get("status") or ev.get("status") or {}).get("type", {})
    status = 3 if st.get("completed") else 2 if st.get("state") == "in" else 1
    tip = ev.get("date") or comp.get("date")
    tip_dt = datetime.fromisoformat(tip.replace("Z", "+00:00"))
    return {
        "game_id": str(ev["id"]).zfill(10),
        "game_date": tip_dt.astimezone(ET).date().isoformat(),
        "tip_utc": tip_dt.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "game_type": gtype,
        "status": status,
        "home_id": home[0], "home": home[1], "away_id": away[0], "away": away[1],
        "home_score": _score(sides["home"].get("score")) if status != 1 else None,
        "away_score": _score(sides["away"].get("score")) if status != 1 else None,
    }


def fetch_schedule(today: date | None = None, pause: float = 0.15) -> tuple[str, pd.DataFrame]:
    """Return (season string like '2026-27', one row per game), built from all 30 team schedules."""
    today = today or datetime.now(ET).date()
    year = current_espn_season(today)
    # Playoff / play-in schedules only exist from spring on; skip those requests the rest of the year.
    types = [2, 5, 3] if 4 <= today.month <= 7 else [2]
    rows, failed = [], []
    for tid, tri in ESPN_TEAMS.items():
        for stype in types:
            try:
                data = get_json(TEAM_SCHEDULE_URL.format(tid=tid),
                                params={"season": year, "seasontype": stype}, headers=_HEADERS)
            except Exception as err:  # noqa: BLE001
                log.warning("ESPN schedule %s type %d failed: %s", tri, stype, err)
                failed.append(tri)
                continue
            for ev in (data or {}).get("events", []):
                r = _game_row(ev, SEASON_TYPES[stype])
                if r:
                    rows.append(r)
            time.sleep(pause)
    if len(set(failed)) > 5 or not rows:
        raise RuntimeError(f"ESPN schedule failed for too many teams: {sorted(set(failed))}")
    df = pd.DataFrame(rows).drop_duplicates("game_id")
    return season_label(year), df.sort_values(["game_date", "game_id"]).reset_index(drop=True)


# --------------------------------------------------------------------------- box scores
def _num(v) -> float:
    try:
        return float(str(v).replace("+", ""))
    except (TypeError, ValueError):
        return 0.0


def _player_lines(data: dict, game: dict, season: str) -> list[dict]:
    out = []
    for team_block in (data.get("boxscore") or {}).get("players", []):
        t = _team(team_block["team"]["id"])
        if not t:
            continue
        is_home = 1 if t[0] == game["home_id"] else 0
        opp_id, opp = (game["away_id"], game["away"]) if is_home else (game["home_id"], game["home"])
        for block in team_block.get("statistics", []):
            keys = block.get("keys", [])
            for a in block.get("athletes", []):
                vals = a.get("stats") or []
                if a.get("didNotPlay") or len(vals) != len(keys):
                    continue
                s = dict(zip(keys, vals))
                mins = _num(s.get("minutes"))
                if mins <= 0:
                    continue
                ath = a.get("athlete", {})
                row = {
                    "season": season, "game_id": game["game_id"], "game_date": game["game_date"],
                    "game_type": game["game_type"],
                    "espn_id": int(ath["id"]),
                    "player_name": ath.get("displayName") or ath.get("shortName"),
                    "team_id": t[0], "team": t[1], "opp_id": opp_id, "opp": opp,
                    "home": is_home, "starter": 1 if a.get("starter") else 0,
                    "MIN": mins, "PLUS_MINUS": _num(s.get("plusMinus")),
                }
                for k, stat in _SIMPLE.items():
                    row[stat] = _num(s.get(k))
                for k, (made, att) in _PAIRS.items():
                    m, _, at = str(s.get(k, "0-0")).partition("-")
                    row[made], row[att] = _num(m), _num(at)
                out.append(row)
    return out


def _espn_to_nba_ids(lines: pd.DataFrame, history: pd.DataFrame) -> dict[int, int]:
    """ESPN athlete id -> NBA.com person id (or ESPN_ID_OFFSET + ESPN id for new players)."""
    mapping: dict[int, int] = {}
    if BIO_FILE.exists():
        bio = pd.read_csv(BIO_FILE).dropna(subset=["espn_id"])
        # If one ESPN id appears twice, the real NBA id (the smaller one) wins.
        bio = bio.sort_values("player_id", ascending=False)
        mapping.update({int(e): int(p) for e, p in zip(bio.espn_id, bio.player_id)})
    todo = lines[~lines.espn_id.isin(mapping)].drop_duplicates("espn_id")
    if len(todo) and len(history):
        known = (history.sort_values("game_date").groupby("player_id").tail(1)
                 [["player_id", "player_name", "team"]])
        espn_side = todo.rename(columns={"player_name": "espn_name"})[["espn_id", "espn_name", "team"]]
        m = ids.match(known, espn_side).dropna(subset=["espn_id"])
        # Keep only one-to-one matches, so two NBA players never share one ESPN id.
        m = m[~m.espn_id.duplicated(keep=False)]
        mapping.update({int(e): int(p) for e, p in zip(m.espn_id, m.player_id) if int(e) not in mapping})
    for e in lines.espn_id.unique():
        mapping.setdefault(int(e), ESPN_ID_OFFSET + int(e))
    return mapping


def fetch_new_boxscores(schedule: pd.DataFrame, season: str, have_game_ids: set[str],
                        history: pd.DataFrame, max_games: int = 1500,
                        pause: float = 0.2) -> pd.DataFrame:
    """Download box scores for finished games we don't have yet."""
    cols = ["season", "game_id", "game_date", "game_type", "player_id", "player_name",
            "team_id", "team", "opp_id", "opp", "home", "starter", *STATS, "PLUS_MINUS"]
    today = datetime.now(ET).date().isoformat()
    todo = schedule[(schedule.status == 3) & (~schedule.game_id.isin(have_game_ids))
                    & (schedule.game_date <= today)].head(max_games)
    log.info("Box scores to fetch: %d", len(todo))
    rows: list[dict] = []
    for i, game in enumerate(todo.to_dict("records"), 1):
        try:
            data = get_json(SUMMARY_URL, params={"event": game["game_id"].lstrip("0")}, headers=_HEADERS)
            lines = _player_lines(data or {}, game, season)
            if not lines:
                log.warning("No player lines yet for %s", game["game_id"])
            rows.extend(lines)
        except Exception as err:  # noqa: BLE001
            log.warning("Skipping box score %s: %s", game["game_id"], err)
        if i % 50 == 0:
            log.info("  ...%d/%d", i, len(todo))
        time.sleep(pause)
    if not rows:
        return pd.DataFrame(columns=cols)
    df = pd.DataFrame(rows)
    mapping = _espn_to_nba_ids(df, history)
    df["player_id"] = df.espn_id.map(mapping).astype(int)
    new_players = int((df.player_id >= ESPN_ID_OFFSET).groupby(df.player_id).first().sum())
    log.info("Box scores: %d player lines, %d players without an NBA id yet (new to the league)",
             len(df), new_players)
    return df[cols]
