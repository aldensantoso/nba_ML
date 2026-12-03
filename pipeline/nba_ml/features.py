"""Feature engineering.

Every feature for a game is computed only from games *before* it (the shift(1)
rule from your old notebook), so the model never peeks at the result it predicts.

Feature groups
- Recent form: last 3 / 5 / 10 game averages and a 7-game exponential average for every stat
- Season-to-date and previous-season averages (stable baseline)
- Role: minutes volatility, start rate, usage per 36, shot profile (3PA rate, FT rate, TS%)
- Schedule: days of rest, back-to-back, home/away, returning from a long absence
- Opponent: pace, defensive rating and how much of each stat they allow vs league average
- Team context: own team pace, and rotation minutes missing (injured teammates -> more usage)
- Age
"""
from __future__ import annotations

from collections import defaultdict, deque

import numpy as np
import pandas as pd

from .config import STATS

ROLL_WINDOWS = (3, 5, 10)
ALLOWED_STATS = ["PTS", "REB", "AST", "FG3M", "STL", "BLK", "TOV", "OREB"]
SHRINK_GAMES = 8          # early-season team ratings are pulled toward league average
ROTATION_MIN = 10.0       # a teammate counts as "rotation" with >= this many L10 minutes
RECENT_DAYS = 14          # ...and if he played within this many days


def next_season(s: str) -> str:
    y = int(s[:4]) + 1
    return f"{y}-{str(y + 1)[-2:]}"


def prev_season(s: str) -> str:
    y = int(s[:4]) - 1
    return f"{y}-{str(y + 1)[-2:]}"


# --------------------------------------------------------------------------- teams
def team_table(logs: pd.DataFrame) -> pd.DataFrame:
    """One row per team-game with opponent-adjusted ratings *before* and *after* that game."""
    agg = {s: "sum" for s in ["PTS", "FGA", "FTA", "OREB", "TOV", *ALLOWED_STATS]}
    tg = (logs.groupby(["game_id", "team_id"], sort=False)
              .agg(game_date=("game_date", "first"), season=("season", "first"),
                   opp_id=("opp_id", "first"), **{k: (k, v) for k, v in agg.items()})
              .reset_index())
    tg = tg.loc[:, ~tg.columns.duplicated()]
    tg["poss"] = tg.FGA + 0.44 * tg.FTA - tg.OREB + tg.TOV
    opp = tg[["game_id", "team_id", "poss", *ALLOWED_STATS]].rename(
        columns={"team_id": "opp_id", "poss": "opp_poss", **{s: f"alw_{s}" for s in ALLOWED_STATS}})
    tg = tg.merge(opp, on=["game_id", "opp_id"], how="left")
    tg = tg.sort_values(["team_id", "game_date", "game_id"]).reset_index(drop=True)

    # League rates per season
    lg = tg.groupby("season").agg(L_poss=("poss", "mean"), tot_poss=("poss", "sum"),
                                  **{f"L_{s}": (s, "sum") for s in ALLOWED_STATS})
    for s in ALLOWED_STATS:
        lg[f"L_{s}"] = lg[f"L_{s}"] / lg["tot_poss"]          # per possession
    tg = tg.merge(lg.drop(columns="tot_poss"), left_on="season", right_index=True, how="left")

    keys = [tg.team_id, tg.season]
    k = SHRINK_GAMES
    cols = {"n": np.ones(len(tg)), "poss": tg.poss, "opp_poss": tg.opp_poss, "PTS": tg.PTS,
            **{f"alw_{s}": tg[f"alw_{s}"] for s in ALLOWED_STATS}}
    for name, series in cols.items():
        post = pd.Series(series, index=tg.index).groupby(keys).cumsum()
        tg[f"c_{name}"] = post                        # including this game
        tg[f"p_{name}"] = post - series               # before this game

    for when in ("p", "c"):
        n, poss, oposs = tg[f"{when}_n"], tg[f"{when}_poss"], tg[f"{when}_opp_poss"]
        tg[f"{when}_pace"] = (poss + k * tg.L_poss) / (n + k)
        tg[f"{when}_ortg"] = 100 * (tg[f"{when}_PTS"] + k * tg.L_poss * tg.L_PTS) / (poss + k * tg.L_poss)
        for s in ALLOWED_STATS:
            rate = (tg[f"{when}_alw_{s}"] + k * tg.L_poss * tg[f"L_{s}"]) / (oposs + k * tg.L_poss)
            tg[f"{when}_allow_{s}"] = rate / tg[f"L_{s}"]
        tg[f"{when}_drtg"] = 100 * tg.L_PTS * tg[f"{when}_allow_PTS"]
    return tg


