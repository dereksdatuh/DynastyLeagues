import copy
import json

import pytest

from engine import build, draft, model, outlook, record, trade
from engine.league import fantasy_points, format_from_sleeper
from engine.market import QuantileMap, build_consensus
from engine.picks import PickValues, parse_pick, pick_ownership
from engine.sources.ktc import parse_players_array

from .conftest import IDP_LEAGUE, STANDARD_LEAGUE


def test_format_reads_superflex_tep_and_idp():
    fmt = format_from_sleeper(IDP_LEAGUE)
    assert fmt.num_teams == 14
    assert fmt.superflex and fmt.num_qbs == 2
    assert fmt.te_premium == 1.0 and fmt.ppr == 1.0
    assert fmt.idp
    assert len(fmt.slots) == 20 and "BN" not in fmt.slots
    assert format_from_sleeper(STANDARD_LEAGUE).idp is False


def test_points_use_exact_league_scoring():
    scoring = IDP_LEAGUE["scoring_settings"]
    qb = {"pass_yd": 300, "pass_td": 2, "rush_att": 4, "rush_yd": 20}
    assert fantasy_points(qb, scoring, "QB") == pytest.approx(12 + 12 + 0.6 + 2)
    te = {"rec": 6, "rec_yd": 60, "bonus_rec_te": 6}
    assert fantasy_points(te, scoring, "TE") == pytest.approx(6 + 6 + 6)
    # Bonus derived from receptions when the stat line lacks it.
    assert fantasy_points({"rec": 6, "rec_yd": 60}, scoring, "TE") == pytest.approx(18)
    lb = {"idp_tkl_solo": 8, "idp_tkl_ast": 3, "idp_sack": 1}
    assert fantasy_points(lb, scoring, "LB") == pytest.approx(16 + 3 + 5)


def test_replacement_level_fills_flex_with_best_remaining():
    fmt = format_from_sleeper(STANDARD_LEAGUE)
    fmt.num_teams = 2
    pools = {"QB": [20, 18, 15], "RB": [15, 14, 13, 12, 11, 10], "WR": [16, 9, 8, 7, 6, 5], "TE": [10, 4, 3]}
    repl, taken = model.replacement_levels(pools, fmt)
    # 2 teams: RB 4 + WR 4 + TE 2 dedicated, 2 FLEX go to RB 11 and RB 10 (beat WR 6).
    assert taken == {"QB": 2, "RB": 6, "WR": 4, "TE": 2}
    assert repl["QB"] == 15 and repl["WR"] == pytest.approx((6 + 5) / 2)


def test_age_curve_penalizes_old_running_backs_more_than_quarterbacks():
    assert model.age_multiplier("RB", 28, 2) < model.age_multiplier("QB", 28, 2)
    assert model.age_multiplier("WR", 22, 2) > 1


def test_quantile_map_is_monotone_and_matches_ranks():
    qm = QuantileMap([100, 50, 10], [9000, 4000, 500])
    assert qm(100) == 9000 and qm(50) == 4000 and qm(10) == 500
    assert qm(75) == pytest.approx(6500)
    assert qm(5) < qm(10) < qm(60) < qm(200)


def test_consensus_rescales_flatter_source_onto_reference():
    fc = [{"kind": "player", "sleeper_id": str(i), "value": 10000 - i * 90, "pick": None} for i in range(60)]
    ktc = [{"kind": "player", "sleeper_id": str(i), "value": 3000 + (60 - i) * 50, "pick": None} for i in range(60)]
    combined, _, report = build_consensus({"fantasycalc": fc, "ktc": ktc})
    assert report["ktc"]["shared_with_reference"] == 60
    for i in (0, 30, 59):
        assert combined[str(i)]["ktc"] == pytest.approx(combined[str(i)]["fantasycalc"], abs=2)


@pytest.mark.parametrize("name,expected", [
    ("2027 Mid 1st", (2027, 1, "mid")),
    ("2027 1st", (2027, 1, None)),
    ("2026 Pick 1.02", (2026, 1, "early")),
    ("2026 Pick 2.11", (2026, 2, "late")),
    ("2028 Late 3rd", (2028, 3, "late")),
])
def test_parse_pick(name, expected):
    assert parse_pick(name, 12) == expected


def test_pick_values_fall_back_sensibly():
    pv = PickValues([(2027, 1, "early", 6000), (2027, 1, "mid", 5000), (2027, 1, "late", 4000), (2027, 2, None, 2000)])
    assert pv.value(2027, 1, "early") == 6000
    assert pv.value(2027, 1, None) == 5000
    assert pv.value(2029, 1, "mid") == 5000  # beyond quoted years -> last quoted year
    assert pv.value(2027, 3, None) == pytest.approx(900)


def test_pick_ownership_applies_trades():
    rosters = [{"roster_id": 1}, {"roster_id": 2}]
    traded = [{"season": "2027", "round": 1, "roster_id": 2, "owner_id": 1}]
    picks = pick_ownership(IDP_LEAGUE, rosters, traded, 2026)
    assert {p["year"] for p in picks} == {2027, 2028, 2029}
    moved = [p for p in picks if p["year"] == 2027 and p["round"] == 1 and p["original_roster_id"] == 2]
    assert moved[0]["owner_roster_id"] == 1


def test_value_adjustment_beats_simple_addition():
    # Twelve thirds for one good player is not close, though the raw sums are.
    hop = trade.evaluate([{"value": 4000}], [{"value": 300, "kind": "pick"}] * 12)
    assert hop["verdict"] == "side A receives more" and hop["difference_pct"] > 15
    assert hop["value_adjustment"]["side"] == "a" and hop["value_adjustment"]["value"] > 0
    # A real stud is worth more over two halves than a mid player over two halves.
    star = trade.evaluate([{"value": 9000}], [{"value": 4500}, {"value": 4500}])["difference_pct"]
    mid = trade.evaluate([{"value": 3000}], [{"value": 1500}, {"value": 1500}])["difference_pct"]
    assert star > mid > 5
    # Picks take no roster spot; players do.
    picks = trade.adjust([{"value": 2000}], [{"value": 1000, "kind": "pick"}, {"value": 1000, "kind": "pick"}])
    players = trade.adjust([{"value": 2000}], [{"value": 1000}, {"value": 1000}])
    assert picks["v"]["roster"] == 0 and players["v"]["roster"] < 0
    # Even pieces are untouched.
    flat = trade.adjust([{"value": 3000}], [{"value": 3000}])
    assert flat["pct"] == 0 and flat["g"]["stud"] == flat["v"]["stud"] == 0


def test_trade_consolidation_premium():
    two_for_one = trade.evaluate([{"value": 6000}], [{"value": 3000}, {"value": 3000}])
    assert two_for_one["raw"]["a"] == two_for_one["raw"]["b"]
    assert two_for_one["verdict"] == "side A receives more"
    needed = two_for_one["to_balance"]["add_value"]
    fixed = trade.evaluate([{"value": 6000}], [{"value": 3000}, {"value": 3000}, {"value": needed}])
    assert fixed["verdict"] == "fair" and abs(fixed["difference_pct"]) < 0.5
    assert trade.evaluate([{"value": 5000}], [{"value": 4900}])["verdict"] == "fair"


def test_many_mid_pieces_do_not_read_even_for_fewer_better_ones():
    # A real 2026-10-06 leg: three for five, the five worth 18% more raw. It must
    # not read as fair, and the adjusted totals stay near the raw ones.
    three = [{"value": v} for v in (4911, 1903, 1846)]
    five = [{"value": v} for v in (1389, 3709, 930, 2812, 1385)]
    r = trade.evaluate(three, five)
    assert r["verdict"] == "side B receives more" and r["difference_pct"] < -5
    assert r["effective"]["b"] >= 0.8 * r["raw"]["b"]


def test_ktc_parser_reads_embedded_array():
    html = '<script>\nvar playersArray = [{"playerName": "A;]", "superflexValues": {"value": 9}}];var y = [1];</script>'
    assert parse_players_array(html)[0]["playerName"] == "A;]"
    with pytest.raises(ValueError):
        parse_players_array("<html>blocked</html>")


def test_ktc_parser_refuses_a_side_array_when_the_list_loads_in_the_browser():
    # KTC's page since 2026-11-24: an empty playersArray filled by a later request, and a
    # few short "featured" arrays that must not pass for the whole list.
    html = ("<script>var oneQBPlayers = [{\"playerName\": \"CJ Baxter\"}];</script>"
            "<script>var playersVersion = 'v1'; var playersArray = [];"
            " var ktcPoolReady = ktcFetchPlayerPool('devy', playersVersion, null);</script>")
    with pytest.raises(ValueError, match="in the browser"):
        parse_players_array(html)


