"""Loading and saving the player game-log tables.

- data/history/player_games_hist.csv.gz : finished past seasons (committed to git, rarely changes)
- data/store/current_season.csv.gz      : current season, grown by each run (kept in the
                                           GitHub Actions cache; rebuilt from cdn.nba.com if lost)
"""
from __future__ import annotations

import logging
from pathlib import Path

import pandas as pd

from .config import GAME_TYPES, HISTORY_FILE, STATS, STORE_FILE, TRI_TO_NBA_ID

log = logging.getLogger(__name__)

COLUMNS = ["season", "game_id", "game_date", "game_type", "player_id", "player_name",
           "team_id", "team", "opp_id", "opp", "home", "starter", *STATS, "PLUS_MINUS"]


def _read(path: Path) -> pd.DataFrame:
    if not path.exists():
        return pd.DataFrame(columns=COLUMNS)
    df = pd.read_csv(path, dtype={"game_id": str, "season": str})
    df["game_id"] = df["game_id"].str.zfill(10)
    return df


def load_history() -> pd.DataFrame:
    return _read(HISTORY_FILE)


def load_store() -> pd.DataFrame:
    return _read(STORE_FILE)


def save(df: pd.DataFrame, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    df = df[COLUMNS].sort_values(["game_date", "game_id", "team_id", "player_id"])
    df.to_csv(path, index=False, compression="gzip", float_format="%.2f")


def combine(*frames: pd.DataFrame) -> pd.DataFrame:
    frames = [f for f in frames if len(f)]
    if not frames:
        return pd.DataFrame(columns=COLUMNS)
    df = pd.concat(frames, ignore_index=True)
    df = df.drop_duplicates(["game_id", "player_id"], keep="last")
    df["game_date"] = pd.to_datetime(df["game_date"]).dt.strftime("%Y-%m-%d")
    for c in STATS:
        df[c] = pd.to_numeric(df[c], errors="coerce").fillna(0.0)
    return df.reset_index(drop=True)


def archive_finished_seasons(store: pd.DataFrame, history: pd.DataFrame,
                             current_season: str) -> tuple[pd.DataFrame, pd.DataFrame, bool]:
    """When a new season starts, move last season out of the cache into the committed history."""
    old = store[store.season != current_season]
    if old.empty:
        return store, history, False
    log.info("Archiving %d rows from finished season(s) %s into history",
             len(old), sorted(old.season.unique()))
    history = combine(history, old)
    store = store[store.season == current_season]
    return store, history, True


def convert_nba_api_logs(raw: pd.DataFrame) -> pd.DataFrame:
    """Convert stats.nba.com PlayerGameLogs output (what notebook 01 saved) to our format."""
    df = raw.copy()
    df["game_id"] = df["GAME_ID"].astype(str).str.zfill(10)
    df["game_type"] = df["game_id"].str[:3].map(GAME_TYPES)
    df = df[df.game_type.notna()]
    df = df[df["MIN"].fillna(0) > 0]
    home = df["MATCHUP"].str.contains("vs.")
    opp = df["MATCHUP"].str.split(r" vs\. | @ ", regex=True).str[-1].str.strip()
    out = pd.DataFrame({
        "season": df.get("SEASON", df.get("SEASON_YEAR")).astype(str),
        "game_id": df["game_id"],
        "game_date": pd.to_datetime(df["GAME_DATE"]).dt.strftime("%Y-%m-%d"),
        "game_type": df["game_type"],
        "player_id": df["PLAYER_ID"].astype(int),
        "player_name": df["PLAYER_NAME"],
        "team_id": df["TEAM_ID"].astype(int),
        "team": df["TEAM_ABBREVIATION"],
        "opp_id": opp.map(TRI_TO_NBA_ID),
        "opp": opp,
        "home": home.astype(int),
        "starter": pd.NA,   # not in PlayerGameLogs
        "PLUS_MINUS": df["PLUS_MINUS"],
    })
    for s in STATS:
        out[s] = df[s].astype(float)
    out["MIN"] = out["MIN"].round(2)
    return out[COLUMNS].dropna(subset=["opp_id"])


def backfill_history_from_nba_api(seasons: list[str]) -> pd.DataFrame:
    """Optional: pull past seasons from stats.nba.com (works from a home network, often
    blocked from cloud servers). Requires `pip install nba_api`."""
    import time

    from nba_api.stats.endpoints import playergamelogs  # type: ignore

    frames = []
    for season in seasons:
        for stype in ("Regular Season", "PlayIn", "Playoffs"):
            log.info("nba_api: %s %s", season, stype)
            raw = playergamelogs.PlayerGameLogs(season_nullable=season,
                                                season_type_nullable=stype,
                                                timeout=60).get_data_frames()[0]
            raw["SEASON"] = season
            frames.append(convert_nba_api_logs(raw))
            time.sleep(2)
    return combine(*frames)