def current_team_ratings(tg: pd.DataFrame, season: str) -> pd.DataFrame:
    """Each team's latest ratings for the given season (league average if no games yet)."""
    cols = ["pace", "ortg", "drtg", *[f"allow_{s}" for s in ALLOWED_STATS]]
    cur = tg[tg.season == season].sort_values("game_date").groupby("team_id").tail(1)
    out = cur.set_index("team_id")[[f"c_{c}" for c in cols] + ["c_n"]]
    out.columns = [*cols, "gp"]
    if len(cur):
        lpace, lpts = cur.L_poss.iloc[0], cur.L_PTS.iloc[0]
    else:  # season hasn't started: fall back to last season's league numbers
        last = tg.sort_values("game_date").tail(1)
        lpace, lpts = float(last.L_poss.iloc[0]), float(last.L_PTS.iloc[0])
    out.attrs["league_pace"], out.attrs["league_rtg"] = float(lpace), float(100 * lpts)
    return out


# --------------------------------------------------------------------------- missing teammates
def missing_minutes(logs: pd.DataFrame):
    """Rotation minutes each team was missing in each game (injured/resting teammates).

    Returns (dict[(game_id, team_id)] -> minutes, final per-team state) where the state maps
    team_id -> {player_id: (last_date, avg L10 minutes)} for projecting future games.
    """
    df = logs[["game_id", "game_date", "team_id", "player_id", "MIN"]].sort_values(
        ["game_date", "game_id"])
    dates = pd.to_datetime(df.game_date).values.astype("datetime64[D]").astype(int)
    df = df.assign(day=dates)
    mins: dict[int, deque] = defaultdict(lambda: deque(maxlen=10))
    last_seen: dict[int, tuple[int, int]] = {}            # player -> (team_id, day)
    team_players: dict[int, set] = defaultdict(set)
    result: dict[tuple[str, int], float] = {}

    for (gid, tid), grp in df.groupby(["game_id", "team_id"], sort=False):
        day = int(grp.day.iloc[0])
        present = set(grp.player_id)
        miss = 0.0
        for p in team_players[tid]:
            if p in present:
                continue
            t, d = last_seen[p]
            if t == tid and 0 < day - d <= RECENT_DAYS:
                avg = float(np.mean(mins[p]))
                if avg >= ROTATION_MIN:
                    miss += avg
        result[(gid, tid)] = miss
        for p, m in zip(grp.player_id, grp.MIN):
            prev = last_seen.get(p)
            if prev and prev[0] != tid:
                team_players[prev[0]].discard(p)          # traded
            team_players[tid].add(p)
            last_seen[p] = (tid, day)
            mins[p].append(float(m))

    state = {tid: {p: (last_seen[p][1], float(np.mean(mins[p]))) for p in ps
                   if last_seen[p][0] == tid} for tid, ps in team_players.items()}
    return result, state


# --------------------------------------------------------------------------- players
def _days(s: pd.Series) -> pd.Series:
    return pd.to_datetime(s).values.astype("datetime64[D]").astype(int)


