import pytest

from engine import landing, record, weeks


SLOTS = ["QB", "RB", "WR", "FLEX"]


def P(pid, pos, team, ros, injury=None):
    return {"id": pid, "pos": pos, "team": team, "ros_ppg": ros, "injury": injury, "games": {}}


def test_player_weeks_bye_injury_and_sleeper_window():
    byes = {"KC": [9], "LA": [11]}
    scoring = {"rec": 1, "rec_yd": 0.1}
    up = {8: {"1": {"stats": {"rec": 5, "rec_yd": 50}}}}
    wk = weeks.player_weeks(P("1", "WR", "KC", 12), [8, 9, 10], 8, 12, up, scoring, byes)
    assert wk == {8: 10.0, 9: 0.0, 10: 12}
    # Sleeper's LAR is nflverse's LA.
    assert weeks.player_weeks(P("2", "WR", "LAR", 10), [11, 12], 8, 10, {}, scoring, byes)[11] == 0
    ir = weeks.player_weeks(P("3", "RB", "DET", 20, "IR"), [8, 11, 12, 14], 8, 20, {}, scoring, byes)
    assert ir[8] == ir[11] == 0 and ir[12] == pytest.approx(12) and ir[14] == pytest.approx(15)
    out = weeks.player_weeks(P("4", "RB", "DET", 20, "Out"), [8, 9, 10], 8, 20, up, scoring, byes)
    assert out[8] == 0 and out[9] == pytest.approx(14) and out[10] == pytest.approx(19)


def test_team_weeks_bench_covers_a_bye_and_lists_who_is_out():
    ps = [P("qb", "QB", "KC", 20), P("rb", "RB", "KC", 15), P("wr", "WR", "BUF", 14), P("fx", "WR", "BUF", 12),
          P("bn", "RB", "BUF", 8)]
    wk = {"qb": {9: 0, 10: 20}, "rb": {9: 0, 10: 15}, "wr": {9: 14, 10: 14}, "fx": {9: 12, 10: 12}, "bn": {9: 8, 10: 8}}
    for p in ps:
        p["wk"] = wk[p["id"]]
    tw = weeks.team_weeks(ps, SLOTS, [9, 10])
    assert tw[10]["mean"] == 61 and tw[9]["mean"] == 34  # no QB that week; the bench RB starts
    assert sorted(tw[9]["out"]) == ["qb", "rb"] and tw[10]["out"] == []
    assert tw[10]["sd"] > 0.12 * 61


def test_bye_week_costs_wins_and_pick_odds():
    ppg = {1: 100.0, 2: 100.0, 3: 100.0, 4: 100.0}
    cur = {r: {"wins": 2, "losses": 2, "fpts": 400, "max_pf": 450} for r in ppg}
    sched = {9: [[1, 2], [3, 4]], 10: [[1, 3], [2, 4]]}
    weekly = {r: {9: {"mean": 100, "sd": 18}, 10: {"mean": 100, "sd": 18}} for r in ppg}
    weekly[1][9] = {"mean": 60, "sd": 12}  # team 1 loses three starters to byes in week 9
    flat = record.project(ppg, cur, sched, sigma=20)
    out = record.project(ppg, cur, sched, sigma=20, weekly=weekly)
    assert flat[1]["wins"] == pytest.approx(3)
    assert out[1]["wins"] < 2.6 and out[2]["wins"] > 2.9
    assert out[1]["pf"] == pytest.approx(400 + 160)
    sos = record.strength_of_schedule(ppg, sched, sigma=20, weekly=weekly)
    assert sos[2]["weeks"][0]["opp_ppg"] == 60 and sos[2]["weeks"][0]["win"] > 0.9
    teams = [{"roster_id": r, "ros_ppg": 100.0, "record": cur[r]} for r in ppg]
    counts = landing.simulate(teams, sched, False, 20, "record", 2, None, {}, sims=2000, weekly=weekly, playoff_weeks=[11])
    assert counts[1][0] > counts[2][0]  # more likely to land the 1.01


