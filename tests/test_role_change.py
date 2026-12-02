"""A real change of job (a back taking over the carries) moves points and value at once;
ordinary week-to-week share noise still gets the backtested fade."""
from engine import model, role
from engine.league import LeagueFormat

FMT = LeagueFormat(num_teams=12, slots=["QB", "RB", "WR", "TE"],
                   scoring={"rush_yd": 0.1, "rush_td": 6, "rec": 1.0, "rec_yd": 0.1}, roster_size=25)


def usage(car, car_recent, snap_recent, games=12, tgt=0.08, tgt_recent=0.1):
    return {"games": games, "car_share": car, "car_share_recent": car_recent,
            "tgt_share": tgt, "tgt_share_recent": tgt_recent, "snap_recent": snap_recent}


def test_back_who_took_over_the_carries_is_a_role_change():
    u = usage(0.35, 0.62, 0.68)
    trend = role._trend(u, "RB")
    assert role._role_change(u, "RB", trend, {"pos": "RB", "rank": 1}) == "up"
    # Still second on the depth chart, or not playing starter snaps: not a takeover.
    assert role._role_change(u, "RB", trend, {"pos": "RB", "rank": 2}) is None
    assert role._role_change(usage(0.35, 0.62, 0.4), "RB", trend, None) is None
    # A small bump in share is noise.
    small = usage(0.4, 0.46, 0.7)
    assert role._role_change(small, "RB", role._trend(small, "RB"), None) is None


def test_back_who_lost_the_job_is_a_role_change_down():
    u = usage(0.5, 0.25, 0.3)
    assert role._role_change(u, "RB", role._trend(u, "RB"), {"pos": "RB", "rank": 2}) == "down"


def test_takeover_lifts_points_per_game_well_past_the_old_fade():
    line = lambda yd, td, gp: {"x": {"stats": {"rush_yd": yd * gp, "rush_td": td * gp, "rec": 2 * gp, "rec_yd": 15 * gp, "gp": gp}}}
    proj = line(35, 0.2, 17)   # preseason backup projection
    cur = line(55, 0.4, 12)    # season so far, mixing backup and starter weeks
    last = line(25, 0.15, 15)  # backup last year
    u = usage(0.35, 0.62, 0.68)
    trend = role._trend(u, "RB")
    old_role = min(max(1 + float(model.IN_SEASON.get("role_trend") or 0) * (trend - 1), role.ROLE_CLAMP[0]), role.ROLE_CLAMP[1])
    new_role = min(max(1 + role.ROLE_CHANGE_K * (trend - 1), role.ROLE_CHANGE_CLAMP[0]), role.ROLE_CHANGE_CLAMP[1])
    before = model.estimate_ppg("x", "RB", FMT, proj, cur, last, role=old_role)["ppg"]
    after = model.estimate_ppg("x", "RB", FMT, proj, cur, last, role=new_role, role_change="up")["ppg"]
    season = model.estimate_ppg("x", "RB", FMT, {}, cur, {})["ppg"]
    assert after > season > before
    assert after > before * 1.4
    # Without games this season nothing changes.
    assert model.estimate_ppg("x", "RB", FMT, proj, {}, last, role_change="up") == \
        model.estimate_ppg("x", "RB", FMT, proj, {}, last)


def test_lead_back_in_a_committee_counts_when_first_on_the_depth_chart():
    # Season 40% of carries, last four games about half, 48% of snaps, RB1.
    u = usage(0.403, 0.5, 0.48, tgt=0.062, tgt_recent=0.07)
    trend = role._trend(u, "RB")
    assert 1.2 <= trend < 1.3
    assert role._role_change(u, "RB", trend, {"pos": "RB", "rank": 1}) == "up"
    assert role._role_change(u, "RB", trend, None) is None


def test_a_lead_seeing_more_volume_is_not_a_new_job():
    u = {"games": 12, "tgt_share": 0.27, "tgt_share_recent": 0.34, "car_share": 0.0, "car_share_recent": 0.0, "snap_recent": 0.9}
    assert role._role_change(u, "WR", role._trend(u, "WR"), {"pos": "WR", "rank": 1}) is None
