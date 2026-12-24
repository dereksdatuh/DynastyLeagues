"""Build every configured league's values, rankings, rosters and picks into JSON.

    python -m engine.build                 # all leagues in data/leagues.json -> site/data/
    python -m engine.build --league league-1 --out /tmp/out

This is what the scheduled GitHub Action runs; the static site and the API both
read its output.
"""

import argparse
import json
import os
import sys
import traceback
from datetime import datetime, timezone
from pathlib import Path

from . import builds, draft, fetch, formula, future, gamelog, ids, landing, market_learn, model, nflverse, outlook, record, role, sleeper, team_value, valuation, weekly
from . import weeks as week_sim
from . import pending
from . import trades as trade_log
from .league import SLOT_ELIGIBILITY, format_from_sleeper
from .market import build_consensus
from .picks import PickValues, pick_label, pick_ownership, slot_pick_label
from .sources import SOURCES

ROOT = Path(__file__).resolve().parent.parent
LEAGUES_FILE = ROOT / "data" / "leagues.json"
PROSPECTS_FILE = ROOT / "data" / "prospects.json"
INJURY_FILE = ROOT / "data" / "injury_overrides.json"
DEFAULT_OUT = ROOT / "site" / "data"
SITE_URL = os.environ.get("SITE_URL", "https://dereksdatuh.github.io/DynastyLeagues/")


def best_lineup(players: list[dict], slots: list[str], key: str) -> list[dict]:
    """Greedy optimal lineup: most restrictive slots first, best available player by `key`."""
    pool = sorted((p for p in players if (p.get(key) or 0) > 0), key=lambda p: p[key], reverse=True)
    used, lineup = set(), []
    for slot in sorted(slots, key=lambda s: len(SLOT_ELIGIBILITY[s])):
        for p in pool:
            if p["id"] not in used and p["pos"] in SLOT_ELIGIBILITY[slot]:
                used.add(p["id"])
                lineup.append({"slot": slot, "id": p["id"], key: p[key]})
                break
    return lineup


class Shared:
    """Per-run data reused across leagues."""

    def __init__(self):
        self.state = sleeper.nfl_state()
        self.players = sleeper.players()
        apply_injury_overrides(self.players, int(self.state.get("week") or 0),
                               season=self.state.get("season"))
        try:
            crosswalk = ids.load_crosswalk()
        except Exception as exc:  # name matching still works without it
            print(f"warning: id crosswalk unavailable: {exc}", file=sys.stderr)
            crosswalk = []
        self.index = ids.PlayerIndex(self.players, crosswalk)
        self.crosswalk = crosswalk
        self._situations = None
        self._byes = None
        self._stats: dict = {}
        self._espn: dict = {}

    def situations(self):
        """Usage, depth charts, contracts and coaches from nflverse, built once per run."""
        if self._situations is None:
            season = int(self.state.get("league_season") or self.state.get("season"))
            self._situations = role.Situations(season, self.players, self.crosswalk, self.optional)
        return self._situations

    def byes(self) -> dict:
        """NFL team -> regular-season weeks without a game, once per run."""
        if self._byes is None:
            season = int(self.state.get("league_season") or self.state.get("season"))
            self._byes = self.optional(lambda: nflverse.byes(season)) or {}
        return self._byes

    def optional(self, fn):
        """Run a fetch the build can do without; None (with a warning) when it fails."""
        try:
            return fn()
        except Exception as exc:
            print(f"warning: {getattr(fn, '__name__', 'fetch')} failed: {type(exc).__name__}: {exc}"[:300], file=sys.stderr)
            return None

    def devy(self, superflex: bool) -> dict:
        """KeepTradeCut devy rankings for one QB format, fetched once per run."""
        key = ("devy", superflex)
        if key not in self._espn:
            info = {}
            try:
                rows, fields = draft.fetch_devy(superflex)
                if len(rows) < draft.DEVY_MIN_ROWS:
                    raise ValueError(f"only {len(rows)} prospects on the KTC devy page")
                info = {"ok": True, "fields": fields}
            except Exception as exc:
                print(f"warning: KTC devy rankings failed: {exc}"[:300], file=sys.stderr)
                rows, as_of = draft.devy_snapshot(superflex)
                info = {"ok": bool(rows), "error": f"{type(exc).__name__}: {exc}"[:300]}
                if rows:
                    info["snapshot"] = as_of
                    print(f"warning: using the saved KTC devy board from {as_of} ({len(rows)} prospects)", file=sys.stderr)
            classes = {}
            for r in rows:
                classes[r["class"]] = classes.get(r["class"], 0) + 1
            self._espn[key] = {**info, "players": rows,
                               "classes": {str(k): v for k, v in sorted(classes.items(), key=lambda kv: str(kv[0]))}}
        return self._espn[key]

    def espn(self, name: str, *args):
        """ESPN scoreboard / news, fetched once per run; empty when unreachable."""
        if name not in self._espn:
            try:
                self._espn[name] = getattr(weekly, name)(*args)
            except Exception as exc:
                print(f"warning: ESPN {name} failed: {exc}", file=sys.stderr)
                self._espn[name] = {}
        return self._espn[name]

    def stat_tables(self, idp: bool):
        if idp in self._stats:
            return self._stats[idp]
        season = int(self.state.get("league_season") or self.state.get("season"))
        in_season = self.state.get("season_type") in ("regular", "post")
        week = int(self.state.get("week") or 0)

        def safe(fn, *args):
            try:
                return fn(*args)
            except Exception as exc:
                print(f"warning: {fn.__name__}{args} failed: {exc}", file=sys.stderr)
                return {}

        last_week = week - 1 if in_season and week > 1 else None
        tables = {
            "season": season,
            "week_stats": safe(sleeper.week_stats, season, week, idp) if in_season and week else {},
            "last_week": last_week,
            "last_week_stats": safe(sleeper.week_stats, season, last_week, idp) if last_week else {},
            "week": week if in_season else None,
            "proj": safe(sleeper.season_projections, season, idp),
            "week_proj": safe(sleeper.week_projections, season, week, idp) if in_season and week else {},
            "upcoming": [safe(sleeper.week_projections, season, w, idp)
                         for w in range(week, min(week + record.UPCOMING_WEEKS, record.LAST_REGULAR_WEEK + 1))]
            if in_season and week else [],
            "cur": safe(sleeper.season_stats, season, idp) if in_season else {},
            "last": safe(sleeper.season_stats, season - 1, idp),
            "two_ago": safe(sleeper.season_stats, season - 2, idp),
        }
        # Game by game, this season's finished weeks and all of last season's.
        done = (week - 1) if in_season and week else (record.LAST_REGULAR_WEEK if self.state.get("season_type") == "off" else 0)
        tables["games"] = gamelog.collect(season, max(done, 0), idp, self.optional)
        self._stats[idp] = tables
        return tables