def test_sim_weeks_adds_playoff_weeks():
    assert weeks.sim_weeks(9, [9, 10, 11, 12, 13, 14], 15, 3) == [9, 10, 11, 12, 13, 14, 15, 16, 17]
    assert weeks.sim_weeks(9, [], 15, 3) == []


def test_build_ships_weekly_lineups_with_byes(offline):
    from tests.test_engine import STANDARD_LEAGUE, _build
    data = _build(STANDARD_LEAGUE, offline)
    sch = data["schedule"]
    assert sch["byes"]["KC"] == [7] and sch["sim_weeks"][0] == 5 and sch["playoff_weeks"]
    i = sch["sim_weeks"].index(7)
    kc = [p for p in data["players"] if p.get("team") == "KC" and p.get("wk")]
    assert kc and all(p["wk"][i] == 0 for p in kc)
    t = data["teams"][0]
    assert [w["week"] for w in t["weekly"]] == sch["sim_weeks"]
    assert any(w["out"] for w in t["weekly"] if w["week"] == 7) or not any(
        data_p.get("team") == "KC" for data_p in data["players"] if data_p.get("roster_id") == t["roster_id"])


def test_reported_return_week_beats_the_ir_curve():
    p = {**P("5", "WR", "LAR", 22, "IR"), "out_until": 15}
    wk = weeks.player_weeks(p, [10, 11, 14, 15, 16], 10, 22, {}, {}, {"LA": [11]})
    assert wk[10] == wk[11] == wk[14] == 0
    assert wk[15] == pytest.approx(22 * 0.85) and wk[16] == pytest.approx(22)
    # Hurt after this week's game: this week still counts.
    assert weeks.player_weeks({**p, "out_from": 11}, [10, 12], 10, 22, {}, {}, {})[10] == 22


def test_injury_overrides_apply_until_the_return_week(tmp_path):
    from engine import build
    f = tmp_path / "inj.json"
    f.write_text('{"players": {"9493": {"status": "IR", "note": "MCL", "back_week": 15}, "x": {"back_week": 12}}}')
    db = {"9493": {"injury_status": "Questionable"}, "x": {"injury_status": None}}
    assert build.apply_injury_overrides(db, 10, f) == ["9493", "x"]
    assert db["9493"]["injury_status"] == "IR" and db["9493"]["out_until"] == 15
    assert db["9493"]["injury_override"]["sleeper_status"] == "Questionable"
    # Once the return week arrives the entry stops applying.
    db2 = {"9493": {"injury_status": None}}
    assert build.apply_injury_overrides(db2, 15, f) == [] and db2["9493"].get("injury_status") is None
    # Sleeper already has him on IR: keep Sleeper's tag, still use the return week.
    db3 = {"9493": {"injury_status": "IR", "injury_notes": "Sleeper"}}
    build.apply_injury_overrides(db3, 10, f)
    assert db3["9493"]["injury_notes"] == "Sleeper" and db3["9493"]["out_until"] == 15
    assert build.apply_injury_overrides({}, 10, tmp_path / "missing.json") == []


def test_season_ending_override_zeroes_ros_and_expires_with_the_season(tmp_path):
    from engine import build, record
    f = tmp_path / "inj.json"
    f.write_text('{"players": {"9493": {"status": "IR", "out_from": 10, "back_week": 19, "season": "2026"}}}')
    db = {"9493": {"injury_status": "IR"}}
    assert build.apply_injury_overrides(db, 12, f, season="2026") == ["9493"]
    assert record.ros_ppg(20, "IR", week=12, out_until=19, out_from=10) == 0
    # Back in week 16 of 18 weeks left from 12: plays 16, 17, 18 of 7 weeks.
    assert record.ros_ppg(21, "IR", week=12, out_until=16) == 9
    # Next season the entry no longer applies.
    assert build.apply_injury_overrides({"9493": {"injury_status": None}}, 1, f, season="2027") == []


