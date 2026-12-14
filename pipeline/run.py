"""Run the whole pipeline: fetch -> features -> train -> project -> export JSON.

Usage (from the repo root):
    python pipeline/run.py                     # normal run (needs internet)
    python pipeline/run.py --train never       # reuse yesterday's model, just refresh data
    python pipeline/run.py --offline --as-of 2026-03-01
        # replay: pretend it's that date using only data/history (no internet needed)
"""
from __future__ import annotations

import argparse
import logging
import pickle
import sys
import time
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))

from nba_ml import export, features as F, ids, model, project, store  # noqa: E402
from nba_ml.config import (BIO_FILE, HISTORY_FILE, NBA_TEAMS, PROJECTION_DAYS, STATS,  # noqa: E402
                           STORE_DIR, STORE_FILE, TRAIN_PAST_SEASONS, WEB_DATA_DIR)

log = logging.getLogger("run")
MODEL_FILE = STORE_DIR / "model.pkl"


# --------------------------------------------------------------------------- helpers
def et_today() -> date:
    return datetime.now(ZoneInfo("America/New_York")).date()


def schedule_from_logs(logs: pd.DataFrame, as_of: str) -> pd.DataFrame:
    """For offline replay: rebuild a schedule from the logs; games on/after as_of are 'upcoming'."""
    t = logs.groupby(["game_id", "team_id"]).agg(game_date=("game_date", "first"),
                                                 game_type=("game_type", "first"),
                                                 team=("team", "first"), home=("home", "first"),
                                                 pts=("PTS", "sum")).reset_index()
    h, a = t[t.home == 1], t[t.home == 0]
    s = h.merge(a, on="game_id", suffixes=("_h", "_a"))
    sched = pd.DataFrame({
        "game_id": s.game_id, "game_date": s.game_date_h, "tip_utc": None,
        "game_type": s.game_type_h, "home_id": s.team_id_h, "home": s.team_h,
        "away_id": s.team_id_a, "away": s.team_a,
    })
    done = sched.game_date < as_of
    sched["status"] = np.where(done, 3, 1)
    sched["home_score"] = np.where(done, s.pts_h, None)
    sched["away_score"] = np.where(done, s.pts_a, None)
    return sched.sort_values(["game_date", "game_id"]).reset_index(drop=True)


def load_bio() -> pd.DataFrame:
    if BIO_FILE.exists():
        return pd.read_csv(BIO_FILE)
    return pd.DataFrame(columns=["player_id", "espn_id", "player_name", "dob", "pos"])


def update_bio(bio: pd.DataFrame, matched: pd.DataFrame) -> pd.DataFrame:
    new = matched.dropna(subset=["espn_id"])[["player_id", "espn_id", "player_name", "dob", "pos"]]
    # Today's matches are authoritative: drop older rows that gave one of these ESPN ids to someone else.
    bio = bio[~bio.espn_id.isin(new.espn_id)]
    bio = pd.concat([bio, new]).drop_duplicates("player_id", keep="last")
    BIO_FILE.parent.mkdir(parents=True, exist_ok=True)
    bio.sort_values("player_id").to_csv(BIO_FILE, index=False)
    return bio


def season_of(day: str, logs: pd.DataFrame) -> str:
    before = logs[logs.game_date <= day]
    return before.sort_values("game_date").season.iloc[-1] if len(before) else logs.season.max()


def idle_team_games(logs: pd.DataFrame, player_id: int, team_id: int, last_game: str) -> int:
    tg = logs[(logs.team_id == team_id) & (logs.game_date > last_game)]
    return int(tg.game_id.nunique())