def season_schedule(lid: str, league: dict, state: dict):
    """Remaining regular-season pairings {week: [[a, b], ...]} (a week Sleeper can't serve
    plays the field), plus the current week's raw matchup rows for the Matchups tab."""
    schedule, current = {}, []
    for week in record.remaining_weeks(league, state):
        try:
            rows = sleeper.matchups(lid, week)
        except Exception as exc:
            print(f"warning: matchups {lid} week {week} failed: {exc}", file=sys.stderr)
            rows = []
        schedule[week] = record.schedule_pairs(rows)
        if week == int(state.get("week") or 0):
            current = rows
    median_game = bool((league.get("settings") or {}).get("league_average_match"))
    return schedule, median_game, current


def played_playoff_games(lid: str, league: dict, state: dict, playoff_start: int, rounds: int) -> dict:
    """{frozenset((a, b)): winner} for this league's playoff games already played: every
    playoff week before the NFL's current week (all of them once the league is complete)."""
    status = league.get("status")
    same_season = str(league.get("season")) == str(state.get("league_season") or state.get("season"))
    last = playoff_start + max(rounds, 1) - 1
    if status == "complete":
        done = last
    elif status in ("in_season", "post_season") and same_season:
        done = min(last, int(state.get("week") or 0) - 1)
    else:
        return {}
    rows = {}
    for week in range(playoff_start, done + 1):
        try:
            rows[week] = sleeper.matchups(lid, week)
        except Exception as exc:
            print(f"warning: matchups {lid} week {week} failed: {exc}", file=sys.stderr)
    return record.playoff_results(rows)


def week_data(tables, current_rows, fmt, shared, players, owner_of, history) -> dict:
    """Matchups snapshot, NFL game status, players of the week, movers and news."""
    week = tables["week"]
    board = shared.espn("scoreboard", tables["season"], week) if week else {}
    return {
        "week": week,
        "season": tables["season"],
        "matchups": weekly.matchup_snapshot(current_rows),
        "games": weekly.game_status(board),
        "potw": weekly.players_of_week(tables["week_stats"], fmt, shared.players, owner_of) if week else None,
        "last_week": tables["last_week"],
        "potw_last": weekly.players_of_week(tables["last_week_stats"], fmt, shared.players, owner_of)
        if tables["last_week"] else None,
        "movers": weekly.movers(history, players),
        "news": weekly.news_items(shared.espn("espn_news"), shared.players, owner_of),
        "injuries": weekly.injury_report(players, shared.players),
    }


def apply_injury_overrides(players_db: dict, week: int, path: Path = INJURY_FILE, season=None) -> list:
    """Team news Sleeper hasn't caught up to yet (data/injury_overrides.json): a player
    reported out until week N (from week out_from, if he got hurt after this week's
    game) is marked out until then, everywhere the build reads his
    status. An override stops applying once its return week arrives, or once a new
    season starts when the entry names its season, so a stale entry can't keep a
    healthy player out. back_week past the last week (19) means out for the season.
    next_season "out" (misses next season), "retired", or a share of next season he plays
    marks him down in future lineups."""
    try:
        rows = json.loads(path.read_text()).get("players") or {}
    except FileNotFoundError:
        return []
    except Exception as exc:
        print(f"warning: injury overrides unreadable: {exc}", file=sys.stderr)
        return []
    used = []
    for pid, o in rows.items():
        info = players_db.get(pid)
        back = int(o.get("back_week") or 0)
        if not info or (week and back and week >= back):
            continue
        if season and o.get("season") and str(o["season"]) != str(season):
            continue
        sleeper_status = info.get("injury_status")
        info["injury_override"] = {"sleeper_status": sleeper_status, "source": o.get("source"),
                                   "reported": o.get("reported"), "back_week": back or None}
        if sleeper_status not in week_sim.LONG:
            info["injury_status"] = o.get("status") or "IR"
            info["injury_notes"] = o.get("note") or info.get("injury_notes")
            if o.get("body_part"):
                info["injury_body_part"] = o["body_part"]
        if back:
            info["out_until"] = back
            if o.get("out_from"):
                info["out_from"] = int(o["out_from"])  # first week missed, when the injury came mid-week
        # "retired" counts him at zero in every later season; "out" in next season only;
        # a number is the share of next season he's expected to play.
        ns = o.get("next_season")
        if ns in ("retired", "out") or (isinstance(ns, (int, float)) and 0 <= ns < 1):
            info["next_season"] = ns
        used.append(pid)
    return used


def prospect_overrides() -> list:
    """Prospects pinned to a positional rank (data/prospects.json); none if unreadable."""
    try:
        return json.loads(PROSPECTS_FILE.read_text()).get("overrides") or []
    except Exception as exc:
        print(f"warning: prospect overrides unreadable: {exc}", file=sys.stderr)
        return []