def player_features(df: pd.DataFrame, tg: pd.DataFrame, missing: dict,
                    bio: pd.DataFrame | None) -> pd.DataFrame:
    """Add feature columns. `df` may include future rows (is_future=1, stats NaN) at the
    end of each player's history; they receive features from all real games before them."""
    df = df.copy()
    if "is_future" not in df:
        df["is_future"] = 0
    df = df.sort_values(["player_id", "game_date", "game_id"]).reset_index(drop=True)
    pid = df.player_id
    g = df.groupby("player_id", sort=False)
    gs = [df.player_id, df.season]
    feats: dict[str, pd.Series] = {}

    for s in STATS:
        sh = g[s].shift(1)
        shg = sh.groupby(pid)
        for w in ROLL_WINDOWS:
            feats[f"{s}_l{w}"] = shg.rolling(w, min_periods=1).mean().reset_index(level=0, drop=True)
        feats[f"{s}_ewm"] = shg.transform(lambda x: x.ewm(span=7, min_periods=1).mean())
        shs = df.groupby(gs)[s].shift(1)
        cnt = shs.notna().groupby(gs).cumsum()
        feats[f"{s}_szn"] = (shs.groupby(gs).cumsum() / cnt.replace(0, np.nan))
        if s == "MIN":
            feats["gp_szn"] = cnt.astype(float)
            feats["MIN_std_l10"] = shg.rolling(10, min_periods=2).std().reset_index(level=0, drop=True)

    # Rolling sums for shot profile / efficiency (last 10)
    def roll_sum(col: str) -> pd.Series:
        return g[col].shift(1).groupby(pid).rolling(10, min_periods=1).sum().reset_index(level=0, drop=True)

    fga, fg3a, fta = roll_sum("FGA"), roll_sum("FG3A"), roll_sum("FTA")
    pts, tov, mn = roll_sum("PTS"), roll_sum("TOV"), roll_sum("MIN")
    feats["fg3a_rate_l10"] = fg3a / fga.replace(0, np.nan)
    feats["ftr_l10"] = fta / fga.replace(0, np.nan)
    feats["ts_l10"] = pts / (2 * (fga + 0.44 * fta)).replace(0, np.nan)
    feats["usage36_l10"] = 36 * (fga + 0.44 * fta + tov) / mn.replace(0, np.nan)
    feats["start_rate_l5"] = (g["starter"].shift(1).astype(float).groupby(pid)
                              .rolling(5, min_periods=1).mean().reset_index(level=0, drop=True))

    # Previous season averages
    real = df[df.is_future != 1]
    prev = real.groupby(["player_id", "season"])[STATS].mean()
    prev.columns = [f"{c}_prev" for c in prev.columns]
    prev = prev.reset_index()
    prev["season"] = prev.season.map(next_season)
    out = pd.concat([df, pd.DataFrame(feats)], axis=1).merge(prev, on=["player_id", "season"], how="left")

    # Schedule
    day = _days(out.game_date)
    prev_day = pd.Series(day).groupby(out.player_id.values).shift(1)
    out["days_rest"] = (day - prev_day.values)
    out["returning"] = (out.days_rest >= 8).astype(float)
    out["days_rest"] = out.days_rest.clip(upper=7).fillna(7)
    out["b2b"] = (out.days_rest == 1).astype(float)

    # Opponent & own team ratings as of before the game
    rcols = ["p_pace", "p_drtg", "p_ortg", *[f"p_allow_{s}" for s in ALLOWED_STATS]]
    opp = tg[["game_id", "team_id", *rcols]].rename(
        columns={"team_id": "opp_id", **{c: "opp_" + c[2:] for c in rcols}})
    own = tg[["game_id", "team_id", "p_pace", "p_ortg"]].rename(
        columns={"p_pace": "team_pace", "p_ortg": "team_ortg"})
    out = out.merge(opp, on=["game_id", "opp_id"], how="left").merge(own, on=["game_id", "team_id"], how="left")

    out["team_missing_min"] = [missing.get((g_, t), np.nan) for g_, t in zip(out.game_id, out.team_id)]

    # Age
    if bio is not None and len(bio) and "dob" in bio:
        dob = bio.dropna(subset=["dob"]).drop_duplicates("player_id").set_index("player_id").dob
        d = pd.to_datetime(out.player_id.map(dob), errors="coerce")
        out["age"] = (pd.to_datetime(out.game_date) - d).dt.days / 365.25
    else:
        out["age"] = np.nan
    return out


FEATURES = (
    [f"{s}_{k}" for s in STATS for k in (*[f"l{w}" for w in ROLL_WINDOWS], "ewm", "szn", "prev")]
    + ["gp_szn", "MIN_std_l10", "fg3a_rate_l10", "ftr_l10", "ts_l10", "usage36_l10",
       "start_rate_l5", "days_rest", "returning", "b2b", "home",
       "opp_pace", "opp_drtg", "opp_ortg", *[f"opp_allow_{s}" for s in ALLOWED_STATS],
       "team_pace", "team_ortg", "team_missing_min", "age"]
)
