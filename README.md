# LineWise — Multi-Sport Betting Mockup (NFL · NBA · MLB)

A clean, responsive front-end prototype of a sports betting editorial site. It is built with plain HTML, CSS and vanilla JavaScript (standard `<script>` tags, no modules, no dependencies), so it runs when opened directly from disk or served over HTTP.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | Page shell: header, navigation, status pill, Refresh Data button, bet slip drawer, CTA modal, footer |
| `styles.css` | Light editorial theme (navy `#0f172a`, white cards, emerald `#059669` accents), responsive layout |
| `data.js` | Built-in fallback snapshot (ESPN data captured Dec 27, 2026), sportsbook reviews, picks, props, MLB futures |
| `app.js` | Routing, rendering, ESPN live fetch with fallback, odds grid, filters, mock bet slip and payout calculator |
| `preview-desktop.png` | Screenshot at 1440×900 |
| `preview-mobile.png` | Screenshot at 390×844 |

## How to view

- **Directly:** open `index.html` in a browser (double-click, or `file:///workspace/sports-betting-mockup/index.html`).
- **Over HTTP:**
  ```bash
  cd /workspace/sports-betting-mockup
  python3 -m http.server 8000
  ```
  then visit http://localhost:8000/.

## Views (hash routes)

- `#/` Home: NFL Week 16 Sunday hero (ESPN lists Sun Dec 27, 2026 as Week 16; Week 17 is Jan 3, 2027), featured games, scoreboard strip, featured picks, odds snapshot, top sportsbooks.
- `#/nfl`, `#/nba`, `#/mlb` Sport hubs: that sport's games, picks, odds and props.
- `#/picks` Today's Picks, filterable by sport (All / NFL / NBA / MLB) and market (Spread, Moneyline, Total, Prop). Add `/nfl`, `/nba` or `/mlb` to preselect a sport.
- `#/odds` Odds comparison across DraftKings, FanDuel, BetMGM, Caesars and BetNow for Spread/Run Line, Moneyline and Total. The best line for each side is highlighted. Clicking a price adds it to the bet slip.
- `#/props` Player props by sport and stat (NFL Passing/Rushing/Receiving, NBA Points/Rebounds/Assists, MLB Strikeouts/Total Bases/Home Runs), with Over/Under prices and a last-10 hit-rate bar.
- `#/sportsbooks` Ranked review cards and a side-by-side comparison table with placeholder offers and affiliate-style CTAs. Every CTA opens a demo modal saying it is a placeholder; there are no external links.

**Mock Bet Slip & Payout Calculator:** open it with the "Bet Slip" button. It shows American and decimal odds, implied probability, and stake, profit and payout for a single bet, a parlay, or multiple singles.

## Data sources

- On load, and whenever you click **Refresh Data**, the page calls ESPN's free public scoreboard endpoints:
  - NFL: `https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard`
  - NBA: `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=YYYYMMDD` (today, US Eastern)
  - MLB: `https://site.api.espn.com/apis/site/v2/sports/baseball/mlb/scoreboard?dates=YYYYMMDD`
- The status pill shows **Live ESPN data** when live data loads, or **Sample data (ESPN snapshot)** if the requests fail, time out, or are blocked. The built-in snapshot holds the same games and DraftKings lines captured on Dec 27, 2026.
- DraftKings prices come from ESPN where posted. Prices for the other four sportsbooks are simulated variations of that line, for demonstration only.
- MLB is in the offseason and has no games today. The MLB hub shows ESPN's upcoming spring-training schedule (from Feb 19, 2027) with **sample lines**, plus sample World Series futures, all labeled as sample data.
- Picks, props, hit rates, sportsbook ratings and welcome offers are sample content.

## Disclaimer

Prototype/demo only. 21+. Please gamble responsibly. Call 1-800-GAMBLER.
