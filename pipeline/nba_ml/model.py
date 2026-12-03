"""One gradient-boosted model per stat.

Projecting each stat separately (instead of one 'fantasy points' number) means any
league's scoring can be applied afterwards: expected fantasy points are just
sum(weight x expected stat). The models predict stats *given the player plays*;
availability (injuries) is applied on top.
"""
from __future__ import annotations

import logging
import pickle
import time
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor

from .config import COUNT_STATS, DEFAULT_SCORING, STATS
from .features import FEATURES

log = logging.getLogger(__name__)


def _make(stat: str, max_iter: int, early: bool) -> HistGradientBoostingRegressor:
    return HistGradientBoostingRegressor(
        loss="poisson" if stat in COUNT_STATS else "squared_error",
        learning_rate=0.08, max_iter=max_iter, max_leaf_nodes=31,
        min_samples_leaf=80, l2_regularization=1.0,
        early_stopping=early, validation_fraction=0.1 if early else None,
        n_iter_no_change=20, random_state=7,
    )


def training_rows(feat: pd.DataFrame, seasons: list[str]) -> pd.DataFrame:
    rows = feat[(feat.is_future != 1) & feat.season.isin(seasons) & feat.MIN_l10.notna()]
    return rows.sort_values("game_date")


def fantasy_points(stats: pd.DataFrame | dict, scoring: dict = DEFAULT_SCORING):
    return sum(w * stats[s] for s, w in scoring.items() if s in stats)


def train(feat: pd.DataFrame, seasons: list[str], current_season: str,
          holdout_frac: float = 0.15) -> tuple[dict, dict]:
    """Fit on the older part of the data, score the most recent part, then refit on all."""
    rows = training_rows(feat, seasons)
    cut = rows.game_date.quantile(1 - holdout_frac, interpolation="nearest")
    tr, te = (rows.game_date < cut).to_numpy(), (rows.game_date >= cut).to_numpy()
    # Skip features with no data (e.g. age/starts missing from old logs); they kick in later.
    # Checked on the training part only: a feature that exists only in recent games (like
    # starts, which the history lacks) would otherwise be all-empty there and crash the fit.
    usable = [f for f in FEATURES if rows.loc[tr, f].notna().mean() > 0.02]
    X = rows[usable].astype("float32").to_numpy()
    log.info("Training rows: %d (holdout from %s: %d)", len(rows), cut, te.sum())

    models: dict = {"features": usable, "stats": {}}
    metrics, preds, base = {"holdout_start": cut, "rows": int(len(rows)), "stats": {}}, {}, {}
    t0 = time.time()
    for s in STATS:
        y = rows[s].to_numpy()
        m = _make(s, 300, early=True).fit(X[tr], y[tr])
        p = m.predict(X[te])
        b = rows[f"{s}_l10"].to_numpy()[te]
        preds[s], base[s] = p, b
        metrics["stats"][s] = {"mae_model": float(np.mean(np.abs(p - y[te]))),
                               "mae_l10": float(np.mean(np.abs(b - y[te]))),
                               "iters": int(m.n_iter_)}
        # Refit on everything with the iteration count early stopping chose.
        models["stats"][s] = _make(s, max(m.n_iter_, 30), early=False).fit(X, y)
    actual = fantasy_points(rows.iloc[te.nonzero()[0]][STATS])
    metrics["fp_mae_model"] = float(np.mean(np.abs(fantasy_points(preds) - actual)))
    metrics["fp_mae_l10"] = float(np.mean(np.abs(fantasy_points(base) - actual)))
    metrics["train_seconds"] = round(time.time() - t0, 1)
    metrics["features_used"] = len(usable)
    log.info("FP MAE (ESPN default scoring): model %.2f vs last-10 avg %.2f",
             metrics["fp_mae_model"], metrics["fp_mae_l10"])
    return models, metrics


def predict(models: dict, X: pd.DataFrame) -> pd.DataFrame:
    feats = models["features"]
    A = X[feats].astype("float32").to_numpy()
    out = pd.DataFrame({s: np.clip(models["stats"][s].predict(A), 0, None) for s in STATS},
                       index=X.index)
    out["MIN"] = out["MIN"].clip(upper=44)
    # Keep made <= attempted
    for made, att in (("FGM", "FGA"), ("FG3M", "FG3A"), ("FTM", "FTA")):
        out[made] = np.minimum(out[made], out[att])
    return out


def save(models: dict, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "wb") as fh:
        pickle.dump(models, fh)
