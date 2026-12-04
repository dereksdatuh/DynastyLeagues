"""Each player's situation beyond his stat line: role, type, depth chart, contract, health.

Built once per run from nflverse (engine/nflverse.py) and Sleeper's player records,
then read by the valuation for every league:

* `role`      - scales this season's line by how his share of the team's targets and
                carries moved over the last four games. The backtest found recent
                role changes mostly fade (engine/backtest.py `in_season.role_trend`),
                so a spike is trusted less, not more.
* `archetype` - rushing vs pocket QB, receiving vs early-down RB, deep vs short WR,
                which picks the age curve (only where the fitted curve beat the old
                one on held-out seasons).
* `later`     - scales the years after this one: games played (backtested), the last
                year of a contract once he's past his peak, and a QB who isn't first
                on his team's depth chart. Clamped to a narrow band.

* `role_change` - "up" or "down" when the move in his share comes with a real change of
                job: a back who now carries most of his team's rushes on most snaps and
                leads the depth chart, a receiver who now draws a fifth of the targets, or
                the reverse. The backtest's fade is about noise; a new job doesn't fade the
                same way, so these trust the recent share much more (ROLE_CHANGE_K, wider
                ROLE_CHANGE_CLAMP) and the valuation leans on production over the slower
                market (MARKET_LAG in engine/valuation.py). Not backtested (no clean label for "took over the job" in the data);
                the gates are strict so it only fires on clear cases.

Coaching changes are shown but not priced: nothing in the backtest supports a number.
"""

from . import model, nflverse

ROLE_CLAMP = (0.85, 1.15)
LATER_CLAMP = (0.85, 1.02)
EXPIRING = 0.96        # last contract year, past his position's peak
SECURE = 1.02          # three or more years left
QB_BACKUP = 0.9        # not first on the depth chart
NFLVERSE_TEAM = {"LAR": "LA"}  # Sleeper's team codes that nflverse spells differently
ROLE_CHANGE_K = 0.8                # share of the recent share move trusted on a job change
ROLE_CHANGE_CLAMP = (0.7, 1.3)
ROLE_UP_TREND = 1.2                # recent share at least this much above his season share
ROLE_DOWN_TREND = 0.7
LEAD_SHARE = {"RB": ("car_share_recent", 0.45), "WR": ("tgt_share_recent", 0.2), "TE": ("tgt_share_recent", 0.17)}
LEAD_SNAP = 0.55                   # recent snap share a starter plays
LEAD_SNAP_TOP = 0.45               # enough when he's also first on the depth chart (lead back in a committee)
BENCH_SNAP = 0.4                   # recent snap share of a backup


def gsis_map(sleeper_players: dict, crosswalk: list[dict]) -> dict:
    """sleeper id -> gsis id."""
    out = {}
    for row in crosswalk or []:
        sid, g = (row.get("sleeper_id") or "").strip(), (row.get("gsis_id") or "").strip()
        if sid and g and sid != "NA" and g != "NA":
            out[sid] = g
    for pid, p in sleeper_players.items():
        g = (p.get("gsis_id") or "").strip()
        if g and pid not in out:
            out[pid] = g
    return out


def _archetype(group: str, u: dict | None) -> str | None:
    if not u or u.get("games", 0) < 3:
        return None
    if group == "QB":
        return "QB_rush" if u.get("rush_share_pts", 0) >= 0.22 else "QB_pocket"
    if group == "RB":
        return "RB_rec" if u.get("rec_share_pts", 0) >= 0.33 else "RB_early"
    if group == "WR":
        return "WR_deep" if (u.get("adot") or 0) >= 12.5 else "WR_short"
    return None


def _trend(u: dict | None, group: str) -> float | None:
    if not u or u.get("games", 0) < 6 or group not in ("RB", "WR", "TE"):
        return None
    now = (u.get("tgt_share_recent") or 0) + (u.get("car_share_recent") or 0)
    before = (u.get("tgt_share") or 0) + (u.get("car_share") or 0)
    if before < 0.05:
        return None
    return min(max(now / before, 0.5), 1.5)


def _role_change(u: dict | None, group: str, trend: float | None, d: dict | None) -> str | None:
    """'up' when a share jump comes with a starter's job, 'down' when a drop comes with losing it."""
    if trend is None or group not in LEAD_SHARE:
        return None
    key, lead = LEAD_SHARE[group]
    snap = u.get("snap_recent")
    rank = d.get("rank") if d and d.get("pos") == group else None
    # "Up" is a new job: he wasn't already the lead over the season (a star seeing more
    # volume isn't a role change).
    if trend >= ROLE_UP_TREND and (u.get(key) or 0) >= lead and (u.get(key.replace("_recent", "")) or 0) < lead \
            and (snap is None or snap >= (LEAD_SNAP_TOP if rank == 1 else LEAD_SNAP)) and (rank is None or rank <= (1 if group != "WR" else 3)):
        return "up"
    if trend <= ROLE_DOWN_TREND and ((snap is not None and snap < BENCH_SNAP) or (rank is not None and rank > 1 and group != "WR")):
        return "down"
    return None


