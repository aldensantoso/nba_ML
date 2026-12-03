"""Build feature rows for upcoming games and turn model output into projections."""
from __future__ import annotations

import logging
from datetime import date, timedelta

import numpy as np
import pandas as pd

from .config import PLAY_PROB, STATS, TRI_TO_NBA_ID
from .features import ALLOWED_STATS, ROTATION_MIN, RECENT_DAYS

log = logging.getLogger(__name__)

_OUT = {"out", "suspension", "injured reserve"}


# --------------------------------------------------------------------------- availability
def play_prob(status: str | None, return_date: str | None, game_day: date, today: date,
              first_game: bool, idle_team_games: int = 0) -> float:
    """Chance the player suits up for a given game (heuristic, see README)."""
    s = (status or "active").strip().lower()
    ahead = (game_day - today).days
    if s in _OUT:
        if return_date:
            try:
                return 0.85 if game_day >= date.fromisoformat(return_date[:10]) else 0.0
            except ValueError:
                pass
        return 0.0 if ahead <= 3 else 0.25
    if s in PLAY_PROB and s != "active":
        p = PLAY_PROB[s]
        return p if (first_game or ahead <= 1) else max(p, 0.85)
    # Healthy but not playing lately (out of the rotation, G League, etc.)
    if idle_team_games >= 10:
        return 0.1
    if idle_team_games >= 5:
        return 0.35
    return 1.0


# --------------------------------------------------------------------------- candidates
def candidates(logs: pd.DataFrame, season: str, today: date, espn_match: pd.DataFrame | None) -> pd.DataFrame:
    """Players we project: anyone who played this season, plus recent players from last season
    still on an NBA roster. Team = ESPN roster team when known (catches trades/signings)."""
    last = (logs.sort_values("game_date").groupby("player_id").tail(1)
                [["player_id", "player_name", "team_id", "team", "game_date", "season"]])
    cutoff = (today - timedelta(days=60)).isoformat()
    last = last.reset_index(drop=True)
    keep = (last.season == season) | (last.game_date >= cutoff)
    if espn_match is not None and "espn_id" in espn_match:
        on_roster = set(espn_match.loc[espn_match.espn_id.notna() & espn_match.roster_team.notna(), "player_id"])
        keep |= last.player_id.isin(on_roster)
        last = last.merge(espn_match[["player_id", "roster_team"]].drop_duplicates("player_id"),
                          on="player_id", how="left")
        last["team"] = last.roster_team.fillna(last.team)
        last["team_id"] = last.team.map(TRI_TO_NBA_ID).fillna(last.team_id).astype(int)
        last = last.drop(columns="roster_team")
    return last[keep.to_numpy()].rename(columns={"game_date": "last_game"}).reset_index(drop=True)


def upcoming_games(schedule: pd.DataFrame, today: date, days: int) -> pd.DataFrame:
    end = (today + timedelta(days=days)).isoformat()
    up = schedule[(schedule.status != 3) & (schedule.game_date >= today.isoformat())
                  & (schedule.game_date <= end)]
    home = up.assign(team_id=up.home_id, opp_id=up.away_id, opp=up.away, home=1)
    away = up.assign(team_id=up.away_id, opp_id=up.home_id, opp=up.home, home=0)
    tg = pd.concat([home, away])[["game_id", "game_date", "team_id", "opp_id", "opp", "home"]]
    return tg.sort_values(["team_id", "game_date"]).reset_index(drop=True)


# --------------------------------------------------------------------------- feature rows
def future_rows(cands: pd.DataFrame, games: pd.DataFrame, season: str) -> pd.DataFrame:
    """One placeholder row per candidate for their team's next game."""
    first = games.groupby("team_id").head(1)
    rows = cands.merge(first, on="team_id", how="inner")
    rows = rows.assign(season=season, game_type="reg", is_future=1, starter=np.nan,
                       PLUS_MINUS=np.nan, **{s: np.nan for s in STATS})
    return rows.drop(columns=["last_game"])


