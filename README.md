# nba_ML

A personal fantasy basketball assistant for an **ESPN points league**, plus NBA trend data.
A Python pipeline pulls fresh NBA data several times a day, projects every player's next games
stat by stat, and publishes JSON that a small Next.js website (hosted free on Vercel) turns into:

| Page | What it does |
|---|---|
| **Today** | Top projections tonight, hot/cold players (last 5 vs season), fantasy-relevant injuries, streaming teams |
| **My Team** | Your ESPN roster under *your league's scoring*: L3/L5/L10, trend, next game, rest-of-week games and points, ROS value, injury risk, and the **best lineup for each day** |
| **Matchup** | Your projected final score vs this week's opponent and your win chance, day by day |
| **Waivers** | Every unrostered player ranked for this week (streaming) or rest of season, with how much each beats your *least valuable* player (rest-of-season value: season-ending injuries = 0, short injuries keep their value) |
| **Trades** | Suggested 1-for-1 / 2-for-1 / 1-for-2 / 2-for-2 trades, a trade analyzer, and league-wide trade values with buy-low / sell-high / injury-opportunity tags |
| **Players** | Sortable table of everyone; click a player for game log, shot profile and per-game projections |
| **Teams** | Offense/defense/net rating, pace, games and back-to-backs in the next 7/14 days, strength of schedule |
| **Model** | How projections work and how accurate they are on games the model never saw |

## How it works

```
GitHub Actions (5x a day)                         Vercel
┌───────────────────────────────────────┐        ┌───────────────────────────┐
│ pipeline/run.py                        │ commit │ web/ (Next.js)            │
│  1. schedule + box scores (ESPN)       │ ─────► │  reads web/public/data/*  │
│  2. rosters, ages, injuries (ESPN)     │  JSON  │  /api/espn/league talks   │
│  3. features → 16 per-stat models      │        │  to ESPN Fantasy for your │
│  4. projections → web/public/data/     │        │  rosters + scoring        │
└───────────────────────────────────────┘        └───────────────────────────┘
```

- **Per-stat models.** One gradient-boosted model per stat (minutes, points, rebounds… 16 total) predicts
  each player's line *if he plays*. Your league's scoring is applied in the browser, so any points
  system works, including double-double/triple-double bonuses.
- **Features** (only from games before the one predicted): last 3/5/10 and season averages, previous
  season, minutes volatility, start rate, usage per 36, shot profile (3PA rate, FT rate, TS%), rest days,
  back-to-backs, home/away, opponent pace, defensive rating and stat-by-stat "allowed" factors, own team
  pace, rotation minutes missing on the team (injured teammates → more usage), and age.
- **Availability.** ESPN's injury report → chance of playing (Out 0%, Doubtful 20%, Questionable 50%, …).
  Players who've fallen out of the rotation get lower odds. *Expected points = projection × chance he plays.*
- **Accuracy (honest version).** On held-out games from Feb–Jun 2026 the model missed by **9.6 fantasy points
  per game** vs 10.2 for a last-10-game average (ESPN default scoring), ~5% better overall and ~11% better
  on minutes. A single game is noisy; the edge adds up over a week and a season.
- **Why not `nba_api`?** stats.nba.com blocks most cloud servers (including GitHub Actions), and since
  December 2026 cdn.nba.com answers 403 too. The pipeline uses ESPN's public API for everything live
  (schedule, box scores, rosters, injuries). ESPN players are matched to their NBA.com ids by name so
  this season joins up with the history; players new to the league get id 100000000 + their ESPN id.
  Your three seasons pulled with `nba_api` seed the history in `data/history/`.

## Folder layout

```
pipeline/            Python data + model pipeline
  run.py             entry point
  nba_ml/            sources (ESPN), features, model, projections, export
data/history/        finished seasons (committed) + player bio cache
data/store/          current-season cache + trained model (NOT committed; lives in the Actions cache)
web/                 Next.js site (deploy this folder to Vercel)
  public/data/       JSON written by the pipeline (committed so Vercel serves it)
.github/workflows/   the scheduled job
notebooks/archive/   your original exploration notebooks
```

## One-time setup (about 15 minutes)

### 1. Push to GitHub
From Terminal on your Mac:
```bash
cd ~/Documents/personal_projects/nba_ML
git add -A
git commit -m "Fantasy assistant: pipeline, website, scheduled updates"
git push
```

### 2. Let the scheduled job push data
On github.com → your `nba_ML` repo → **Settings → Actions → General → Workflow permissions** →
choose **Read and write permissions** → Save.

Then **Actions** tab → **Update data** → **Run workflow**. The first run downloads this season's box
scores (≈5 minutes). After that it runs on its own five times a day: a full retrain early morning ET,
lighter refreshes (≈30 s) through the day to catch injury news. The top bar of the site shows "Data updated … ago".

Until the first run finishes, the site shows **sample data** (a replay of March 1, 2026 from your history) with a yellow banner.

### 3. Deploy on Vercel
1. vercel.com → **Add New… → Project** → import the `nba_ML` repo.
2. **Root Directory: `web`** (important). Framework is detected as Next.js. Click **Deploy**.
3. Every data commit from the Action triggers a new deploy automatically.

### 4. Connect your league
Open the site → **League** → paste your ESPN league URL
(`https://fantasy.espn.com/basketball/league?leagueId=…`) → Save. Pick your team.

**Private league?** ESPN needs two cookies from your logged-in session. In Chrome on espn.com:
DevTools (⌥⌘I) → **Application → Cookies → https://www.espn.com** → copy `espn_s2` and `SWID`
into the League page. They're stored only in that browser.

### 5. Recommended Vercel settings (Settings → Environment Variables)
| Variable | Why |
|---|---|
| `SITE_PASSWORD` | Puts a password prompt on the whole site (any username). Recommended once your ESPN cookies are on the server. |
| `ESPN_LEAGUE_ID`, `ESPN_SEASON_ID` | Default league, so your phone works without setup (season = year the season ends, e.g. `2027`). |
| `ESPN_S2`, `ESPN_SWID` | Private-league cookies on the server instead of in each browser. |

Redeploy after changing environment variables.

## Running locally
```bash
# pipeline (needs internet)
python3 -m venv .venv && source .venv/bin/activate
pip install -r pipeline/requirements.txt
python pipeline/run.py                       # fetch + train + write web/public/data
python pipeline/run.py --train never         # quick refresh with the saved model
python pipeline/run.py --offline --as-of 2026-03-01   # replay a past date, no internet

# website
cd web && npm install && npm run dev         # http://localhost:3000
```

## Good to know
- GitHub's scheduled jobs can start 5-30 minutes late at busy times; use **Run workflow** for an instant refresh.
- Private repos get 2,000 free Action minutes/month; this uses roughly 300.
- ESPN's APIs are public but unofficial. If one changes, the run fails visibly in the
  Actions tab and the Model page shows which source failed; the site keeps the last good data.
- When a new season starts, last season's box scores are automatically moved into `data/history/`.

## Roadmap
1. **Playoffs & championship odds**: simulate the rest of the season from the team ratings already exported (`teams.json`), then the bracket.
2. Category leagues (9-cat z-scores), trade analyzer, minutes model tuned for injury news.
3. Add play-by-play features (rim/mid-range shot mix, on/off splits).
