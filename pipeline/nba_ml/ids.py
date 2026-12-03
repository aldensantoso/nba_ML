"""Match NBA.com player ids to ESPN ids (ESPN Fantasy uses ESPN ids)."""
from __future__ import annotations

import re
import unicodedata

import pandas as pd

# Known spelling differences: normalized NBA name -> normalized ESPN name
ALIASES = {
    "nicolas claxton": "nic claxton",
    "herbert jones": "herb jones",
    "alexandre sarr": "alex sarr",
    "carlton carrington": "bub carrington",
    "kenyon martin": "kj martin",
    "cameron thomas": "cam thomas",
    "moe wagner": "moritz wagner",
    "jabari smith": "jabari smith",
    "ron holland": "ronald holland",
    "gg jackson": "gregory jackson",
}

_SUFFIX = re.compile(r"\b(jr|sr|ii|iii|iv|v)\b")


def norm(name: str) -> str:
    if not isinstance(name, str):
        return ""
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"[.'`’\-]", " ", s)
    s = _SUFFIX.sub("", s)
    s = re.sub(r"\s+", " ", s).strip()
    return ALIASES.get(s, s)


def match(nba_players: pd.DataFrame, espn: pd.DataFrame) -> pd.DataFrame:
    """nba_players: player_id, player_name, team.  espn: espn_id, espn_name, team, ...
    Returns nba_players with espn columns joined (espn_id may be NaN)."""
    if espn is None or espn.empty:
        return nba_players.assign(espn_id=pd.NA)
    e = espn.copy()
    e["key"] = e.espn_name.map(norm)
    n = nba_players.copy()
    n["key"] = n.player_name.map(norm)

    # 1) exact normalized name, unique in ESPN
    uniq = e[~e.key.duplicated(keep=False)]
    out = n.merge(uniq.drop(columns=["team"]), on="key", how="left")

    # 2) name collision or no match: try name + team, then team + last name + first initial
    todo = out.espn_id.isna()
    if todo.any():
        e["k2"] = e.key + "|" + e.team
        by_team = e.drop_duplicates("k2").set_index("k2")
        e["k3"] = e.key.str.split().str[-1] + "|" + e.key.str[0] + "|" + e.team
        by_last = e[~e.k3.duplicated(keep=False)].set_index("k3")
        # An ESPN id already taken by an exact name match is off limits, so e.g. Seth Curry
        # (same last name, initial and team) can't grab Stephen Curry's id.
        taken = set(out.espn_id.dropna().astype(int))
        for i in out.index[todo]:
            key, team = out.at[i, "key"], out.at[i, "team"]
            hit = by_team.loc[f"{key}|{team}"] if f"{key}|{team}" in by_team.index else None
            if hit is None and key:
                k3 = f"{key.split()[-1]}|{key[0]}|{team}"
                hit = by_last.loc[k3] if k3 in by_last.index else None
            if hit is not None and int(hit["espn_id"]) in taken:
                hit = None
            if hit is not None:
                taken.add(int(hit["espn_id"]))
                for c in e.columns:
                    if c in out.columns and c not in ("key", "team"):
                        out.at[i, c] = hit[c]
    return out.drop(columns=["key"])
