"""Shared constants for the pipeline."""
from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]          # repo root (nba_ML/)
DATA_DIR = ROOT / "data"
HISTORY_FILE = DATA_DIR / "history" / "player_games_hist.csv.gz"   # frozen past seasons (committed)
STORE_DIR = DATA_DIR / "store"                                     # current season cache (not committed)
STORE_FILE = STORE_DIR / "current_season.csv.gz"
BIO_FILE = DATA_DIR / "history" / "player_bio.csv"                 # birthdates etc. (committed, small)
WEB_DATA_DIR = ROOT / "web" / "public" / "data"                    # JSON the website reads

# Stats we model, in a fixed order. The website relies on this order (meta.json carries it too).
STATS = [
    "MIN", "PTS", "REB", "AST", "STL", "BLK", "TOV",
    "FG3M", "FG3A", "FGM", "FGA", "FTM", "FTA", "OREB", "DREB", "PF",
]
COUNT_STATS = [s for s in STATS if s != "MIN"]

# ESPN's default head-to-head points scoring, used until you connect your league.
DEFAULT_SCORING = {
    "PTS": 1, "FG3M": 1, "FGA": -1, "FGM": 2, "FTA": -1, "FTM": 1,
    "REB": 1, "AST": 2, "STL": 4, "BLK": 4, "TOV": -2,
}

# How many past seasons to train on (current season + this many before it).
TRAIN_PAST_SEASONS = 3

# NBA game-id prefixes: 002 regular season, 004 playoffs, 005 play-in.
GAME_TYPES = {"002": "reg", "004": "playoff", "005": "playin"}

# NBA team id -> tricode (stable across seasons).
NBA_TEAMS = {
    1610612737: "ATL", 1610612738: "BOS", 1610612751: "BKN", 1610612766: "CHA",
    1610612741: "CHI", 1610612739: "CLE", 1610612742: "DAL", 1610612743: "DEN",
    1610612765: "DET", 1610612744: "GSW", 1610612745: "HOU", 1610612754: "IND",
    1610612746: "LAC", 1610612747: "LAL", 1610612763: "MEM", 1610612748: "MIA",
    1610612749: "MIL", 1610612750: "MIN", 1610612740: "NOP", 1610612752: "NYK",
    1610612760: "OKC", 1610612753: "ORL", 1610612755: "PHI", 1610612756: "PHX",
    1610612757: "POR", 1610612758: "SAC", 1610612759: "SAS", 1610612761: "TOR",
    1610612762: "UTA", 1610612764: "WAS",
}
TRI_TO_NBA_ID = {v: k for k, v in NBA_TEAMS.items()}

# ESPN team id (also ESPN fantasy "proTeamId") -> NBA tricode.
ESPN_TEAMS = {
    1: "ATL", 2: "BOS", 3: "NOP", 4: "CHI", 5: "CLE", 6: "DAL", 7: "DEN", 8: "DET",
    9: "GSW", 10: "HOU", 11: "IND", 12: "LAC", 13: "LAL", 14: "MIA", 15: "MIL",
    16: "MIN", 17: "BKN", 18: "NYK", 19: "ORL", 20: "PHI", 21: "PHX", 22: "POR",
    23: "SAC", 24: "SAS", 25: "OKC", 26: "UTA", 27: "WAS", 28: "TOR", 29: "MEM",
    30: "CHA",
}

# Chance a player suits up, by injury status (ESPN wording, lower-cased).
PLAY_PROB = {
    "active": 1.0, "probable": 0.9, "day-to-day": 0.65, "questionable": 0.5,
    "doubtful": 0.2, "out": 0.0, "suspension": 0.0, "injured reserve": 0.0,
}

# Days of upcoming schedule to project.
PROJECTION_DAYS = 15
