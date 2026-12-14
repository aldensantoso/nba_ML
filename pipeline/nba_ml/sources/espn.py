"""ESPN public site API: team rosters (age, position, ESPN ids) and the injury report.

ESPN player ids are the same ids ESPN Fantasy uses, so storing them lets the
website join your fantasy roster to our projections exactly.
"""
from __future__ import annotations

import logging
import re
import time

import pandas as pd

from ..config import ESPN_TEAMS
from ..http import get_json

log = logging.getLogger(__name__)

ROSTER_URL = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/{tid}/roster"
INJURIES_URL = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/injuries"

_ESPN_HEADERS = {"Referer": "https://www.espn.com/", "Origin": "https://www.espn.com"}


def fetch_rosters(pause: float = 0.2) -> pd.DataFrame:
    rows = []
    for tid, tri in ESPN_TEAMS.items():
        try:
            data = get_json(ROSTER_URL.format(tid=tid), headers=_ESPN_HEADERS)
        except Exception as err:  # noqa: BLE001
            log.warning("ESPN roster %s failed: %s", tri, err)
            continue
        athletes = (data or {}).get("athletes", [])
        # Older responses group athletes by position: [{"items": [...]}, ...]
        if athletes and isinstance(athletes[0], dict) and "items" in athletes[0]:
            athletes = [a for grp in athletes for a in grp.get("items", [])]
        for a in athletes:
            inj = (a.get("injuries") or [{}])[0] if a.get("injuries") else {}
            rows.append({
                "espn_id": int(a["id"]),
                "espn_name": a.get("fullName") or a.get("displayName"),
                "team": tri,
                "pos": (a.get("position") or {}).get("abbreviation"),
                "dob": (a.get("dateOfBirth") or "")[:10] or None,
                "age": a.get("age"),
                "headshot": (a.get("headshot") or {}).get("href"),
                "roster_injury_status": inj.get("status"),
            })
        time.sleep(pause)
    return pd.DataFrame(rows).drop_duplicates("espn_id", keep="last")


def _athlete_id(ath: dict) -> int | None:
    if ath.get("id"):
        try:
            return int(ath["id"])
        except (TypeError, ValueError):
            pass
    for link in ath.get("links", []) or []:
        m = re.search(r"/id/(\d+)", link.get("href", ""))
        if m:
            return int(m.group(1))
    return None


def fetch_injuries() -> pd.DataFrame:
    data = get_json(INJURIES_URL, headers=_ESPN_HEADERS) or {}
    rows = []
    for team in data.get("injuries", []):
        for inj in team.get("injuries", []):
            ath = inj.get("athlete", {}) or {}
            details = inj.get("details", {}) or {}
            short = (inj.get("shortComment") or "").strip()
            long_ = (inj.get("longComment") or "").strip()
            rows.append({
                "espn_id": _athlete_id(ath),
                "espn_name": ath.get("displayName"),
                "status": inj.get("status") or (details.get("fantasyStatus") or {}).get("description"),
                "comment": short or long_ or None,
                # Full write-up, kept only when it says more than the short blurb
                "long_comment": long_ if long_ and long_ != short else None,
                "injury_type": _injury_type(details),
                "return_date": details.get("returnDate"),
                "updated": inj.get("date"),
            })
    return pd.DataFrame(rows, columns=["espn_id", "espn_name", "status", "comment", "long_comment",
                                       "injury_type", "return_date", "updated"])


def _injury_type(details: dict) -> str | None:
    """'Knee (Left) - Sprain' from ESPN's injury details, when present."""
    where = details.get("type") or details.get("location")
    if not where:
        return None
    side = details.get("side")
    if side and str(side).lower() not in ("not specified", "unknown"):
        where = f"{where} ({side})"
    detail = details.get("detail")
    if detail and str(detail).lower() not in ("not specified", "unknown"):
        where = f"{where} - {detail}"
    return str(where)