# --------------------------------------------------------------------------- main
def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--offline", action="store_true", help="no network; replay from history")
    ap.add_argument("--as-of", help="YYYY-MM-DD (offline replay date)")
    ap.add_argument("--train", choices=["auto", "always", "never"], default="auto",
                    help="auto = retrain if the saved model is older than 20 hours")
    ap.add_argument("--out", default=str(WEB_DATA_DIR))
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    t0 = time.time()
    sources: dict[str, str] = {}

    history = store.load_history()
    espn_rosters = pd.DataFrame()
    injuries = pd.DataFrame()

    if args.offline:
        today = date.fromisoformat(args.as_of) if args.as_of else et_today()
        logs_all = store.combine(history, store.load_store())
        schedule = schedule_from_logs(logs_all, today.isoformat())
        logs = logs_all[logs_all.game_date < today.isoformat()]
        season = season_of(today.isoformat(), logs_all)
        sources["mode"] = f"offline replay as of {today}"
    else:
        from nba_ml.sources import espn, espn_games
        today = et_today()
        season, schedule = espn_games.fetch_schedule(today)
        sources["schedule"] = f"ok ({len(schedule)} games)"
        cur = store.load_store()
        cur, history, archived = store.archive_finished_seasons(cur, history, season)
        if archived:
            store.save(history, HISTORY_FILE)
        have = set(cur.game_id) | set(history.game_id)
        new = espn_games.fetch_new_boxscores(schedule, season, have, history)
        sources["boxscores"] = f"ok (+{new.game_id.nunique()} games)"
        cur = store.combine(cur, new)
        store.save(cur, STORE_FILE)
        logs = store.combine(history, cur)
        try:
            espn_rosters = espn.fetch_rosters()
            sources["espn_rosters"] = f"ok ({len(espn_rosters)} players)"
        except Exception as err:  # noqa: BLE001
            sources["espn_rosters"] = f"failed: {err}"
        try:
            injuries = espn.fetch_injuries()
            sources["espn_injuries"] = f"ok ({len(injuries)} listed)"
        except Exception as err:  # noqa: BLE001
            sources["espn_injuries"] = f"failed: {err}"

    seasons = sorted(logs.season.unique())
    keep = [s for s in seasons if s <= season][-(TRAIN_PAST_SEASONS + 1):]
    logs = logs[logs.season.isin(keep)].reset_index(drop=True)
    log.info("Season %s | as of %s | %d game logs (%s)", season, today, len(logs), ", ".join(keep))

    # ---- player identity, bio, injuries
    latest = logs.sort_values("game_date").groupby("player_id").tail(1)[["player_id", "player_name", "team"]]
    bio = load_bio()
    info = latest[["player_id"]].copy()
    if len(espn_rosters):
        matched = ids.match(latest, espn_rosters)
        log.info("Matched %d/%d players to ESPN", matched.espn_id.notna().sum(), len(matched))
        bio = update_bio(bio, matched)
        info = matched.rename(columns={"team": "nba_team"})
        roster_team = espn_rosters.set_index("espn_id").team
        info["roster_team"] = info.espn_id.map(lambda e: roster_team.get(e) if pd.notna(e) else None)
        inj = injuries.dropna(subset=["espn_id"]).drop_duplicates("espn_id").set_index("espn_id")
        info["inj_status"] = info.espn_id.map(lambda e: inj.status.get(e) if pd.notna(e) else None)
        info["inj_comment"] = info.espn_id.map(lambda e: inj.comment.get(e) if pd.notna(e) else None)
        info["inj_return"] = info.espn_id.map(lambda e: inj.return_date.get(e) if pd.notna(e) else None)
        for col, src in (("inj_long", "long_comment"), ("inj_type", "injury_type"), ("inj_updated", "updated")):
            if src in inj:
                info[col] = info.espn_id.map(lambda e, s=inj[src]: s.get(e) if pd.notna(e) else None)
        # Roster-level status as a fallback (e.g. "day-to-day")
        info["inj_status"] = info.inj_status.fillna(info.roster_injury_status)
    elif len(bio):
        info = info.merge(bio[["player_id", "espn_id", "pos", "dob"]], on="player_id", how="left")
    if "dob" in info:
        from_dob = (pd.Timestamp(today) - pd.to_datetime(info.dob, errors="coerce")).dt.days / 365.25
        info["age"] = from_dob.fillna(pd.to_numeric(info["age"], errors="coerce")) if "age" in info else from_dob
    info = info.drop_duplicates("player_id")

    # ---- candidates & upcoming games
    cands = project.candidates(logs, season, today, info if "roster_team" in info else None)
    games = project.upcoming_games(schedule, today, PROJECTION_DAYS)
    fut = project.future_rows(cands, games, season)
    log.info("Projecting %d players over %d team-games", fut.player_id.nunique(), len(games))

    # ---- features
    tg = F.team_table(logs)
    miss, state = F.missing_minutes(logs)
    feat = F.player_features(pd.concat([logs, fut], ignore_index=True), tg, miss, bio)

    # ---- model
    fresh = MODEL_FILE.exists() and (time.time() - MODEL_FILE.stat().st_mtime) < 20 * 3600
    metrics_file = STORE_DIR / "metrics.pkl"
    if args.train == "never" or (args.train == "auto" and fresh and not args.offline):
        models = pickle.loads(MODEL_FILE.read_bytes())
        metrics = pickle.loads(metrics_file.read_bytes()) if metrics_file.exists() else {}
        log.info("Using saved model")
    else:
        models, metrics = model.train(feat, keep, season)
        model.save(models, MODEL_FILE)
        metrics_file.write_bytes(pickle.dumps(metrics))
    metrics = {**metrics, "holdout_start": str(metrics.get("holdout_start", ""))}

    # ---- projections
    base = feat[feat.is_future == 1]
    ratings = F.current_team_ratings(tg, season)
    avail = {}
    if "inj_status" in info:
        for r in info.dropna(subset=["inj_status"]).itertuples():
            avail[r.player_id] = (r.inj_status, r.inj_return)
    rows = project.expand_and_override(base, games, ratings, state, avail, today)
    proj = pd.DataFrame()
    if len(rows):
        preds = model.predict(models, rows)
        proj = pd.concat([rows[["player_id", "game_id", "game_date", "opp", "home", "b2b", "game_index", "team_id"]],
                          preds], axis=1)
        last_game = cands.set_index("player_id").last_game
        idle = {pid: idle_team_games(logs, pid, tid, last_game[pid])
                for pid, tid in proj.groupby("player_id").team_id.first().items()}
        proj["play_prob"] = [
            project.play_prob(*(avail.get(p) or (None, None)), date.fromisoformat(d), today,
                              first_game=(k == 0), idle_team_games=idle.get(p, 0))
            for p, d, k in zip(proj.player_id, proj.game_date, proj.game_index)]

    # ---- export
    reg_left = schedule[(schedule.status != 3) & (schedule.game_date >= today.isoformat())
                        & (schedule.game_type == "reg")]
    ros = pd.concat([reg_left.home, reg_left.away]).value_counts().to_dict()
    ages = info.set_index("player_id").age.to_dict() if "age" in info else {}
    risk = {c.player_id: project.injury_risk(logs, season, ages.get(c.player_id),
                                             (avail.get(c.player_id) or (None,))[0], c.player_id)
            for c in cands.itertuples()}
    players = export.players_json(cands, logs, proj, season, info, ros, risk, today)
    teams = export.teams_json(ratings, schedule, season, today, NBA_TEAMS)
    sched = export.schedule_json(schedule, today, PROJECTION_DAYS)
    export.write_all(Path(args.out), season=season, today=today, players=players, teams=teams,
                     schedule=sched, metrics=metrics, sources=sources,
                     last_game=logs.game_date.max() if len(logs) else None)
    log.info("Done in %.0fs", time.time() - t0)


if __name__ == "__main__":
    main()