class Situations:
    """Per-run lookups; every piece is optional and a missing one just means no adjustment."""

    def __init__(self, season: int, sleeper_players: dict, crosswalk: list[dict], optional):
        self.season = season
        self.gsis = gsis_map(sleeper_players, crosswalk)
        self.usage = optional(lambda: nflverse.usage(season)) or {}
        self.usage_last = optional(lambda: nflverse.usage(season - 1)) or {}
        dc = optional(lambda: nflverse.depth(season)) or {}
        self.depth = dc.get("players") or {}
        self.depth_as_of = dc.get("as_of")
        self.contracts = optional(lambda: nflverse.contracts(season)) or {}
        self.coach_change = optional(lambda: nflverse.coach_changes(season)) or {}
        self.status = {
            "usage": len(self.usage), "usage_last": len(self.usage_last), "depth": len(self.depth),
            "depth_as_of": self.depth_as_of, "contracts": len(self.contracts), "coach_teams": len(self.coach_change),
            "mapped": len(self.gsis),
        }

    def team_games(self, cur: dict) -> dict:
        """Games each NFL team has played this season, from the most any of its players has."""
        out: dict[str, float] = {}
        for row in cur.values():
            t = row.get("team")
            gp = float((row.get("stats") or {}).get("gp") or 0)
            if t and gp > out.get(t, 0):
                out[t] = gp
        return out

    def of(self, pid: str, group: str, info: dict, cur: dict, last: dict, team_games: dict) -> dict:
        g = self.gsis.get(pid)
        u = self.usage.get(g) if g else None
        ul = self.usage_last.get(g) if g else None
        arche = _archetype(group, u if u and u.get("games", 0) >= 6 else ul or u)
        trend = _trend(u, group)
        d = self.depth.get(g) if g else None
        change = _role_change(u, group, trend, d)
        k = float(model.IN_SEASON.get("role_trend") or 0)
        faded = 1.0 if trend is None else min(max(1 + k * (trend - 1), ROLE_CLAMP[0]), ROLE_CLAMP[1])
        role = min(max(1 + ROLE_CHANGE_K * (trend - 1), ROLE_CHANGE_CLAMP[0]), ROLE_CHANGE_CLAMP[1]) if change else faded

        # Games played over this season and last, against games his team played.
        gp_cur = float(((cur.get(pid) or {}).get("stats") or {}).get("gp") or 0)
        gp_last = float(((last.get(pid) or {}).get("stats") or {}).get("gp") or 0)
        possible = team_games.get(info.get("team") or "", 0) + (model.GAMES if gp_last else 0)
        avail = model.availability_factor(group, gp_cur + gp_last, possible) if possible >= 8 else 1.0

        later, notes = avail, []
        if change == "up":
            notes.append(f"took over a bigger role lately: share x{trend:.2f} over his last {nflverse.RECENT_GAMES} games")
        elif change == "down":
            notes.append(f"lost his role lately: share x{trend:.2f} over his last {nflverse.RECENT_GAMES} games")
        if avail < 0.98:
            notes.append(f"missed games: next-year availability x{avail}")
        c = self.contracts.get(g) if g else None
        age = info.get("age")
        peak_end = model.curve_params(group, arche)[1]
        if c and group in ("QB", "RB", "WR", "TE"):
            if c["years_left"] <= 0 and age and age > peak_end:
                later *= EXPIRING
                notes.append("contract ends this season, past his peak")
            elif c["years_left"] >= 3:
                later *= SECURE
        if group == "QB" and d and d.get("pos") == "QB" and d.get("rank", 1) > 1:
            later *= QB_BACKUP
            notes.append(f"QB{d['rank']} on the depth chart")
        later = round(min(max(later, LATER_CLAMP[0]), LATER_CLAMP[1]), 3)
        team = info.get("team")
        team = NFLVERSE_TEAM.get(team, team)
        return {
            "archetype": arche, "role": round(role, 3), "role_trend": round(trend, 2) if trend else None,
            "role_change": change,
            "role_faded": round(faded, 3) if change else None,  # what role would be without the job change
            "later": later, "availability": avail,
            "snap": (u or {}).get("snap_recent") if u else None,
            "tgt_share": (u or {}).get("tgt_share") if u else None,
            "car_share": (u or {}).get("car_share") if u else None,
            "depth": f"{d['pos']}{d['rank']}" if d else None,
            "contract_years_left": c["years_left"] if c else None,
            "new_coach": bool(self.coach_change.get(team)) if team else False,
            "notes": notes,
        }