def _build(league, offline, config_extra=None, **kw):
    offline(league, **kw)
    config = {"id": "t", "name": "t", "sleeper_league_id": league["league_id"], "buy_in": 50, **(config_extra or {})}
    return build.build_league(config, build.Shared())


def test_full_build_idp_league(offline):
    data = _build(IDP_LEAGUE, offline)
    players = data["players"]
    assert all(s["ok"] for s in data["sources"])
    assert {p["pos"] for p in players} >= {"QB", "RB", "WR", "TE", "DL", "LB", "DB"}
    # IDP has no market value anywhere, so its value comes from the calibrated model.
    idp = [p for p in players if p["pos"] in ("DL", "LB", "DB")]
    assert idp and all(p["market"] == 0 for p in idp) and max(p["value"] for p in idp) > 0
    # Each site's own number is shipped next to the shared-scale value, with their plain average.
    priced = [p for p in players if p["sources_raw"]]
    assert priced and all(abs(p["sites_avg"] - sum(p["sources_raw"].values()) / len(p["sources_raw"])) <= 1 for p in priced)
    assert [p["rank"] for p in players] == list(range(1, len(players) + 1))
    assert all(players[i]["value"] >= players[i + 1]["value"] for i in range(len(players) - 1))
    # Every rostered player appears, with owner attached.
    rostered = {pid for t in data["teams"] for pid in t["players"]}
    assert rostered and all(p["roster_id"] for p in players if p["id"] in rostered)
    assert len(data["teams"]) == 14 and data["teams"][0]["power_rank"] == 1
    for t in data["teams"]:
        ids = [x["id"] for x in t["lineup"]]
        assert 10 <= len(ids) <= 20 and len(set(ids)) == len(ids) and set(ids) <= set(t["players"])
    assert all(t["proj_week_points"] > 0 for t in data["teams"])
    # Traded pick shows up with its new owner and a "via" label.
    via = [p for p in data["picks"] if p["original_roster_id"] == 2 and p["year"] == 2027 and p["round"] == 1]
    assert via[0]["roster_id"] == 5 and via[0]["value"] > 0
    assert via[0]["label"].endswith("(via Team 2, owner2)")  # team and manager
    assert data["league"]["week"] == 5


def test_te_premium_raises_tes_relative_to_standard(offline):
    tep = _build(IDP_LEAGUE, offline)
    std_league = copy.deepcopy(IDP_LEAGUE)
    std_league["league_id"] = "L1-no-tep"
    std_league["scoring_settings"]["bonus_rec_te"] = 0
    std = _build(std_league, offline)

    def te_share(data):
        top = sorted(data["players"], key=lambda p: -p["value"])[:150]
        return sum(p["value"] for p in top if p["pos"] == "TE") / sum(p["value"] for p in top)

    assert te_share(tep) > te_share(std)


def test_build_survives_a_blocked_market_source(offline):
    data = _build(STANDARD_LEAGUE, offline, fail=("keeptradecut",))
    status = {s["source"]: s for s in data["sources"]}
    assert status["ktc"]["ok"] is False and "blocked" in status["ktc"]["error"]
    assert status["fantasycalc"]["ok"] and data["players"][0]["value"] > 0
    assert not any(p["pos"] in ("DL", "LB", "DB") for p in data["players"] if p["roster_id"] is None)


def test_ktc_parser_finds_renamed_array():
    html = '<script>window.__DATA__ = {"rankings": [{"playerName": "B", "superflexValues": {"value": 5}}]};</script>'
    assert parse_players_array(html)[0]["playerName"] == "B"


def test_three_team_trade_nets_and_balance():
    # A sends 6000 to B; B sends 3000 to C; C sends 3000 to A.
    teams = [
        {"name": "A", "gets": [3000], "gives": [6000]},
        {"name": "B", "gets": [6000], "gives": [3000]},
        {"name": "C", "gets": [3000], "gives": [3000]},
    ]
    res = trade.evaluate_multi(teams)
    nets = {t["name"]: t["net_pct"] for t in res["teams"]}
    assert nets["A"] < -45 and nets["B"] > 45 and nets["C"] == 0
    assert res["verdict"] == "uneven"
    assert res["to_balance"]["receiver"] == "A" and res["to_balance"]["sender"] == "B"
    assert res["to_balance"]["add_value"] > 3000
    # Two-team results match the original calculator.
    two = trade.evaluate_multi([{"name": "A", "gets": [5000], "gives": [4900]}, {"name": "B", "gets": [4900], "gives": [5000]}])
    assert two["verdict"] == "fair"


def test_win_probability_and_projected_record():
    from engine import record
    assert record.win_prob(100, 100, 20) == pytest.approx(0.5)
    assert record.win_prob(120, 100, 20) == pytest.approx(0.760, abs=0.002)  # Φ(20 / (20·√2))
    ppg = {1: 130.0, 2: 100.0, 3: 100.0, 4: 70.0}
    schedule = {5: [[1, 4], [2, 3]], 6: [[1, 2], [3, 4]], 7: []}  # week 7 has no pairing: play the field
    cur = {r: {"wins": 2, "losses": 2, "ties": 0} for r in ppg}
    out = record.project(ppg, cur, schedule, sigma=20)
    assert all(o["remaining_games"] == 3 for o in out.values())
    assert out[1]["rank"] == 1 and out[4]["rank"] == 4
    assert out[2]["wins"] == pytest.approx(2 + 0.5 + record.win_prob(100, 130, 20) + record.vs_field(2, ppg, 20), abs=0.01)
    # Expected wins across the league add up to games played.
    assert sum(o["remaining_wins"] for o in out.values()) == pytest.approx(6, abs=0.02)
    med = record.project(ppg, cur, schedule, median_game=True, sigma=20)
    assert med[1]["remaining_games"] == 6 and med[1]["wins"] > out[1]["wins"]


def test_schedule_pairs_and_remaining_weeks():
    from engine import record
    rows = [{"roster_id": 1, "matchup_id": 2}, {"roster_id": 3, "matchup_id": 2}, {"roster_id": 2, "matchup_id": None}]
    assert record.schedule_pairs(rows) == [[1, 3]]
    lg = {"season": "2026", "status": "in_season", "settings": {"playoff_week_start": 15}}
    assert record.remaining_weeks(lg, {"season": "2026", "week": 5, "season_type": "regular"}) == list(range(5, 15))
    assert record.remaining_weeks({**lg, "status": "pre_draft", "season": "2027"}, {"season": "2026", "week": 5}) == list(range(1, 15))
    assert record.remaining_weeks({**lg, "status": "complete"}, {}) == []


def test_build_projects_records_from_schedule(offline):
    data = _build(STANDARD_LEAGUE, offline)
    weeks = data["schedule"]["weeks"]
    assert list(weeks) == list(range(5, 15)) and all(len(w) == 6 for w in weeks.values())
    teams = data["teams"]
    assert sorted(t["projection"]["rank"] for t in teams) == list(range(1, 13))
    for t in teams:
        pr = t["projection"]
        assert pr["remaining_games"] == 10 and t["ros_ppg"] > 0
        assert pr["wins"] + pr["losses"] == pytest.approx(t["record"]["wins"] + t["record"]["losses"] + 10)
    assert sum(t["projection"]["remaining_wins"] for t in teams) == pytest.approx(60, abs=0.1)
    best = max(teams, key=lambda t: t["ros_ppg"])
    assert best["projection"]["remaining_wins"] > 5
    assert [t["is_me"] for t in teams].count(True) == 0  # no username passed
    mine = build.build_league({"id": "t", "name": "t", "sleeper_league_id": "L2"}, build.Shared(), "ds107")
    assert [t["owner"] for t in mine["teams"] if t["is_me"]] == ["DS107"]