def team_missing_future(state: dict, avail: dict, team_id: int, player_id: int,
                        game_day: date, today: date) -> float:
    """Expected rotation minutes missing for a future game, from the injury report."""
    tday = (today - date(1970, 1, 1)).days
    total = 0.0
    for p, (last_day, l10) in state.get(team_id, {}).items():
        if p == player_id or l10 < ROTATION_MIN or tday - last_day > RECENT_DAYS:
            continue
        inj = avail.get(p)
        if inj:
            total += l10 * (1 - play_prob(inj[0], inj[1], game_day, today, first_game=False))
    return total


def expand_and_override(base: pd.DataFrame, games: pd.DataFrame, ratings: pd.DataFrame,
                        state: dict, avail: dict, today: date) -> pd.DataFrame:
    """Copy each player's next-game feature row onto all of his team's upcoming games and
    replace the game-specific features (opponent, rest, home, injured teammates)."""
    rcols = ["pace", "drtg", "ortg", *[f"allow_{s}" for s in ALLOWED_STATS]]
    lp, lr = ratings.attrs["league_pace"], ratings.attrs["league_rtg"]
    defaults = {"pace": lp, "drtg": lr, "ortg": lr, **{f"allow_{s}": 1.0 for s in ALLOWED_STATS}}
    rt = ratings.reindex(columns=rcols)

    def rating(tid, col):
        v = rt[col].get(tid, np.nan) if tid in rt.index else np.nan
        return defaults[col] if pd.isna(v) else float(v)

    out = []
    for _, row in base.iterrows():
        tg = games[games.team_id == row.team_id]
        prev_day = None
        for k, g in enumerate(tg.itertuples()):
            r = row.copy()
            gday = date.fromisoformat(g.game_date)
            r["game_id"], r["game_date"], r["opp_id"], r["opp"], r["home"] = (
                g.game_id, g.game_date, g.opp_id, g.opp, g.home)
            if k > 0:
                rest = (gday - prev_day).days
                r["days_rest"], r["b2b"], r["returning"] = min(rest, 7), float(rest == 1), 0.0
            for c in rcols:
                r[f"opp_{c}"] = rating(g.opp_id, c)
            r["team_pace"], r["team_ortg"] = rating(row.team_id, "pace"), rating(row.team_id, "ortg")
            r["team_missing_min"] = team_missing_future(state, avail, row.team_id, row.player_id, gday, today)
            r["game_index"] = k
            prev_day = gday
            out.append(r)
    return pd.DataFrame(out).reset_index(drop=True)


# --------------------------------------------------------------------------- injury risk
def injury_risk(logs: pd.DataFrame, season: str, age: float | None, status: str | None,
                player_id: int) -> int:
    """0-100 heuristic: recent share of team games missed + age + current status."""
    pl = logs[logs.player_id == player_id]
    recent = sorted(pl.season.unique())[-2:]
    missed = []
    for s in recent:
        ps = pl[pl.season == s]
        if ps.MIN.mean() < 15:
            continue  # bench players miss games for non-injury reasons
        for tid, part in ps.groupby("team_id"):
            team_games = logs[(logs.season == s) & (logs.team_id == tid)
                              & (logs.game_date >= part.game_date.min())
                              & (logs.game_date <= part.game_date.max())].game_id.nunique()
            if team_games >= 10:
                missed.append(1 - len(part) / team_games)
    miss = float(np.mean(missed)) if missed else 0.15
    age = 27 if age is None or pd.isna(age) else age   # unknown age (no ESPN match) -> league-typical
    age_t = min(max((age - 28) * 0.035, 0), 0.3)
    st = (status or "active").lower()
    st_t = 0.5 if st in _OUT else 0.25 if st in PLAY_PROB and st != "active" else 0.0
    risk = 1 - (1 - min(miss * 1.5, 0.8)) * (1 - age_t) * (1 - st_t)
    return int(round(100 * risk))