def load_history(league_id: str) -> dict:
    """Value snapshots so far, read back from the published site (the build keeps no state)."""
    try:
        return fetch.get_json(f"history_{league_id}", f"{SITE_URL}data/history/{league_id}.json", ttl=0)
    except Exception as exc:
        print(f"note: no value history for {league_id} yet ({type(exc).__name__}); starting fresh", file=sys.stderr)
        return {}


def learn_league_market(league: dict, lid: str, season_trades: list, players: list, pick_values, shared) -> dict:
    """Position multipliers from this league's trades; earlier seasons' logs are cached for a week."""
    trades = list(season_trades)
    chain = shared.optional(lambda: draft.league_chain({**league, "league_id": lid})) or [league]
    for old in chain[1:]:
        oid = old.get("league_id")
        if oid:
            trades += trade_log.recent(oid, range(0, 19), shared.players, shared.optional, ttl=7 * 24 * 3600, limit=None,
                                    keep=True)
    by_id = {p["id"]: p for p in players}

    def pick_value(move):
        # Only picks still to be made have a value today.
        if int(move["season"]) < int(league.get("season") or 0) + (0 if league.get("status") in ("pre_draft", "drafting") else 1):
            return None
        return pick_values.value(int(move["season"]), int(move["round"]))
    scale = max((p["value"] for p in players), default=10_000)
    now_ms = datetime.now(timezone.utc).timestamp() * 1000
    return market_learn.learn(trades, by_id, pick_value, now_ms, scale)