def test_out_player_next_week_counts_only_his_chance_to_play():
    """Dotson (UD, 12-07): ruled Out for week 13, Sleeper still projects week 14 in full;
    the pick sims should count week 14 at his odds of playing."""
    scoring = {"rec": 1, "rec_yd": 0.1}
    up = {13: {"9": {"stats": {"rec": 5, "rec_yd": 50}}}, 14: {"9": {"stats": {"rec": 5, "rec_yd": 50}}}}
    wk = weeks.player_weeks(P("9", "WR", "PHI", 10, "Out"), [13, 14], 13, 10, up, scoring, {})
    assert wk[13] == 0 and wk[14] == pytest.approx(10 * weeks.RETURN["Out"][1])
    # A healthy player keeps Sleeper's projection.
    assert weeks.player_weeks(P("9", "WR", "PHI", 10), [13, 14], 13, 10, up, scoring, {})[14] == 10


def test_week_under_way_only_swings_on_points_still_to_play():
    ps = [P("qb", "QB", "KC", 20), P("rb", "RB", "KC", 15), P("wr", "WR", "BUF", 14), P("fx", "WR", "BUF", 12)]
    for p in ps:
        p["wk"] = {13: p["ros_ppg"], 14: p["ros_ppg"]}
    before = weeks.team_weeks(ps, SLOTS, [13, 14])
    # KC played (final), BUF hasn't: QB scored 25, RB scored 9.
    assert weeks.lock_played(ps[0]["wk"], 13, 25, {"state": "post", "left": 0.0}) == 0
    assert weeks.lock_played(ps[1]["wk"], 13, 9, {"state": "post", "left": 0.0}) == 0
    assert weeks.lock_played(ps[2]["wk"], 13, 0, {"state": "pre", "left": 1.0}) is None
    ps[0]["wk_left"], ps[1]["wk_left"] = {13: 0.0}, {13: 0.0}
    tw = weeks.team_weeks(ps, SLOTS, [13, 14])
    assert tw[13]["mean"] == 25 + 9 + 14 + 12
    assert tw[13]["share"] == pytest.approx(26 / 60, abs=1e-3)
    assert tw[13]["sd"] < before[13]["sd"] and tw[14] == before[14]
    # Every game final: nothing left to swing.
    ps[2]["wk_left"], ps[3]["wk_left"] = {13: 0.0}, {13: 0.0}
    done = weeks.team_weeks(ps, SLOTS, [13])
    assert done[13]["sd"] == 0 and done[13]["share"] == 0


def test_landing_sim_adds_no_bench_gap_to_a_best_lineup_week():
    """Max PF race (UD, 12-07): each simulated week is already the best lineup, so the
    old bench gap on top counted the bench twice (+3.75 a week for Sam)."""
    rec = lambda pf, mpf: {"wins": 1, "losses": 12, "ties": 0, "fpts": pf, "max_pf": mpf}
    # Team 1: 10 behind in max PF, but a 20-a-week bench gap the old sim added on top.
    teams = [{"roster_id": 1, "ros_ppg": 100, "bench_ppg": 20, "record": rec(600, 1000)},
             {"roster_id": 2, "ros_ppg": 100, "bench_ppg": 0, "record": rec(1000, 1010)}]
    teams += [{"roster_id": r, "ros_ppg": 150, "record": {"wins": 9, "losses": 4, "ties": 0, "fpts": 1900,
                                                            "max_pf": 2100}} for r in range(3, 7)]
    schedule = {14: [[1, 2], [3, 4], [5, 6]]}
    weekly = {r: {14: {"mean": t["ros_ppg"], "sd": 1.0}} for r, t in ((t["roster_id"], t) for t in teams)}
    counts = landing.simulate(teams, schedule, False, 1, "max_pf", 4, None, {}, sims=500, weekly=weekly)
    # Same week for both and team 1 is 10 behind, so it usually picks first (the
    # season-long projection error still lets team 2 pass it sometimes).
    assert landing.odds(counts[1])["dist"][0] > 0.7