def test_projected_max_pf_adds_best_lineup_for_each_week_left(offline):
    from engine import record
    ppg = {1: 130.0, 2: 100.0}
    cur = {1: {"wins": 1, "losses": 1, "max_pf": 300.0}, 2: {"wins": 1, "losses": 1, "max_pf": 320.0}}
    out = record.project(ppg, cur, {5: [[1, 2]], 6: [[1, 2]]}, median_game=True, sigma=20)
    # Two weeks left; the median game adds a result, not points.
    assert out[1]["max_pf"] == pytest.approx(560) and out[2]["max_pf"] == pytest.approx(520)
    assert out[1]["max_pf_rank"] == 1
    data = _build(STANDARD_LEAGUE, offline)
    for t in data["teams"]:
        assert t["record"]["max_pf"] == pytest.approx(480.5 + t["roster_id"] - 1)
        # Each week left adds that week's best lineup (byes and injuries out).
        regular = [w for w in t["weekly"] if str(w["week"]) in {str(k) for k in data["schedule"]["weeks"]}]
        assert len(regular) == 10
        assert t["projection"]["max_pf"] == pytest.approx(t["record"]["max_pf"] + sum(w["mean"] for w in regular), abs=0.5)
    assert sorted(t["projection"]["max_pf_rank"] for t in data["teams"]) == list(range(1, 13))


def test_game_status_reads_espn_clock():
    from engine import weekly
    board = {"events": [
        {"competitions": [{"status": {"period": 3, "clock": 450, "type": {"state": "in"}},
                           "competitors": [{"team": {"abbreviation": "KC"}}, {"team": {"abbreviation": "WSH"}}]}]},
        {"competitions": [{"status": {"type": {"state": "post"}},
                           "competitors": [{"team": {"abbreviation": "BUF"}}, {"team": {"abbreviation": "MIA"}}]}]},
    ]}
    g = weekly.game_status(board)
    assert g["KC"]["left"] == pytest.approx((900 + 450) / 3600, abs=0.001) and g["WAS"]["opp"] == "KC"
    assert g["BUF"]["left"] == 0 and g["MIA"]["state"] == "post"


def test_history_and_movers():
    from engine import weekly
    players = [{"id": "a", "value": 5000, "rank": 1, "roster_id": 1, "trend": 300, "market": 5100},
               {"id": "b", "value": 3000, "rank": 2, "roster_id": None, "trend": -200, "market": 3000}]
    fresh = weekly.update_history({}, players, today="2026-10-05")
    mv = weekly.movers(fresh, players)
    assert mv["source"]["kind"] == "market_trend" and mv["risers"][0]["id"] == "a" and mv["fallers"][0]["id"] == "b"
    old = {"days": {"2026-09-27": {"a": 1}, "2026-09-29": {"a": 4000, "b": 3500}, "2026-10-04": {"a": 4900}}}
    hist = weekly.update_history(old, players, today="2026-10-05", keep=3)
    assert sorted(hist["days"]) == ["2026-09-29", "2026-10-04", "2026-10-05"]
    mv = weekly.movers(hist, players)
    assert mv["source"] == {"kind": "history", "since": "2026-09-29", "days": 6}
    assert mv["risers"][0] == {"id": "a", "change": 1000, "pct": 25.0, "was": 4000, "now": 5000}
    assert mv["fallers"][0]["id"] == "b" and mv["fallers"][0]["change"] == -500


def test_build_week_data(offline):
    data = _build(STANDARD_LEAGUE, offline)
    wk = data["week"]
    assert wk["week"] == 5 and len(wk["matchups"]) == 12 and all(m["starters"] for m in wk["matchups"])
    assert wk["games"]["WAS"]["state"] == "in" and wk["games"]["KC"]["left"] > 0
    assert wk["potw"]["overall"] and wk["last_week"] == 4 and wk["potw_last"]["overall"][0]["pts"] > 0
    pts = [r["pts"] for r in wk["potw_last"]["overall"]]
    assert pts == sorted(pts, reverse=True) and set(wk["potw_last"]["by_position"]) <= {"QB", "RB", "WR", "TE"}
    rostered = {pid for t in data["teams"] for pid in t["players"]}
    assert wk["news"] and all(set(n["players"]) <= rostered for n in wk["news"])
    assert all(i["status"] == "Questionable" for i in wk["injuries"])
    assert wk["movers"]["source"]["kind"] == "market_trend" and wk["movers"]["risers"]
    assert data["history"]["days"]


