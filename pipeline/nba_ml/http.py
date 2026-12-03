"""Small HTTP helper with browser-like headers, retries and timeouts."""
from __future__ import annotations

import logging
import time

import requests

log = logging.getLogger(__name__)

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
    ),
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "en-US,en;q=0.9",
    "Referer": "https://www.nba.com/",
    "Origin": "https://www.nba.com",
}

_session = requests.Session()
_session.headers.update(HEADERS)


def get_json(url: str, *, params: dict | None = None, headers: dict | None = None,
             retries: int = 3, timeout: float = 20.0, backoff: float = 2.0):
    """GET a JSON document. Returns None on 404 and raises after the last failed retry."""
    last_err: Exception | None = None
    for attempt in range(1, retries + 1):
        try:
            r = _session.get(url, params=params, headers=headers, timeout=timeout)
            if r.status_code == 404:
                return None
            r.raise_for_status()
            return r.json()
        except Exception as err:  # noqa: BLE001 - we want to retry on anything
            last_err = err
            log.warning("GET %s failed (attempt %d/%d): %s", url, attempt, retries, err)
            time.sleep(backoff * attempt)
    raise RuntimeError(f"GET {url} failed after {retries} attempts") from last_err
