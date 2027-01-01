# The Trading Floor league desk

Members-only page for The Trading Floor (Sleeper league 1437917541270843392), served at
https://dereksdatuh.github.io/DynastyLeagues/tf/

- Live from Sleeper in the browser: members, rosters, trades, pick ownership, matchups, brackets, the rookie draft.
- Market reads for trades come from ../data/league-8.json (built by the engine).
- Commish data lives in `floor-data.json`, updated by PR:
  - `dues`: `{ "<sleeper user_id>": { "2027": "paid", "2028": "paid" } }`, plus `updated` (date shown on the page).
  - `kickerSales`: every startup kicker in the order it was NOMINATED on League Tycoon (1st = 1.01 ... 56th = 4.14): `{kicker, owner (Sleeper username), price, team?, id?}`.
  - `auctionSales`: League Tycoon player sales `{player, owner, price, pos?, id?}`.
  - `voidTrades`: Sleeper trade ids the commish reversed.
  - `pickMoves`: pick trades done off Sleeper `{season, round, original (username), to (username)}`.
- `index.html` also carries a saved snapshot so it still renders if Sleeper can't be reached.
  Source template and build script: project files `dynasty/new-14-team-league/desk-src/`.