def build_league(config: dict, shared: Shared, me: str | None = None) -> dict:
    lid = config["sleeper_league_id"]
    me = (me or "").lower()
    league = sleeper.league(lid)
    rosters = sleeper.rosters(lid)
    users = sleeper.users(lid)
    traded = sleeper.traded_picks(lid)
    fmt = format_from_sleeper(league)
    tables = shared.stat_tables(fmt.idp)

    entries, source_status = {}, []
    for name, fetch in SOURCES.items():
        try:
            entries[name] = fetch(fmt, shared.index)
            matched = sum(1 for e in entries[name] if e["kind"] == "player" and e["sleeper_id"])
            total = sum(1 for e in entries[name] if e["kind"] == "player")
            source_status.append({"source": name, "ok": True, "players": total, "matched": matched,
                                  "picks": sum(1 for e in entries[name] if e["kind"] == "pick")})
        except Exception as exc:
            source_status.append({"source": name, "ok": False, "error": f"{type(exc).__name__}: {exc}"[:300]})
    market, pick_entries, mapping = build_consensus(entries)
    for s in source_status:
        s.update(mapping.get(s["source"], {}))

    owner_of = {}
    for r in rosters:
        for pid in r.get("players") or []:
            owner_of[pid] = r["roster_id"]

    situations = shared.situations()
    players, model_info = valuation.value_players(
        fmt, shared.players, market, tables["proj"], tables["week_proj"], tables["cur"], tables["last"], set(owner_of),
        tables["two_ago"], situations,
    )
    model_info["situation_sources"] = situations.status
    model_info["backtest"] = {k: model.TUNING.get(k) for k in ("generated", "seasons", "scoring", "season_weights",
                                                                "in_season", "stability", "availability", "aging_holdout")}
    # What this league's own trades say it pays by position (this season and the two
    # before), applied before anything else reads the values.
    pick_values = PickValues(pick_entries)
    season_trades = trade_log.recent(lid, range(0, min(int(shared.state.get("week") or 0) + 1, 18) + 1),
                                     shared.players, shared.optional)
    league_market = learn_league_market(league, lid, season_trades, players, pick_values, shared)
    mult = league_market["multipliers"]
    for p in players:
        m = mult.get(market_learn.GROUP.get(p["pos"]) or "", 1.0)
        if m != 1.0:
            p["value_before_league_market"] = p["value"]
            p["value"] = round(p["value"] * m)
    valuation.rank(players)
    for p in players:
        g = gamelog.summarize(tables["games"], p["id"], p["pos"], fmt.scoring, tables["season"])
        if g:
            p["games"] = g
        p["roster_id"] = owner_of.get(p["id"])
        info = shared.players.get(p["id"]) or {}
        if info.get("out_until"):
            p["out_until"] = info["out_until"]
            if info.get("out_from"):
                p["out_from"] = info["out_from"]
        p["proj_next"] = record.upcoming_ppg(p["id"], p["pos"], tables["upcoming"], fmt.scoring)
        p["ros_ppg"] = record.ros_ppg(record.blend_ppg(p.get("ppg"), p["proj_next"]), p.get("injury"),
                                      week=int(shared.state.get("week") or 0), out_until=p.get("out_until"), out_from=p.get("out_from"))
    by_id = {p["id"]: p for p in players}
    history = weekly.update_history(load_history(config["id"]), players)

    users_by_id = {u["user_id"]: u for u in users}
    teams = []
    for r in rosters:
        owner = users_by_id.get(r.get("owner_id"), {})
        roster_players = [by_id[pid] for pid in r.get("players") or [] if pid in by_id]
        st = r.get("settings") or {}
        teams.append({
            "roster_id": r["roster_id"],
            "name": (owner.get("metadata") or {}).get("team_name") or owner.get("display_name") or f"Team {r['roster_id']}",
            "owner": owner.get("display_name"),
            "owner_id": r.get("owner_id"),
            "avatar": owner.get("avatar"),
            "division": st.get("division") or None,
            "record": {"wins": st.get("wins", 0), "losses": st.get("losses", 0), "ties": st.get("ties", 0),
                       "fpts": st.get("fpts", 0) + (st.get("fpts_decimal", 0) or 0) / 100,
                       # Sleeper's "potential points": best possible lineup each week played.
                       "max_pf": round((st.get("ppts", 0) or 0) + (st.get("ppts_decimal", 0) or 0) / 100, 2)},
            "players": [p["id"] for p in sorted(roster_players, key=lambda p: p["value"], reverse=True)],
            "taxi": r.get("taxi") or [],
            "reserve": r.get("reserve") or [],
            "player_value": sum(p["value"] for p in roster_players),
            "lineup": best_lineup(roster_players, fmt.slots, "value"),
            "week_lineup": best_lineup(roster_players, fmt.slots, "proj_week"),
            "ros_lineup": best_lineup(roster_players, fmt.slots, "ros_ppg"),
            "is_me": bool(me) and me in {(owner.get("display_name") or "").lower(), (owner.get("username") or "").lower()},
        })
    for t in teams:
        t["starter_value"] = round(sum(x["value"] for x in t["lineup"]))
        t["proj_week_points"] = round(sum(x["proj_week"] for x in t["week_lineup"]), 2)
        t["ros_ppg"] = round(sum(x["ros_ppg"] for x in t["ros_lineup"]), 2)
        # What the bench can still add to max PF: a team with nobody left to bench
        # (a tank job, a gutted roster) can't keep its old bench gap.
        held = set(t["taxi"]) | set(t["reserve"]) | {x["id"] for x in t["ros_lineup"]}
        t["bench_ppg"] = round(sum(by_id[pid].get("ros_ppg") or 0 for pid in t["players"] if pid in by_id and pid not in held), 2)
        starters = [by_id[x["id"]] for x in t["lineup"]]
        ages = [(p["age"], p["value"]) for p in starters if p.get("age")]
        t["starter_age"] = round(sum(a * v for a, v in ages) / sum(v for _, v in ages), 1) if ages else None

    schedule, median_game, current_rows = season_schedule(lid, league, shared.state)
    ppg = {t["roster_id"]: t["ros_ppg"] for t in teams}
    sigma = record.sigma_for(ppg)
    n = len(teams)
    playoff_teams = int((league.get("settings") or {}).get("playoff_teams") or max(n // 2, 1))
    divisions = {t["roster_id"]: t["division"] for t in teams}
    # Every week left, playoffs included: each team's best lineup that week, byes and
    # injuries out (engine/weeks.py).
    playoff_start = int((league.get("settings") or {}).get("playoff_week_start") or record.DEFAULT_PLAYOFF_WEEK)
    rounds = max((playoff_teams - 1).bit_length(), 0)
    sim_weeks = week_sim.sim_weeks(tables["week"], sorted(schedule), playoff_start, rounds)
    # Once the regular season is over only the playoffs are left to play.
    if not sim_weeks and league.get("status") == "post_season" and tables["week"]:
        sim_weeks = [w for w in range(playoff_start, min(playoff_start + rounds, week_sim.LAST_WEEK + 1))
                     if w >= tables["week"]]
    playoff_weeks = [w for w in sim_weeks if w >= playoff_start]
    # Playoff games already played stand: the bracket is only played out from there.
    results = played_playoff_games(lid, league, shared.state, playoff_start, rounds)
    byes = shared.byes() if sim_weeks else {}
    now_week = tables["week"] or (sim_weeks[0] if sim_weeks else 0)
    upcoming = {now_week + i: tbl for i, tbl in enumerate(tables["upcoming"])}
    # Games already played this week count what was scored, not the projection, so
    # the pick odds match the live site (a TE who scored 9 on Thursday is 9, not 0.1).
    games_now = (shared.optional(lambda: weekly.game_status(shared.espn("scoreboard", tables["season"], now_week)))
                 if sim_weeks and now_week else None) or {}
    scored_now = {pid: pts for r in current_rows for pid, pts in (r.get("players_points") or {}).items()}
    wk_of, left_of = {}, {}
    for p in players:
        base = record.blend_ppg(p.get("ppg"), p.get("proj_next"))
        if sim_weeks and ((base or 0) > 0 or scored_now.get(p["id"])):
            wk_of[p["id"]] = week_sim.player_weeks(p, sim_weeks, now_week, base or 0, upcoming, fmt.scoring, byes)
            rest = week_sim.lock_played(wk_of[p["id"]], now_week, scored_now.get(p["id"], 0.0), games_now.get(p.get("team")))
            p["wk"] = [wk_of[p["id"]][w] for w in sim_weeks]
            if rest is not None:
                left_of[p["id"]] = {now_week: rest}
                p["wk_left"] = [now_week, rest]
            p["cv"] = week_sim.cv_of(p)
    weekly_by = {}
    for t in teams:
        roster_players = [{**by_id[pid], "wk": wk_of.get(pid), "wk_left": left_of.get(pid)}
                          for pid in t["players"] if pid in by_id]
        weekly_by[t["roster_id"]] = week_sim.team_weeks(roster_players, fmt.slots, sim_weeks) if sim_weeks else {}
        t["weekly"] = [{"week": w, **v} for w, v in weekly_by[t["roster_id"]].items()]
    weekly_by = weekly_by if sim_weeks else None
    projected = record.project(ppg, {t["roster_id"]: t["record"] for t in teams}, schedule, median_game, sigma,
                               playoff_teams, divisions, weekly_by)
    for t in teams:
        t["projection"] = projected[t["roster_id"]]
    # Standings today: seeded the league's way (division champions, then wildcards,
    # ties to most points for), plus where each team's max PF ranks so far.
    now = record.seed({t["roster_id"]: {**t["record"], "pf": t["record"]["fpts"]} for t in teams}, playoff_teams, divisions)
    max_pf_now = sorted(teams, key=lambda t: -t["record"]["max_pf"])
    for t in teams:
        t["record"]["seed"] = now.index(t["roster_id"]) + 1
        t["record"]["max_pf_rank"] = max_pf_now.index(t) + 1

    # Next year's draft order, projected under this league's own rule (read off
    # its last rookie draft), sets next year's pick tiers.
    last = shared.optional(lambda: draft.last_rookie_draft(draft.league_chain({**league, "league_id": lid})))
    rule = draft.infer_rule(last["standings"], last["slots"], last["playoff_teams"] or playoff_teams) \
        if last else {"rule": "record", "basis": "default", "matched": None, "of": None}
    # A league can state its own order in data/leagues.json, which beats what the
    # last draft implies: `non_playoff` is "max_pf" or "record", and `playoff_slots`
    # grants the playoff teams fixed slots (champion first).
    stated = config.get("draft_order") or {}
    if stated.get("non_playoff") in ("max_pf", "record"):
        rule = {**rule, "rule": stated["non_playoff"], "basis": "league_rule"}
    playoff_slots = stated.get("playoff_slots")
    if playoff_slots and not draft.valid_playoff_slots(playoff_slots, n, playoff_teams):
        playoff_slots = None
    rule = {**rule, "playoff_slots": playoff_slots}
    # Once the regular season ends, the non-playoff teams' order is final: a league
    # writes it down (`locked`: year -> {"non_playoff": [display names, pick 1 first]})
    # so later Sleeper stat changes can't move it. Only the playoff slots still float.
    lock_year = str(int(league.get("season") or datetime.now().year) + 1)
    lock_entry = (stated.get("locked") or {}).get(lock_year)
    locked = draft.locked_order(lock_entry, teams) if lock_entry else None
    if lock_entry and (not locked or len(locked) != n - playoff_teams):
        print(f"  {config['id']}: locked {lock_year} order not used; names don't match {n - playoff_teams} distinct teams")
        locked = None
    if locked:
        rule = {**rule, "locked": True, "locked_basis": lock_entry.get("basis"), "locked_order": locked}
    order = draft.project_order(teams, rule["rule"], playoff_teams, playoff_slots, locked=locked, results=results)
    # The same rule applied to the standings as they are today.
    order_now = draft.project_order(teams, rule["rule"], playoff_teams, playoff_slots, key="record", locked=locked,
                                    results=results)
    snake = (last or {}).get("type") == "snake"
    finish_tier = {}
    for i, rid in enumerate(order):
        finish_tier[rid] = "early" if i < n / 3 else "mid" if i < 2 * n / 3 else "late"
    # Team name plus manager, so "via" picks name the person too.
    name_of = {t["roster_id"]: t["name"] + (f", {t['owner']}" if t.get("owner") and t["owner"] != t["name"] else "")
               for t in teams}
    picks = []
    owned = pick_ownership(league, rosters, traded, tables["season"])
    first_year = min((p["year"] for p in owned), default=None)
    # Leagues whose startup kickers stood in for next year's rookie picks: once the
    # startup is done, those picks belong to whoever drafted each kicker, in the order
    # the kickers went, instead of Sleeper's one-per-team default.
    kicker_slots = shared.optional(lambda: draft.kicker_pick_slots({**league, "league_id": lid}, rosters, n)) \
        if first_year and (config.get("startup") or {}).get("kickers_are_picks") else None
    if kicker_slots:
        owned = draft.apply_kicker_picks(owned, kicker_slots, first_year, traded)
    # The coming class, priced from its pick slots and its own KTC devy values; its
    # picks then carry the class's strength (a loaded class lifts the early picks).
    rounds = max((p["round"] for p in owned if p["year"] == first_year), default=0)
    devy = shared.devy(fmt.superflex) if first_year else {"players": []}
    scale = draft.devy_scale(players, market)
    class_rows = draft.rookie_class(devy["players"], first_year, players, pick_values, n, rounds, scale,
                                    prospect_overrides()) if first_year and devy["players"] else []
    slot_fn = draft.class_slot_fn(pick_values, first_year, n, class_rows) if class_rows \
        else (lambda overall: draft.slot_value(pick_values, first_year, overall, n))
    # A league can also write down the coming draft's exact order, round by round
    # (`fixed`: year -> one list of original owners per round). Then every pick of that
    # draft sits at its listed slot, whatever the standings do.
    fixed_rounds = (stated.get("fixed") or {}).get(str(first_year)) if first_year else None
    round_orders = draft.fixed_round_orders(fixed_rounds, teams, stated.get("roster_ids")) if fixed_rounds else None
    if fixed_rounds and not round_orders:
        known = {(t.get("owner") or "").lower() for t in teams} | {str(k).lower() for k in stated.get("roster_ids") or {}}
        missing = sorted({str(nm) for r in fixed_rounds for nm in r if str(nm).lstrip("@").lower() not in known})
        print(f"  {config['id']}: fixed {first_year} draft order not used; names not matched to a team: {missing or 'none (a round lists a team twice or misses one)'}")
    if kicker_slots:
        round_orders = {r: list(range(1, n + 1)) for r in range(1, rounds + 1)}
    if round_orders:
        order = order_now = round_orders[1]
        rule = {**rule, "basis": "league_rule", "fixed": True}
        finish_tier = {rid: "early" if i < n / 3 else "mid" if i < 2 * n / 3 else "late" for i, rid in enumerate(order)}
    # In season, the coming draft's order is still being decided: play the rest of the
    # season out many times and price each pick over every slot it can land at.
    landing_counts = None
    if first_year and not round_orders and league.get("status") in ("in_season", "post_season") and len(teams) == n:
        landing_counts = shared.optional(lambda: landing.simulate(
            teams, schedule, median_game, sigma, rule["rule"], playoff_teams, playoff_slots, divisions,
            weekly=weekly_by, playoff_weeks=playoff_weeks, locked=locked, results=results))
    for pk in owned:
        first = pk["year"] == first_year
        tier = finish_tier.get(pk["original_roster_id"]) if first else None
        # The coming draft is ordered, so each of its picks is worth what its own
        # projected slot is worth; later years only have a tier to go on.
        slot = draft.slot_in_round(order, pk["round"], pk["original_roster_id"], snake, round_orders) if first else None
        overall = (pk["round"] - 1) * n + slot if slot else None
        label = slot_pick_label(pk["year"], pk["round"], slot) if slot else pick_label(pk["year"], pk["round"], tier)
        orig_team = pk.get("drafter", pk["original_roster_id"])
        if orig_team != pk["owner_roster_id"]:
            label += f" (via {name_of.get(orig_team, orig_team)})"
        value = slot_fn(overall) if overall else pick_values.value(pk["year"], pk["round"], tier)
        land = None
        if first and landing_counts and pk["original_roster_id"] in landing_counts:
            c = landing_counts[pk["original_roster_id"]]
            value, avg_slot = landing.pick_value(c, pk["round"], n, snake, slot_fn)
            land = {**landing.odds(c), "avg_slot": round(avg_slot, 2), "single_slot_value": round(slot_fn(overall)) if overall else None}
        value *= mult.get("PICK", 1.0)
        picks.append({
            "id": f"pick:{pk['year']}:{pk['round']}:{pk['original_roster_id']}",
            "label": label, "year": pk["year"], "round": pk["round"], "tier": tier,
            "slot": slot, "overall": overall, "value": round(value),
            # Where the pick would fall if the season ended today.
            "slot_now": draft.slot_in_round(order_now, pk["round"], pk["original_roster_id"], snake, round_orders)
            if first else None,
            # A kicker pick's id carries its slot; its original team is whoever drafted the kicker.
            "roster_id": pk["owner_roster_id"], "original_roster_id": orig_team,
            **({"kicker_pick": True} if "drafter" in pk else {}),
            **({"landing": land} if land else {}),
        })
    # The draft after: each team projected a season ahead (aging plus the rookies its
    # coming picks bring), ordered by the same rule, priced over a spread of finishes.
    next_draft = None
    if first_year:
        year2 = first_year + 1
        later = [pk for pk in picks if pk["year"] == year2]
        if later:
            strength = outlook.team_strength(teams, by_id, picks, class_rows, fmt.slots)
            class2 = draft.rookie_class(devy["players"], year2, players, pick_values, n, rounds, scale,
                                        prospect_overrides()) \
                if any(p["class"] == year2 for p in devy["players"]) else []
            value2 = outlook.slot_curve(pick_values, slot_fn, first_year, year2, n, class2)
            exp = outlook.expected_slots({r: s["ppg"] for r, s in strength.items()}, rule["rule"], playoff_teams,
                                         playoff_slots, snake, rounds, value2,
                                         divisions=divisions)
            for pk in later:
                e = exp.get((pk["round"], pk["original_roster_id"]))
                if not e:
                    continue
                s_ = e["slot"]
                pk["tier"] = "early" if s_ <= n / 3 else "mid" if s_ <= 2 * n / 3 else "late"
                pk["proj_slot"] = s_
                pk["value"] = round(e["value"] * mult.get("PICK", 1.0))
                label = pick_label(pk["year"], pk["round"], pk["tier"])
                if pk["original_roster_id"] != pk["roster_id"]:
                    label += f" (via {name_of.get(pk['original_roster_id'], pk['original_roster_id'])})"
                pk["label"] = label
            # Two drafts out: the class's strength (KTC devy values for that class)
            # shapes the slot values, and landing spots spread twice as wide.
            year3 = first_year + 2
            later3 = [pk for pk in picks if pk["year"] == year3]
            class3 = draft.rookie_class(devy["players"], year3, players, pick_values, n, rounds, scale,
                                        prospect_overrides()) \
                if later3 and any(p["class"] == year3 for p in devy["players"]) else []
            if class3:
                value3 = outlook.slot_curve(pick_values, slot_fn, first_year, year3, n, class3)
                exp3 = outlook.expected_slots({r: s["ppg"] for r, s in strength.items()}, rule["rule"], playoff_teams,
                                              playoff_slots, snake, rounds, value3, divisions=divisions,
                                              spread=2 * outlook.SPREAD)
                for pk in later3:
                    e = exp3.get((pk["round"], pk["original_roster_id"]))
                    if e:
                        pk["class_value"] = round(e["value"] * mult.get("PICK", 1.0))
                        # Half the market's round price, half the class-and-landing price:
                        # this far out the market's view still counts for a lot.
                        pk["value"] = round(0.5 * pk["value"] + 0.5 * pk["class_value"])
            ranked = sorted(strength, key=lambda r: strength[r]["ppg"])
            next_draft = {
                "year": year2, "spread": outlook.SPREAD, "rookie_year": outlook.ROOKIE_YEAR,
                "teams": [{"roster_id": r, "rank": i, **strength[r],
                           "first_slot": (exp.get((1, r)) or {}).get("slot")} for i, r in enumerate(ranked, 1)],
                "class": [{k: p.get(k) for k in ("name", "pos", "value")} for p in class2[:n * 2]],
            }

    for t in teams:
        t["picks"] = [p["id"] for p in picks if p["roster_id"] == t["roster_id"]]
        t["pick_value"] = sum(p["value"] for p in picks if p["roster_id"] == t["roster_id"])
        t["total_value"] = t["player_value"] + t["pick_value"]

    # The coming class and the two after it on this league's scale: KTC's superflex (or
    # 1QB) devy values, adjusted for how this league values each position. Research
    # notes for each prospect live in site/devy.json and are joined in the browser.
    future_classes = {}
    if first_year and devy["players"]:
        for yr in (first_year, first_year + 1, first_year + 2):
            if any(p["class"] == yr for p in devy["players"]):
                rows = draft.rookie_class(devy["players"], yr, players, pick_values, n, rounds, scale, prospect_overrides())
                future_classes[str(yr)] = [{k: p.get(k) for k in ("name", "pos", "school", "age", "value", "ktc", "ktc_rank",
                                                                 "ktc_pos_rank", "trend", "class_rank", "pinned", "lock_overall")} for p in rows[:60]]

    rookie = None
    if first_year:
        rookie = {
            "year": first_year, "rounds": rounds, "type": "snake" if snake else "linear",
            "playoff_teams": playoff_teams, "rule": rule, "last_draft_season": (last or {}).get("season"),
            "order": order, "order_now": order_now, "round_orders": round_orders,
            "board": [{**b, "original_roster_id": kicker_slots.get((b["round"], b["slot"]), b["original_roster_id"])}
                      if kicker_slots else b
                      for b in draft.draft_board(order, picks, first_year, rounds, snake, pick_values, slot_fn, round_orders)],
            "kicker_picks": bool(kicker_slots),
            "class": class_rows[: n * rounds + 24],
            "class_weight": {"slot": draft.CLASS_MARKET_WEIGHT, "ktc_devy": 1 - draft.CLASS_MARKET_WEIGHT if scale else 0},
            "source": {k: v for k, v in devy.items() if k != "players"},
        }

    # Startup draft mode: while the league's startup is ahead or under way the site
    # runs a draft guide and live pick advice; once Sleeper calls the league in season
    # this block disappears and the league reads like every other.
    startup = None
    if league.get("status") in draft.STARTUP_STATUSES:
        def kicker_picks():
            yr = int(league.get("season") or datetime.now().year) + 1
            krounds = int(config["startup"].get("kicker_rounds") or (league.get("settings") or {}).get("draft_rounds") or 4)
            dv = shared.devy(fmt.superflex)
            cls = draft.rookie_class(dv["players"], yr, players, pick_values, n, krounds, draft.devy_scale(players, market),
                                     prospect_overrides()) if dv["players"] else []
            sfn = draft.class_slot_fn(pick_values, yr, n, cls) if cls else (lambda o: draft.slot_value(pick_values, yr, o, n))
            return ([round(sfn(i) * mult.get("PICK", 1.0)) for i in range(1, n * krounds + 1)],
                    {"year": yr, "names": [{"name": p["name"], "pos": p["pos"], "value": p["value"]} for p in cls[: n * krounds]]})
        kv, kc = (shared.optional(kicker_picks) or (None, None)) if (config.get("startup") or {}).get("kickers_are_picks") \
            else (None, None)
        startup = shared.optional(lambda: draft.startup_draft({**league, "league_id": lid}, rosters, kv, kc))
        if startup:
            startup["notes"] = (config.get("startup") or {}).get("notes")

    teams.sort(key=lambda t: t["total_value"], reverse=True)
    starter_rank = {t["roster_id"]: i for i, t in enumerate(sorted(teams, key=lambda t: -t["starter_value"]), 1)}
    for i, t in enumerate(teams, 1):
        t["power_rank"] = i
        t["starter_rank"] = starter_rank[t["roster_id"]]
        sr = t["starter_rank"]
        t["outlook"] = "contender" if sr <= n / 3 else "rebuilding" if sr > 2 * n / 3 else "middle"
    for rid, b in builds.assign(teams, by_id, playoff_teams).items():
        next(t for t in teams if t["roster_id"] == rid)["build"] = b
    for rid, f in future.project(teams, players, fmt.slots, int(league.get("season") or datetime.now().year), picks).items():
        next(t for t in teams if t["roster_id"] == rid)["future"] = f

    # What each team would pay for every player and pick, from its own situation.
    tv_ctx = team_value.contexts(teams, by_id, fmt.slots, fmt.superflex)
    tv = {"context": tv_ctx, "factors": team_value.factors(teams, players, picks, fmt.slots, tv_ctx, first_year)}

    formula.score(players, model_info.get("replacement_ppg") or {}, model_info.get("starters_per_position") or {})

    return {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "league": {
            "id": config["id"], "name": league.get("name") or config.get("name"),
            "sleeper_league_id": lid, "season": league.get("season"), "status": league.get("status"),
            "buy_in": config.get("buy_in"), "currency": config.get("currency"),
            "payouts": config.get("payouts"), "notes": config.get("notes"),
            "format": fmt.summary(), "scoring": fmt.scoring, "week": tables["week"],
            "playoff_teams": playoff_teams,
            # Division names Sleeper keeps as metadata division_1, division_2, ...
            "divisions": {str(d): (league.get("metadata") or {}).get(f"division_{d}") or f"Division {d}"
                          for d in sorted({v for v in divisions.values() if v})},
        },
        "week": week_data(tables, current_rows, fmt, shared, players, owner_of, history),
        "schedule": {"weeks": schedule, "median_game": median_game, "sigma": round(sigma, 2),
                     "sigma_share": record.SIGMA_SHARE,
                     # Weeks the sims play (players[].wk lines up with sim_weeks) and how.
                     "sim_weeks": sim_weeks, "playoff_weeks": playoff_weeks, "byes": byes,
                     # Playoff games already played, [winner, loser]: the sims keep them.
                     "playoff_results": [[w, next(iter(pair - {w}))] for pair, w in results.items()],
                     "bias_share": week_sim.BIAS_SHARE, "sd_scale": week_sim.SD_SCALE,
                     "min_share": week_sim.MIN_SHARE, "default_cv": week_sim.DEFAULT_CV,
                     "strength": record.strength_of_schedule(ppg, schedule, median_game, sigma, weekly_by)},
        "history": history,
        "sources": source_status,
        "model": model_info,
        "formula": {"weights": formula.WEIGHTS, "cliff": formula.CLIFF, "gap": formula.GAP, "swing": formula.SWING},
        "players": players,
        "picks": picks,
        "rookie_draft": rookie,
        "startup": startup,
        "next_draft": next_draft,
        "future_classes": future_classes,
        "teams": teams,
        "team_values": tv,
        # Completed trades this season, newest first; the site values them with today's numbers.
        "trades": season_trades,
        "league_market": league_market,
        # Deals agreed off Sleeper (data/pending_trades.json) that are still open.
        "pending_trades": pending.resolve(lid, teams, players, picks),
    }


def names_by_id(data: dict) -> dict:
    return {t["roster_id"]: t["name"] + (f" ({t['owner']})" if t.get("owner") and t["owner"] != t["name"] else "")
            for t in data["teams"]}


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--league", help="id from data/leagues.json (default: all)")
    ap.add_argument("--out", default=str(DEFAULT_OUT))
    args = ap.parse_args(argv)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    settings = json.loads(LEAGUES_FILE.read_text())
    configs = settings["leagues"]
    if args.league:
        configs = [c for c in configs if c["id"] == args.league]
    shared = Shared()
    index, failures = [], 0
    for config in configs:
        try:
            data = build_league(config, shared, settings.get("sleeper_username"))
        except Exception:
            failures += 1
            print(f"error: league {config['id']} failed", file=sys.stderr)
            traceback.print_exc()
            continue
        (out / "history").mkdir(exist_ok=True)
        (out / "history" / f"{config['id']}.json").write_text(json.dumps(data.pop("history"), separators=(",", ":")))
        (out / f"{config['id']}.json").write_text(json.dumps(data, separators=(",", ":")))
        lg = data["league"]
        index.append({"id": lg["id"], "name": lg["name"], "season": lg["season"], "format": lg["format"],
                      "sleeper_league_id": lg["sleeper_league_id"],
                      "buy_in": lg["buy_in"], "payouts": lg.get("payouts"), "teams": len(data["teams"]),
                      "sources": [s for s in data["sources"]], "generated_at": data["generated_at"]})
        ok = [s["source"] for s in data["sources"] if s["ok"]]
        print(f"built {config['id']} ({lg['name']}): {len(data['players'])} players, "
              f"{len(data['picks'])} picks, sources ok: {', '.join(ok) or 'none'}")
        for s in data["sources"]:
            if not s["ok"]:
                print(f"  {s['source']} failed: {s['error']}")
        top = ", ".join(f"{p['name']} {p['pos']} {p['value']}" for p in data["players"][:12])
        print(f"  top: {top}")
        recs = ", ".join(f"{t['name']} {t['projection']['wins']:.1f}-{t['projection']['losses']:.1f}"
                         for t in sorted(data["teams"], key=lambda t: t["projection"]["rank"]))
        wk = data["week"]
        mv = wk["movers"]
        print(f"  week {wk['week']}: {len(wk['matchups'])} matchup rows, {len(wk['games'])} NFL teams with game status, "
              f"{len(wk['news'])} news items, {len(wk['injuries'])} injuries, movers from {mv['source']}, "
              f"top scorer {(wk['potw'] or {}).get('overall', [{}])[0].get('name') if (wk['potw'] or {}).get('overall') else None}, "
              f"last week top {(wk['potw_last'] or {}).get('overall', [{}])[0].get('name') if (wk['potw_last'] or {}).get('overall') else None}")
        print(f"  projected: {recs} ({sum(len(w) for w in data['schedule']['weeks'].values())} scheduled games)")
        rd = data.get("rookie_draft")
        if rd:
            names = {t["roster_id"]: t["name"] for t in data["teams"]}
            src = rd["source"]
            print(f"  {rd['year']} rookie draft: {rd['rounds']} rounds {rd['type']}, order by {rd['rule']} (from {rd['last_draft_season']} draft), "
                  f"first five {[names.get(r) for r in rd['order'][:5]]}; devy source "
                  f"{'ok' if src.get('ok') else 'FAILED ' + str(src.get('error'))}, classes {src.get('classes')}, "
                  f"class size {len(rd['class'])}, top {[(p['name'], p['pos'], p['value']) for p in rd['class'][:6]]}")
            top = rd["class"][:4]
            print("  class pricing: " + "; ".join(
                f"{p['name']} {p['value']} (slot {p['slot_part']}, ktc {p['ktc_part']}, raw ktc {round(p['ktc'])}"
                + (f", pinned {p['pinned']}" if p.get("pinned") else "") + ")" for p in top))
            firsts = sorted((p for p in data["picks"] if p["year"] == rd["year"] and p["round"] == 1), key=lambda p: p["slot"] or 99)
            print("  1st-round values: " + ", ".join(f"{p['slot']}:{p['value']}" for p in firsts))
        ctx = data["team_values"]["context"]
        print("  team modes: " + ", ".join(
            f"{names_by_id(data).get(rid)} {c['label']} {c['mode']} QB {c['qb']['startable']}/{c['qb']['slots']}"
            for rid, c in sorted(ctx["teams"].items(), key=lambda kv: kv[1]["mode"])))
        fac = data["team_values"]["factors"]
        if rd:
            names = names_by_id(data)
            first = next((p for p in data["picks"] if p["year"] == rd["year"] and p["round"] == 1 and p["slot"] == 1), None)
            qb = next((p for p in data["players"] if p["pos"] == "QB"), None)
            if first and qb:
                print(f"  to each team: {first['label']} {first['value']} / {qb['name']} {qb['value']}: " + ", ".join(
                    f"{names.get(rid)} {round(first['value'] * fac[rid].get(first['id'], 1))}/{round(qb['value'] * fac[rid].get(qb['id'], 1))}"
                    for rid in sorted(fac, key=lambda r: ctx["teams"][r]["mode"])))
    (out / "index.json").write_text(json.dumps({
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "build": (os.environ.get("GITHUB_SHA") or "")[:7] or None, "leagues": index}, indent=1))
    if failures == len(configs):
        sys.exit(1)


if __name__ == "__main__":
    main()