def test_rookie_draft_order_rule_board_and_class(offline):
    data = _build(STANDARD_LEAGUE, offline)
    rd = data["rookie_draft"]
    # The last draft matched lowest max PF, not worst record, so that rule is used.
    assert rd["rule"]["rule"] == "max_pf" and rd["rule"]["max_pf_matched"] > rd["rule"]["record_matched"]
    teams = {t["roster_id"]: t for t in data["teams"]}
    playoff = rd["playoff_teams"]
    out = rd["order"][: len(teams) - playoff]
    assert [teams[r]["projection"]["max_pf"] for r in out] == sorted(teams[r]["projection"]["max_pf"] for r in out)
    # Every non-playoff team projects to miss the playoffs.
    assert all(teams[r]["projection"]["rank"] > playoff for r in out)
    # Board: one pick per team per round; a traded pick shows its new holder.
    assert rd["year"] == 2027 and len(rd["board"]) == len(teams) * rd["rounds"]
    traded = next(b for b in rd["board"] if b["round"] == 1 and b["original_roster_id"] == 2)
    assert traded["roster_id"] == 5 and traded["label"].startswith("1.")
    # Each of next year's picks is named and valued by its own projected slot, so
    # two first-rounders at different slots are no longer worth the same.
    firsts = [p for p in data["picks"] if p["year"] == 2027 and p["round"] == 1]
    assert len(firsts) == len(teams)
    by_slot = {p["slot"]: p for p in firsts}
    assert sorted(by_slot) == list(range(1, len(teams) + 1))
    assert by_slot[1]["label"].startswith("2027 1.01") and by_slot[1]["tier"] == "early"
    # In season each pick is priced over every slot it can land at (the season played
    # out many times): the projected 1.01 is still worth the most and the last slot the
    # least, and a pick's value follows where it lands on average.
    assert all(p.get("landing") for p in firsts)
    assert abs(sum(p["landing"]["top3"] for p in firsts) - 3) < 0.01
    assert by_slot[1]["value"] == max(p["value"] for p in firsts)
    assert by_slot[len(teams)]["value"] == min(p["value"] for p in firsts)
    by_avg = sorted(firsts, key=lambda p: p["landing"]["avg_slot"])
    assert by_avg[0]["value"] > by_avg[len(teams) // 2]["value"] > by_avg[-1]["value"]
    # Two years out there is no order to read yet; with no devy class listed for that
    # year either, those picks keep a round-wide value.
    later = [p for p in data["picks"] if p["year"] > 2028 and p["round"] == 1]
    assert later and len({p["value"] for p in later}) == 1 and all(p["slot"] is None for p in later)
    # Class: only 2027 prospects, on the league's value scale, best first.
    cls = rd["class"]
    assert cls and all(p["class"] == 2027 for p in cls) and rd["source"]["ok"]
    vals = [p["value"] for p in cls]
    assert vals == sorted(vals, reverse=True) and 0 < vals[0] < data["players"][0]["value"]


def test_league_stated_draft_order_grants_playoff_teams_fixed_slots(offline):
    """Ultimate Dynasty's rule: playoff teams take stated slots, champion picking last."""
    slots = [12, 11, 9, 10, 7, 8]
    data = _build(STANDARD_LEAGUE, offline,
                  config_extra={"draft_order": {"non_playoff": "max_pf", "playoff_slots": slots}})
    rd = data["rookie_draft"]
    teams = {t["roster_id"]: t for t in data["teams"]}
    assert rd["rule"]["basis"] == "league_rule" and rd["rule"]["playoff_slots"] == slots
    seeded = sorted(teams.values(), key=lambda t: t["projection"]["rank"])
    for place, t in enumerate(seeded[: rd["playoff_teams"]]):
        assert rd["order"][slots[place] - 1] == t["roster_id"]
    # The non-playoff teams fill what is left, lowest max PF first.
    rest = [r for i, r in enumerate(rd["order"], 1) if i not in slots]
    assert [teams[r]["projection"]["max_pf"] for r in rest] == sorted(teams[r]["projection"]["max_pf"] for r in rest)


def test_stated_playoff_slots_are_ignored_when_unusable(offline):
    data = _build(STANDARD_LEAGUE, offline,
                  config_extra={"draft_order": {"playoff_slots": [12, 12, 99]}})
    rd = data["rookie_draft"]
    assert rd["rule"]["playoff_slots"] is None and len(set(rd["order"])) == len(data["teams"])


def test_devy_class_falls_back_to_the_saved_board_when_ktc_changes(offline, monkeypatch, tmp_path):
    page = ("<script>var oneQBPlayers = [{\"playerName\": \"CJ Baxter\", \"draftYear\": 2027,"
            " \"superflexValues\": {\"value\": 4000}}];</script>"
            "<script>var playersArray = []; var p = ktcFetchPlayerPool('devy', 'v1', null);</script>")
    monkeypatch.setattr(draft, "get_text", lambda *a, **k: page)
    saved = [{"name": f"Saved {i}", "pos": ["QB", "RB", "WR", "TE"][i % 4], "school": "Texas", "age": 20,
              "class": 2027 if i % 3 else 2028, "ktc": 9000 - i * 100, "ktc_rank": i + 1} for i in range(40)]
    snap = tmp_path / "snap.json"
    snap.write_text(json.dumps({"as_of": "2026-11-23", "superflex": saved}))
    monkeypatch.setattr(draft, "DEVY_SNAPSHOT", snap)
    rd = _build(STANDARD_LEAGUE, offline)["rookie_draft"]
    assert rd["source"]["snapshot"] == "2026-11-23" and "in the browser" in rd["source"]["error"]
    assert len(rd["class"]) >= 20 and all(p["name"].startswith("Saved ") for p in rd["class"])


def test_class_blends_slot_and_ktc_devy_and_lifts_picks(offline, monkeypatch):
    # Pin one prospect to his position's current #1, as data/prospects.json does for Jeremiah Smith.
    monkeypatch.setattr(build, "prospect_overrides", lambda: [{"name": "Prospect 10", "pos_rank": 1}])
    data = _build(STANDARD_LEAGUE, offline)
    rd = data["rookie_draft"]
    cls = rd["class"]
    w = rd["class_weight"]
    assert w["slot"] == 0.5 and w["ktc_devy"] == 0.5
    priced = [p for p in cls if not p.get("pinned")]
    assert all(abs(p["value"] - (0.5 * p["slot_part"] + 0.5 * p["ktc_part"])) <= 1 for p in priced)
    pinned = next(p for p in cls if p["name"] == "Prospect 10")
    best_at_pos = max(p["value"] for p in data["players"] if p["pos"] == pinned["pos"])
    assert pinned["pinned"] == f"{pinned['pos']}1" and pinned["value"] == best_at_pos
    # The coming draft's picks carry the class: the 1.01 is priced from the market's
    # 1.01 and the best prospect, so it moves with the class, not just the market.
    first = next(p for p in data["picks"] if p["year"] == rd["year"] and p["round"] == 1 and p["slot"] == 1)
    board_101 = next(b for b in rd["board"] if b["overall"] == 1)
    # (The pick itself is priced over where it can still land; its own slot's price is kept.)
    assert board_101["slot_value"] == first["landing"]["single_slot_value"]
    assert first["value"] > 0.5 * cls[0]["value"]


def test_team_values_tankers_prize_early_picks_contenders_discount_them(offline):
    data = _build(STANDARD_LEAGUE, offline)
    tv = data["team_values"]
    ctx, fac = tv["context"]["teams"], tv["factors"]
    rd = data["rookie_draft"]
    firsts = sorted((p for p in data["picks"] if p["year"] == rd["year"] and p["round"] == 1), key=lambda p: p["slot"])
    tank = min(ctx, key=lambda r: ctx[r]["mode"])
    contend = max(ctx, key=lambda r: ctx[r]["mode"])
    assert ctx[tank]["label"] == "tanking" and ctx[contend]["label"] == "contending"
    f = lambda rid, pid: fac[rid].get(pid, 1.0)
    early, late = firsts[0]["id"], firsts[-1]["id"]
    assert f(tank, early) > f(tank, late) > 1 > f(contend, early)
    # Every team's multipliers stay inside the clamp.
    assert all(0.8 <= v <= 1.25 for row in fac.values() for v in row.values())


def test_superflex_team_short_at_qb_pays_more_for_a_starting_qb():
    from engine import team_value
    slots = ["QB", "RB", "WR", "TE", "FLEX", "SUPER_FLEX"]
    qbs = [{"id": f"q{i}", "pos": "QB", "value": 8000 - i * 500, "ros_ppg": 24 - i, "age": 26} for i in range(8)]
    skill = [{"id": f"{pos}{t}", "pos": pos, "value": 3000, "ros_ppg": 12, "age": 26}
             for t in range(3) for pos in ("RB", "WR", "TE", "WR2")]
    for p in skill:
        p["pos"] = p["pos"].rstrip("2")
    by_id = {p["id"]: p for p in qbs + skill}
    team = lambda rid, roster: {"roster_id": rid, "players": roster, "starter_rank": rid, "lineup": [],
                                "projection": {"rank": rid, "max_pf": 1500 + rid}}
    teams = [
        team(1, ["q1", "q2", "q3", "RB0", "WR0", "TE0", "WR20"]),  # three starting QBs
        team(2, ["q5", "RB1", "WR1", "TE1", "WR21"]),              # one
        team(3, ["q6", "q7", "RB2", "WR2", "TE2", "WR22"]),       # none startable
    ]
    for t in teams:
        t["lineup"] = [{"id": i} for i in t["players"]]
    ctx = team_value.contexts(teams, by_id, slots, superflex=True)
    have = {rid: c["qb"]["startable"] for rid, c in ctx["teams"].items()}
    assert have[1] > have[2] > have[3]
    fac = team_value.factors(teams, list(by_id.values()), [], slots, ctx, None)
    starter = "q0"  # the best QB, on nobody's roster in this sketch
    assert fac[3].get(starter, 1) > fac[2].get(starter, 1) > fac[1].get(starter, 1)


def test_next_season_ages_players_and_regresses_stars():
    lv = {"RB": 15.0, "QB": 20.0}
    old_rb = {"pos": "RB", "age": 30, "ppg": 18.0}
    young_wr = {"pos": "WR", "age": 21, "ppg": 12.0}
    vet_qb = {"pos": "QB", "age": 28, "ppg": 24.0}
    assert outlook.next_ppg(old_rb, lv) < 18.0 * 0.85          # an aging back fades
    assert outlook.next_ppg(young_wr, lv) > 12.0                # a young receiver grows
    assert 20.0 < outlook.next_ppg(vet_qb, lv) < 24.0           # a star regresses toward a starter
    assert outlook.next_ppg({"pos": "QB", "age": 25, "ppg": None}, lv) == 0.0


def test_expected_slots_keep_a_clear_tanker_on_top_and_spread_the_middle():
    strength = {1: 60.0, 2: 150.0, 3: 152.0, 4: 154.0, 5: 156.0, 6: 158.0,
                7: 160.0, 8: 162.0, 9: 164.0, 10: 166.0, 11: 168.0, 12: 170.0}
    exp = outlook.expected_slots(strength, "max_pf", 6, None, False, 1, lambda o: 100.0 - o)
    assert exp[(1, 1)]["slot"] < 1.05                          # far weaker: almost always 1.01
    mid = exp[(1, 6)]["slot"]
    assert 3 < mid < 10                                         # close pack: spread across slots
    assert exp[(1, 1)]["value"] > exp[(1, 6)]["value"] > exp[(1, 12)]["value"]


def test_draft_after_next_is_priced_by_projected_strength(offline):
    data = _build(STANDARD_LEAGUE, offline)
    nd = data["next_draft"]
    assert nd and nd["year"] == 2028 and len(nd["teams"]) == len(data["teams"])
    weakest, strongest = nd["teams"][0], nd["teams"][-1]
    assert weakest["ppg"] <= strongest["ppg"] and weakest["first_slot"] < strongest["first_slot"]
    firsts = {p["original_roster_id"]: p for p in data["picks"] if p["year"] == 2028 and p["round"] == 1}
    assert firsts[weakest["roster_id"]]["value"] > firsts[strongest["roster_id"]]["value"]
    assert all(p.get("proj_slot") for p in firsts.values())
    # Ordered by expected slot, values fall; a team's first is worth more than its second.
    by_slot = sorted(firsts.values(), key=lambda p: p["proj_slot"])
    vals = [p["value"] for p in by_slot]
    assert vals[0] == max(vals) and vals[-1] == min(vals)
    seconds = {p["original_roster_id"]: p for p in data["picks"] if p["year"] == 2028 and p["round"] == 2}
    assert all(firsts[r]["value"] > seconds[r]["value"] for r in firsts)
    # Teams holding coming-draft picks get those rookies in next season's roster.
    assert any(t["rookies"] for t in nd["teams"])


def test_playoff_seeds_division_champs_then_wildcards_with_ties_to_points_for():
    stats = {1: {"wins": 9, "pf": 1500}, 2: {"wins": 9, "pf": 1600}, 3: {"wins": 8, "pf": 1400},
             4: {"wins": 5, "pf": 1300}, 5: {"wins": 7, "pf": 1450}, 6: {"wins": 7, "pf": 1460},
             7: {"wins": 4, "pf": 1200}, 8: {"wins": 3, "pf": 1100}}
    # No divisions: best record, ties to most points for.
    assert record.seed(stats, 4) == [2, 1, 3, 6, 5, 4, 7, 8]
    # Divisions {1,2,7,8} and {3,4,5,6}: each champion is seeded first, even 8-1 team 3
    # ahead of 9-win team 1, and the 7-7 wildcard tie goes to the higher points for.
    div = {1: "A", 2: "A", 7: "A", 8: "A", 3: "B", 4: "B", 5: "B", 6: "B"}
    assert record.seed(stats, 4, div) == [2, 3, 1, 6, 5, 4, 7, 8]
    # Two division champions tied on record: points for decides who seeds higher.
    tied = {**stats, 3: {"wins": 9, "pf": 1700}}
    assert record.seed(tied, 4, div)[:2] == [3, 2]


def test_draft_order_today_uses_current_record_and_max_pf():
    teams = [{"roster_id": r, "record": {"wins": w, "losses": 10 - w, "ties": 0, "fpts": pf, "max_pf": mpf},
              "projection": {"wins": 5, "pf": 1000, "max_pf": 1000}}
             for r, w, pf, mpf in [(1, 8, 1500, 1800), (2, 8, 1550, 1850), (3, 4, 1300, 1700), (4, 3, 1200, 1500)]]
    # Two playoff teams (2 ahead of 1 on points for); the rest by lowest max PF so far.
    assert draft.project_order(teams, "max_pf", 2, key="record") == [4, 3, 1, 2]
    assert draft.project_order(teams, "max_pf", 2, [3, 4], key="record") == [4, 3, 2, 1]


def test_fixed_round_orders_place_each_pick_at_its_listed_slot():
    teams = [{"roster_id": r, "owner": o} for r, o in [(1, "DS107"), (2, "Amy"), (3, "Bo")]]
    orders = draft.fixed_round_orders([["ds107", "Amy", "Bo"], ["Bo", "@DS107", "Amy"]], teams)
    assert orders == {1: [1, 2, 3], 2: [3, 1, 2]}
    # A listed round beats the snake; rounds not listed fall back to round one's order.
    assert draft.slot_in_round([1, 2, 3], 2, 1, True, orders) == 2
    assert draft.slot_in_round([1, 2, 3], 3, 3, False, orders) == 3
    board = draft.draft_board([1, 2, 3], [], 2027, 2, False, round_orders=orders)
    assert [b["original_roster_id"] for b in board] == [1, 2, 3, 3, 1, 2]
    # A name that matches no team, or a team listed twice, drops the whole order.
    assert draft.fixed_round_orders([["DS107", "Amy", "Cy"]], teams) is None
    assert draft.fixed_round_orders([["DS107", "Amy", "Amy"]], teams) is None


def test_build_shows_standings_and_pick_slots_as_of_today(offline):
    league = copy.deepcopy(STANDARD_LEAGUE)
    league["settings"]["divisions"] = 4
    data = _build(league, offline)
    teams = {t["roster_id"]: t for t in data["teams"]}
    assert data["league"]["playoff_teams"] == 6 and len(data["league"]["divisions"]) == 4
    seeds = sorted(teams.values(), key=lambda t: t["record"]["seed"])
    # The top four seeds are the four division champions.
    assert len({t["division"] for t in seeds[:4]}) == 4
    assert sorted(t["record"]["max_pf_rank"] for t in teams.values()) == list(range(1, 13))
    rd = data["rookie_draft"]
    assert sorted(rd["order_now"]) == sorted(teams)
    firsts = [p for p in data["picks"] if p["year"] == rd["year"] and p["round"] == 1]
    assert sorted(p["slot_now"] for p in firsts) == list(range(1, 13))
    for p in firsts:
        assert rd["order_now"][p["slot_now"] - 1] == p["original_roster_id"]


def test_build_lists_completed_trades_as_moves(offline):
    data = _build(STANDARD_LEAGUE, offline)
    assert [t["id"] for t in data["trades"]] == ["T1"]  # failed trade and waiver skipped
    t = data["trades"][0]
    assert t["rosters"] == [1, 2] and t["leg"] == 3
    kinds = sorted((m["kind"], m["from"], m["to"]) for m in t["moves"])
    assert kinds == [("faab", 2, 1), ("pick", 1, 2), ("player", 1, 2), ("player", 2, 1)]
    pick = next(m for m in t["moves"] if m["kind"] == "pick")
    assert pick["id"] == "pick:2028:1:1" and pick["id"] in {p["id"] for p in data["picks"]}
    assert all(m["name"] and m["name"] != m["id"] for m in t["moves"] if m["kind"] == "player")


def test_strength_of_schedule_ranks_toughest_remaining_opponents_first():
    ppg = {1: 100, 2: 150, 3: 80, 4: 120}
    sched = {5: [[1, 2], [3, 4]], 6: [[1, 4], [2, 3]], 7: [[1, 2], [3, 4]], 8: []}  # week 7 rematches
    sos = record.strength_of_schedule(ppg, sched, median_game=True, sigma=20)
    assert [r for r in sorted(sos, key=lambda r: sos[r]["rank"])] == [1, 3, 2, 4]
    assert sos[1]["opp_ppg"] == pytest.approx(140)
    assert sos[1]["vs_average"] < 0 < sos[4]["vs_average"]
    w = sos[1]["weeks"]
    assert [x["opp"] for x in w] == [2, 4, 2, None] and w[0]["win"] < 0.5 < sos[2]["weeks"][0]["win"]
    assert w[3]["win"] == pytest.approx(record.vs_field(1, ppg, 20), abs=1e-3)  # no game: plays the field
    assert sos[1]["median_wins"] > 0 and record.strength_of_schedule(ppg, sched)[1]["median_wins"] is None


def test_build_ships_strength_of_schedule(offline):
    data = _build(STANDARD_LEAGUE, offline)
    sos = data["schedule"]["strength"]
    assert sorted(v["rank"] for v in sos.values()) == list(range(1, 13))
    for t in data["teams"]:
        s = sos[t["roster_id"]]
        assert len(s["weeks"]) == 10 and s["exp_wins"] == pytest.approx(t["projection"]["remaining_wins"], abs=0.01)


def test_formula_scores_and_calls():
    from engine import formula

    def pl(pid, pos, age, value, model, trend=0, ppg=15):
        return {"id": pid, "pos": pos, "age": age, "value": value, "market": value, "market_adj": value,
                "model": model, "trend": trend, "ros_ppg": ppg, "premium": 1.0, "spread": 0.1, "pos_rank": 5}

    players = [pl("old", "RB", 29, 4000, 4000), pl("cheap", "WR", 24, 4000, 6000),
               pl("pricey", "WR", 25, 4000, 2500), pl("dip", "QB", 25, 4000, 4000, trend=-800),
               pl("fair", "TE", 26, 4000, 4100), pl("tiny", "WR", 22, 50, 50)]
    formula.score(players, {"RB": 8, "WR": 9, "QB": 16, "TE": 8}, {"RB": 24, "WR": 36, "QB": 12, "TE": 12})
    sig = {p["id"]: p.get("call", {}).get("signal") for p in players}
    assert sig == {"old": "SELL", "cheap": "BUY", "pricey": "SELL", "dip": "BUY", "fair": "HOLD", "tiny": None}
    scores = [p["formula"]["score"] for p in players if "formula" in p]
    assert all(0 <= s <= 100 for s in scores)
    assert sorted(p["formula"]["rank"] for p in players if "formula" in p) == [1, 2, 3, 4, 5]


def test_builds_place_every_team_in_one_of_eight():
    from engine import builds

    def team(rid, ppg, value, picks, ages, proj):
        players = [f"{rid}-{i}" for i in range(len(ages))]
        return {"roster_id": rid, "ros_ppg": ppg, "players": players, "player_value": value - picks,
                "pick_value": picks, "total_value": value, "projection": {"rank": proj}}, \
            {pid: {"id": pid, "age": a, "value": (value - picks) / len(ages)} for pid, a in zip(players, ages)}

    specs = [(1, 200, 90000, 5000, [25] * 12, 1), (2, 195, 60000, 4000, [30] * 12, 2),
             (3, 150, 50000, 40000, [23] * 12, 9), (4, 120, 30000, 3000, [29] * 12, 10),
             (5, 160, 40000, 6000, [27] * 12, 4), (6, 130, 45000, 6000, [22] * 12, 8)]
    teams, by_id = [], {}
    for s in specs:
        t, ps = team(*s)
        teams.append(t)
        by_id.update(ps)
    out = builds.assign(teams, by_id, playoff_teams=4)
    assert set(out) == {1, 2, 3, 4, 5, 6}
    assert out[1]["key"] == "juggernaut"
    assert out[2]["key"] == "all_in"
    assert out[3]["key"] == "pick_hoarder"
    assert out[4]["key"] == "teardown"
    assert out[6]["key"] == "youth"
    assert all(b["key"] in builds.BUILDS and b["reasons"] and b["plan"] for b in out.values())


def test_future_ages_rosters_and_counts_picks():
    from engine import future

    slots = ["QB", "RB", "WR", "FLEX"]
    players = [{"id": "oldrb", "pos": "RB", "age": 29, "value": 3000, "ppg": 18, "ros_ppg": 18},
               {"id": "youngwr", "pos": "WR", "age": 22, "value": 6000, "ppg": 10, "ros_ppg": 10},
               {"id": "qb", "pos": "QB", "age": 27, "value": 5000, "ppg": 20, "ros_ppg": 20},
               {"id": "vetwr", "pos": "WR", "age": 26, "value": 5500, "ppg": 17, "ros_ppg": 17}]
    teams = [{"roster_id": 1, "players": ["oldrb", "qb"], "ros_ppg": 38},
             {"roster_id": 2, "players": ["youngwr"], "ros_ppg": 10}]
    picks = [{"id": "pick:2027:1:2", "roster_id": 2, "year": 2027, "value": 5600}]
    out = future.project(teams, players, slots, 2026, picks)
    old = [y["ppg"] for y in out[1]["years"]]
    young = [y["ppg"] for y in out[2]["years"]]
    assert old[0] > old[1] > old[2]           # the 29-year-old RB fades
    assert young[0] > 10                       # value-implied points plus the 2027 rookie
    assert out[1]["now"]["rank"] == 1 and [y["year"] for y in out[1]["years"]] == [2027, 2028, 2029]


def test_future_uses_healthy_points_and_team_news():
    from engine import future

    slots = ["QB", "WR"]
    players = [{"id": "qb", "pos": "QB", "age": 27, "value": 5000, "ppg": 20, "ros_ppg": 20},
               # Hurt now: rest of season is low, but next year he's back to his usual.
               {"id": "hurt", "pos": "WR", "age": 26, "value": 5000, "ppg": 15, "ros_ppg": 3},
               {"id": "gone", "pos": "WR", "age": 25, "value": 5000, "ppg": 15, "ros_ppg": 15, "next_season": "retired"},
               {"id": "half", "pos": "WR", "age": 26, "value": 5000, "ppg": 15, "ros_ppg": 3, "next_season": 0.5}]
    teams = [{"roster_id": 1, "players": ["qb", "hurt"], "ros_ppg": 23},
             {"roster_id": 2, "players": ["qb", "gone"], "ros_ppg": 35},
             {"roster_id": 3, "players": ["qb", "half"], "ros_ppg": 23}]
    out = future.project(teams, players, slots, 2026)
    y = {r: [x["ppg"] for x in out[r]["years"]] for r in out}
    assert y[1][0] > 30                       # the injured receiver counts healthy
    assert y[2][0] < y[1][0] - 10 and y[2][1] < y[1][1] - 10  # retired: QB only, every year
    assert y[1][0] > y[3][0] > y[2][0]        # half a season sits between
    assert y[3][1] == pytest.approx(y[1][1])  # and he's whole the year after


def test_injury_override_marks_next_season(tmp_path):
    from engine.build import apply_injury_overrides
    f = tmp_path / "o.json"
    f.write_text(json.dumps({"players": {"1": {"status": "Out", "next_season": "retired"},
                                         "2": {"status": "IR", "next_season": 0.5, "season": "2026"},
                                         "3": {"status": "IR", "next_season": 0.5, "season": "2025"}}}))
    db = {k: {"injury_status": None} for k in "123"}
    apply_injury_overrides(db, 16, f, season="2026")
    assert db["1"]["next_season"] == "retired" and db["2"]["next_season"] == 0.5 and "next_season" not in db["3"]


def test_upcoming_weekly_projections_lead_rest_of_season():
    scoring = {"rush_yd": 0.1, "rush_td": 6, "rec": 1, "rec_yd": 0.1}
    weeks = [{}, {"b": {"stats": {"rush_yd": 80, "rush_td": 1, "rec": 3, "rec_yd": 20}}},
             {"b": {"stats": {"rush_yd": 70, "rec": 2, "rec_yd": 10}}}]  # week one is his bye
    up = record.upcoming_ppg("b", "RB", weeks, scoring)
    assert up == pytest.approx((19 + 10) / 2)
    # A backup who just inherited the job: his old 4.6 points a game barely drags the number.
    assert record.blend_ppg(4.65, up) == pytest.approx(0.7 * 14.5 + 0.3 * 4.65)
    assert record.blend_ppg(4.65, None) == 4.65
    assert record.upcoming_ppg("nobody", "RB", weeks, scoring) is None


def test_future_classes_are_priced_on_the_league_scale(offline):
    data = _build(STANDARD_LEAGUE, offline)
    fc = data["future_classes"]
    assert "2028" in fc and fc["2028"]
    rows = fc["2028"]
    assert all(r["name"] and r["pos"] and r["value"] > 0 for r in rows)
    assert [r["value"] for r in rows] == sorted((r["value"] for r in rows), reverse=True)
    assert "2027" in fc  # the coming class too, beside the Rookie Mock


# --- Value system upgrades: backtested model, situations, league market, pick landing ---

def test_backtest_tuning_feeds_the_model():
    from engine import model
    t = model.TUNING
    assert t.get("stability") and t.get("age_curves") and t.get("season_weights")
    # Stability is measured, not hand-set, for offense; every position stays in (0, 1].
    assert all(0 < v <= 1 for v in model.STABILITY.values())
    assert model.STABILITY["QB"] == t["stability"]["QB"]["stability"]
    # A fitted curve is only used where it beat the old one on held-out seasons.
    for k, c in model.ARCHETYPE_CURVES.items():
        h = t["aging_holdout"][k]
        assert h["mae_fitted"] < h["mae_old"]
    # Two seasons ago counts, and less than last season.
    assert 0 < t["season_weights"]["two_ago"] < 1


def test_rushing_qbs_age_on_their_own_curve():
    from engine import model
    if "QB_rush" not in model.ARCHETYPE_CURVES:
        return
    at31_rush = model.age_multiplier("QB", 29, 2, "QB_rush")
    at31_pocket = model.age_multiplier("QB", 29, 2, "QB_pocket")
    assert at31_rush < at31_pocket


def test_availability_marks_down_missed_games_by_the_backtested_amount():
    from engine import model
    assert model.availability_factor("WR", 34, 34) == 1.0
    hurt = model.availability_factor("WR", 24, 34)
    assert 0.8 <= hurt < 1.0
    # QBs' games played carry over more than WRs', so the same missed time costs more.
    assert model.availability_factor("QB", 24, 34) <= hurt


def test_two_seasons_ago_counts_in_points_per_game():
    from engine import model
    fmt = format_from_sleeper(STANDARD_LEAGUE)
    line = lambda yd: {"x": {"stats": {"gp": 16, "rec": 80, "rec_yd": yd, "rec_td": 6}}}
    without = model.estimate_ppg("x", "WR", fmt, {}, {}, line(1000))
    with_old = model.estimate_ppg("x", "WR", fmt, {}, {}, line(1000), line(1600))
    assert with_old["ppg"] > without["ppg"]


def test_build_reads_situations_from_nflverse(offline):
    data = _build(STANDARD_LEAGUE, offline)
    src = data["model"]["situation_sources"]
    assert src["usage"] > 0 and src["depth"] > 0 and src["contracts"] > 0
    sits = {p["name"]: p["situation"] for p in data["players"] if p.get("situation")}
    qb_rush = [n for n, s in sits.items() if s.get("archetype") == "QB_rush"]
    assert qb_rush, "the run-heavy QB is typed as a rushing QB"
    backup = [s for s in sits.values() if s.get("depth") == "QB2"]
    assert backup and all(s["later"] < 1 for s in backup)
    # Replacement blends the theoretical level with real free agents, never above it.
    m = data["model"]
    assert all(m["replacement_ppg"][g] <= m["replacement_lineup_ppg"][g] for g in m["replacement_ppg"])
    assert all(p["vor"] is None or isinstance(p["vor"], float) for p in data["players"])
    assert data["model"]["backtest"]["stability"]


def test_league_market_learns_what_a_league_overpays_for():
    from engine import market_learn
    by_id = {f"r{i}": {"id": f"r{i}", "pos": "RB", "value": 5000} for i in range(12)}
    by_id.update({f"w{i}": {"id": f"w{i}", "pos": "WR", "value": 5000} for i in range(12)})
    now = 1_800_000_000_000
    by_id.update({f"q{i}": {"id": f"q{i}", "pos": "WR", "value": 1250} for i in range(12)})
    # Twelve trades where an RB fetched an equal WR plus a quarter-value WR on top.
    trades = [{"at": now, "moves": [
        {"kind": "player", "id": f"r{i}", "from": 1, "to": 2},
        {"kind": "player", "id": f"w{i}", "from": 2, "to": 1},
        {"kind": "player", "id": f"q{i}", "from": 2, "to": 1},
    ]} for i in range(12)]
    out = market_learn.learn(trades, by_id, lambda m: None, now, 10_000)
    m = out["multipliers"]
    assert m["RB"] > 1.0 > m["WR"] and market_learn.CLAMP[0] <= m["WR"] and m["RB"] <= market_learn.CLAMP[1]
    # Too few trades: nothing moves.
    few = market_learn.learn(trades[:3], by_id, lambda m: None, now, 10_000)
    assert set(few["multipliers"].values()) == {1.0}
    # A trade with a piece today's values can't price (a pick already drafted) is dropped.
    t = {"at": now, "moves": [{"kind": "pick", "id": "pick:2025:1:1", "season": "2025", "round": 1, "from": 1, "to": 2},
                              {"kind": "player", "id": "r0", "from": 2, "to": 1}]}
    assert market_learn.learn([t], by_id, lambda m: None, now, 10_000)["rows"] == 0


def test_landing_sim_prices_picks_over_where_they_can_land():
    from engine import landing
    teams = [{"roster_id": r, "ros_ppg": 100 + 4 * r, "record": {"wins": r // 3, "losses": 3 - r // 3, "ties": 0,
                                                                  "fpts": 400 + r, "max_pf": 460 + r}} for r in range(1, 13)]
    order = list(range(1, 13))
    schedule = {w: [[order[i], order[11 - i]] for i in range(6)] for w in range(5, 15)}
    counts = landing.simulate(teams, schedule, False, 20, "max_pf", 6, None, {}, sims=800)
    assert all(sum(c) == 800 for c in counts.values())
    assert all(sum(counts[r][i] for r in counts) == 800 for i in range(12))
    # The weakest team lands top three far more often than the strongest.
    assert landing.odds(counts[1])["top3"] > 0.5 > landing.odds(counts[12])["top3"]
    value = lambda overall: 10_000 / overall
    v1, s1 = landing.pick_value(counts[1], 1, 12, False, value)
    v12, s12 = landing.pick_value(counts[12], 1, 12, False, value)
    assert v1 > v12 and s1 < s12
    # A snake draft's second round runs backwards.
    _, s2 = landing.pick_value(counts[1], 2, 12, True, value)
    assert s2 > s1


def test_startup_draft_block_maps_kickers_and_picks(monkeypatch):
    from engine import draft
    d = {"draft_id": "9", "status": "drafting", "type": "snake", "created": 1,
         "settings": {"rounds": 30, "teams": 12, "reversal_round": 3, "slots_qb": 1, "slots_super_flex": 1}}
    monkeypatch.setattr(draft, "drafts", lambda lid: [{**d, "settings": {"rounds": 4}, "draft_id": "old"}, d])
    picks = [{"pick_no": 2, "round": 1, "draft_slot": 2, "roster_id": 5, "player_id": "17", "metadata": {"position": "K", "first_name": "A", "last_name": "B"}},
             {"pick_no": 1, "round": 1, "draft_slot": 1, "picked_by": "u1", "player_id": "4046", "metadata": {"position": "QB"}}]
    monkeypatch.setattr(draft, "get_json", lambda key, url, ttl=0: picks if url.endswith("/picks") else d)
    out = draft.startup_draft({"league_id": "L"}, [{"roster_id": 3, "owner_id": "u1"}], [900, 800], {"year": 2027, "names": []})
    assert out["draft_id"] == "9" and out["rounds"] == 30 and out["reversal_round"] == 3
    assert [p["pick_no"] for p in out["picks"]] == [1, 2] and out["picks"][0]["roster_id"] == 3
    assert out["picks"][1]["name"] == "A B" and out["slots"]["super_flex"] == 1
    assert out["kicker_picks"]["values"] == [900, 800] and out["kicker_picks"]["year"] == 2027
    # A finished startup (or none at all) means no draft mode.
    monkeypatch.setattr(draft, "drafts", lambda lid: [{**d, "status": "complete"}])
    assert draft.startup_draft({"league_id": "L"}, []) is None


def test_kicker_picks_become_next_years_rookie_picks(monkeypatch):
    from engine import draft
    d = {"draft_id": "9", "status": "complete", "created": 1, "settings": {"rounds": 30}}
    monkeypatch.setattr(draft, "drafts", lambda lid: [d])
    k = lambda no, **kw: {"pick_no": no, "metadata": {"position": "K"}, **kw}
    rows = [k(40, roster_id=2), k(7, roster_id=4), {"pick_no": 1, "roster_id": 1, "metadata": {"position": "QB"}},
            k(20, picked_by="u5"), k(30, roster_id=4)]
    monkeypatch.setattr(draft, "get_json", lambda key, url, ttl=0: rows)
    rosters = [{"roster_id": 5, "owner_id": "u5"}]
    # Still drafting: Sleeper's own picks stand.
    assert draft.kicker_pick_slots({"league_id": "L", "status": "drafting"}, rosters, 2) is None
    slots = draft.kicker_pick_slots({"league_id": "L", "status": "in_season"}, rosters, 2)
    # Kickers in the order taken: 1.01, 1.02, 2.01, 2.02.
    assert slots == {(1, 1): 4, (1, 2): 5, (2, 1): 4, (2, 2): 2}
    default = [{"year": 2027, "round": r, "original_roster_id": o, "owner_roster_id": o} for r in (1, 2) for o in (1, 2)] \
        + [{"year": 2028, "round": 1, "original_roster_id": 1, "owner_roster_id": 1}]
    # Team 2 traded its 2027 2nd in Sleeper: the one kicker pick it drafted in round 2 moves.
    traded = [{"season": "2027", "round": 2, "roster_id": 2, "owner_id": 1}]
    out = draft.apply_kicker_picks(default, slots, 2027, traded)
    k27 = [p for p in out if p["year"] == 2027]
    assert [(p["round"], p["original_roster_id"], p["drafter"], p["owner_roster_id"]) for p in k27] == \
        [(1, 1, 4, 4), (1, 2, 5, 5), (2, 1, 4, 4), (2, 2, 2, 1)]
    assert [p for p in out if p["year"] == 2028] == default[-1:]


def test_later_scales_edge_not_ppg():
    # A starter just above replacement who missed time keeps most of his future edge:
    # the games he misses go to a replacement player, they don't lower his level.
    from engine import model
    full = model.dynasty_score(19.65, "QB", 23, 15.5, "QB_rush", 1.0)
    hurt = model.dynasty_score(19.65, "QB", 23, 15.5, "QB_rush", 0.85)
    assert 0.85 * full < hurt < full


def test_prospect_locked_to_overall_pick_sits_first():
    from engine import draft

    class PV:
        def value(self, year, rnd, tier):
            return {"early": 3000, "mid": 2500, "late": 2000}[tier] / rnd

    devy = [{"name": "Big Back", "pos": "RB", "class": 2027, "ktc": None},
            {"name": "Jeremiah Smith", "pos": "WR", "class": 2027, "ktc": None},
            {"name": "QB Guy", "pos": "QB", "class": 2027, "ktc": None}]
    rows = draft.rookie_class(devy, 2027, [], PV(), 12, 4, None,
                              [{"name": "Jeremiah Smith", "overall": 1}])
    assert rows[0]["name"] == "Jeremiah Smith" and rows[0]["lock_overall"] == 1
    assert not any(r.get("lock_overall") for r in rows[1:])


def test_in_season_games_outweigh_preseason_projection_and_rookie_year():
    from engine import model
    from engine.league import LeagueFormat
    fmt = LeagueFormat(num_teams=12, slots=["QB", "RB", "WR", "TE"], scoring={"rec": 1.0, "rec_yd": 0.1}, roster_size=25)
    line = lambda rec, yd, gp: {"x": {"stats": {"rec": rec * gp, "rec_yd": yd * gp, "gp": gp}}}
    proj = line(4, 50, 17)    # 9 a game before the season
    cur = line(7, 106, 10)    # 17.6 a game over 10 games
    last = line(2, 31, 14)    # 5.1 a game as a rookie
    vet = model.estimate_ppg("x", "WR", fmt, proj, cur, last)["ppg"]
    soph = model.estimate_ppg("x", "WR", fmt, proj, cur, last, years_exp=1)["ppg"]
    assert 12 < vet < soph < 15
    # Before any games the projection still carries full weight.
    assert model.estimate_ppg("x", "WR", fmt, proj, {}, {})["ppg"] == 9.0


def test_landing_sim_drops_old_bench_gap_when_the_bench_is_empty():
    """A gutted roster (Sam/FFBros in UD, 12-04) must not keep its old bench gap:
    FFBros' 16-a-week history made it look 30 points 'ahead' in max PF."""
    from engine import landing
    teams = [{"roster_id": r, "ros_ppg": 150, "bench_ppg": 40, "record": {"wins": 9, "losses": 3, "ties": 0,
                                                                           "fpts": 1800, "max_pf": 2100}} for r in range(3, 13)]
    # Team 1: lower max PF so far, but a big historical bench gap and nobody left to bench.
    teams.append({"roster_id": 1, "ros_ppg": 10, "bench_ppg": 0.5,
                  "record": {"wins": 0, "losses": 12, "ties": 0, "fpts": 765, "max_pf": 956}})
    # Team 2: a bit higher so far, small gap, a bit more scoring left.
    teams.append({"roster_id": 2, "ros_ppg": 20, "bench_ppg": 1,
                  "record": {"wins": 1, "losses": 11, "ties": 0, "fpts": 900, "max_pf": 945}})
    schedule = {w: [[1, 2]] + [[r, r + 1] for r in range(3, 13, 2)] for w in (13, 14)}
    counts = landing.simulate(teams, schedule, False, 5, "max_pf", 6, None, {}, sims=2000)
    # 956 + 2x10 vs 945 + 2x20: team 2 finishes higher, so team 1 should usually pick first.
    assert landing.odds(counts[1])["dist"][0] > 0.5
    for t in teams:
        t.pop("bench_ppg")
    old = landing.simulate(teams, schedule, False, 5, "max_pf", 6, None, {}, sims=2000)
    assert landing.odds(old[1])["dist"][0] < landing.odds(counts[1])["dist"][0]


def test_current_week_locks_points_already_scored():
    """Max PF race (UD, 12-05): Sam's TE scored 9.35 Thursday on a 0.11 projection;
    the pick sim must count the 9.35, as the live site does."""
    from engine import weeks
    wk = {13: 0.11, 14: 0.13}
    weeks.lock_played(wk, 13, 9.35, {"state": "post", "left": 0.0})
    assert wk == {13: 9.35, 14: 0.13}
    wk = {13: 10.0}
    weeks.lock_played(wk, 13, 4.0, {"state": "in", "left": 0.5})
    assert wk[13] == 9.0
    wk = {13: 10.0}
    weeks.lock_played(wk, 13, 0.0, {"state": "pre", "left": 1.0})
    weeks.lock_played(wk, 13, 0.0, None)
    assert wk[13] == 10.0


def test_locked_non_playoff_order_wins():
    from engine import draft, landing
    teams = [{"roster_id": i, "owner": f"m{i}", "division": None,
              "record": {"wins": 10 - i, "losses": i, "ties": 0, "fpts": 1000 - i, "max_pf": 1000 + i}}
             for i in range(1, 7)]
    for t in teams:
        t["projection"] = t["record"]
    locked = draft.locked_order({"non_playoff": ["M6", "@m4", "m5"]}, teams)
    assert locked == [6, 4, 5]
    assert draft.locked_order({"non_playoff": ["m6", "m6"]}, teams) is None
    assert draft.locked_order({"non_playoff": ["nobody"]}, teams) is None
    order = draft.project_order(teams, "max_pf", 3, None, locked=locked)
    assert order[:3] == [6, 4, 5] and set(order[3:]) == {1, 2, 3}
    counts = landing.simulate(teams, {}, False, 10.0, "max_pf", 3, None, {}, sims=50, locked=locked)
    assert counts[6][0] == 50 and counts[4][1] == 50 and counts[5][2] == 50


def test_locked_order_survives_a_team_changing_hands():
    from engine import draft
    teams = [{"roster_id": i, "owner": f"m{i}"} for i in range(1, 7)]
    teams[3]["owner"] = "new_owner"  # roster 4 changed hands after the lock
    entry = {"non_playoff": ["m6", "m4", "m5"], "roster_ids": [6, 4, 5]}
    assert draft.locked_order(entry, teams) == [6, 4, 5]
    # Names alone can't find roster 4 any more; bad ids fall back to the names.
    assert draft.locked_order({"non_playoff": ["m6", "m4", "m5"]}, teams) is None
    assert draft.locked_order({"non_playoff": ["m6", "m5"], "roster_ids": [6, 99]}, teams) == [6, 5]


def test_played_playoff_games_stand():
    """UD week 15, 2026: the 5 seed beat the 4 seed, so he can't finish 5th or 6th."""
    from engine import draft, landing, record
    rows = {15: [{"roster_id": 5, "matchup_id": 1, "points": 182.52}, {"roster_id": 6, "matchup_id": 1, "points": 184.0},
                 {"roster_id": 1, "matchup_id": 2, "points": 200.62}, {"roster_id": 3, "matchup_id": 2, "points": 223.24},
                 {"roster_id": 4, "matchup_id": 4, "points": 58.44}, {"roster_id": 7, "matchup_id": 4, "points": 187.1},
                 {"roster_id": 2, "matchup_id": None, "points": 153.09}],
            16: [{"roster_id": 8, "matchup_id": 1, "points": 0}, {"roster_id": 6, "matchup_id": 1, "points": 0}]}
    results = record.playoff_results(rows)
    assert results == {frozenset((5, 6)): 6, frozenset((1, 3)): 3, frozenset((4, 7)): 7}
    # Seeds: 8, 12, 3, 5, 6, 1. Unplayed games go to the better seed.
    seeds = [8, 12, 3, 5, 6, 1]
    finish = record.bracket_finish(seeds, lambda r, w: -seeds.index(r), known=results)
    assert finish == [8, 12, 3, 6, 5, 1]
    wins = {8: 10, 12: 9, 3: 8, 5: 7, 6: 6, 1: 5, 2: 4, 4: 3, 7: 2, 9: 1, 10: 0, 11: 0}
    teams = [{"roster_id": r, "owner": f"m{r}", "division": None,
              "record": {"wins": w, "losses": 14 - w, "ties": 0, "fpts": 1000 + w, "max_pf": 1500 + w}}
             for r, w in wins.items()]
    for t in teams:
        t["projection"] = t["record"]
    locked = [4, 10, 7, 9, 11, 2]
    slots = [12, 11, 10, 9, 7, 8]  # champion 1.12 ... 3rd-place loser 1.09, 5th W 1.07, L 1.08
    order = draft.project_order(teams, "max_pf", 6, slots, locked=locked, results=results)
    assert order.index(6) + 1 == 9 and order.index(5) + 1 == 7 and order.index(1) + 1 == 8
    counts = landing.simulate(teams, {}, False, 20.0, "max_pf", 6, slots, {}, sims=300, locked=locked,
                              results=results)
    assert sum(counts[6][:8]) == 0 and sum(counts[6][8:]) == 300  # 1.09-1.12 only
    assert sum(counts[5][6:8]) == 300 and sum(counts[1][6:8]) == 300  # 5th-place game


def test_no_regular_weeks_left_once_playoffs_start():
    from engine import record
    state = {"season": "2026", "week": 16, "season_type": "regular"}
    league = {"season": "2026", "status": "post_season", "settings": {"playoff_week_start": 15, "start_week": 1}}
    assert record.remaining_weeks(league, state) == []


def test_fixed_order_keeps_a_team_with_no_manager():
    from engine import draft
    teams = [{"roster_id": 1, "owner": "a"}, {"roster_id": 2, "owner": None}]
    rounds = [["a", "gone"], ["gone", "a"]]
    assert draft.fixed_round_orders(rounds, teams) is None
    assert draft.fixed_round_orders(rounds, teams, {"gone": 2}) == {1: [1, 2], 2: [2, 1]}
