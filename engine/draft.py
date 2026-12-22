"""Next year's rookie draft: projected order, who holds each pick, and the class.

Order: Sleeper doesn't publish how a league seeds its rookie draft, so it is
read off the league's last rookie draft. Its non-playoff slots are compared
with last season's standings (worst record first) and with last season's max PF
(lowest potential points first); whichever matches is the league's rule. The
coming draft is then projected from this season's projected records and max PF.
Playoff teams follow, weakest projected record first.

Class: KeepTradeCut's devy rankings (college players), in this league's QB
format, filtered to the draft class. A prospect's value is what the market pays
for the pick where he ranks (from this league's pick values), adjusted for how
this league's scoring and lineup treat his position.
"""

import json
import re
from pathlib import Path
from statistics import median

from . import record
from .fetch import get_json, get_text
from .market import QuantileMap
from .league import POSITION_GROUP
from .sources.ktc import parse_players_array

V1 = "https://api.sleeper.app/v1"
DEVY_URL = "https://keeptradecut.com/devy-rankings"
CLASS_KEYS = ("draftYear", "draftClass", "draft_year", "devyYear", "class", "year", "eligibleYear", "draftEligibleYear")
POSITIONS = ("QB", "RB", "WR", "TE")


# ---------- order ----------

ROOKIE_MAX_ROUNDS = 7  # longer drafts are startups


def drafts(league_id: str) -> list:
    return get_json(f"sleeper_drafts_{league_id}", f"{V1}/league/{league_id}/drafts", ttl=6 * 3600)


def league_chain(league: dict, depth: int = 2) -> list:
    """This league and up to `depth` earlier seasons of it, newest first."""
    chain = [league]
    while len(chain) <= depth:
        prev = chain[-1].get("previous_league_id")
        if not prev or prev == "0":
            break
        chain.append(get_json(f"sleeper_league_{prev}", f"{V1}/league/{prev}", ttl=24 * 3600))
    return chain


def rosters_of(league_id: str) -> list:
    return get_json(f"sleeper_rosters_{league_id}", f"{V1}/league/{league_id}/rosters", ttl=24 * 3600)


def last_rookie_draft(chain: list) -> dict | None:
    """The league's most recent completed rookie draft as {slot: roster_id}, with the
    standings it was seeded from (the season before it) and that season's playoff size."""
    found = []
    for lg in chain:
        for d in drafts(lg["league_id"]) or []:
            rounds = int((d.get("settings") or {}).get("rounds") or 0)
            if d.get("status") == "complete" and 0 < rounds <= ROOKIE_MAX_ROUNDS:
                found.append((str(d.get("season")), d.get("start_time") or 0, d, lg))
    if not found:
        return None
    season, _, d, lg = max(found, key=lambda x: (x[0], x[1]))
    slots = {int(k): int(v) for k, v in (d.get("slot_to_roster_id") or {}).items() if v}
    if not slots and d.get("draft_order"):
        roster_of_user = {r.get("owner_id"): r["roster_id"] for r in rosters_of(lg["league_id"])}
        slots = {int(s): roster_of_user[u] for u, s in d["draft_order"].items() if u in roster_of_user}
    if not slots:
        return None
    seeded = next((x for x in chain if str(x.get("season")) == str(int(season) - 1)), None)
    return {"season": season, "type": d.get("type") or "linear",
            "rounds": int((d.get("settings") or {}).get("rounds") or 0), "slots": slots,
            "standings": rosters_of(seeded["league_id"]) if seeded else [],
            "playoff_teams": int(((seeded or {}).get("settings") or {}).get("playoff_teams") or 0) or None}


# ---------- startup draft ----------

STARTUP_STATUSES = ("pre_draft", "drafting")


def startup_draft(league: dict, rosters: list, kicker_values: list | None = None, kicker_class: list | None = None) -> dict | None:
    """The league's startup draft while it's still to come or under way, for the site's
    draft mode: settings, the order once Sleeper has it, and every pick made so far.
    `kicker_values` prices kicker picks for leagues whose startup kickers stand in for
    next year's rookie picks (the Nth kicker taken is that draft's Nth pick)."""
    lid = league["league_id"]
    found = [d for d in drafts(lid) or [] if int((d.get("settings") or {}).get("rounds") or 0) > ROOKIE_MAX_ROUNDS
             and d.get("status") != "complete"]
    if not found:
        return None
    d = max(found, key=lambda x: x.get("created") or 0)
    did = d["draft_id"]
    detail = get_json(f"sleeper_draft_{did}", f"{V1}/draft/{did}", ttl=0) or d
    rows = get_json(f"sleeper_draft_picks_{did}", f"{V1}/draft/{did}/picks", ttl=0) or []
    traded = get_json(f"sleeper_draft_traded_{did}", f"{V1}/draft/{did}/traded_picks", ttl=0) or []
    st = detail.get("settings") or {}
    roster_of_user = {r.get("owner_id"): r["roster_id"] for r in rosters if r.get("owner_id")}
    picks = [{"pick_no": r.get("pick_no"), "round": r.get("round"), "slot": r.get("draft_slot"),
              "roster_id": r.get("roster_id") or roster_of_user.get(r.get("picked_by")),
              "player_id": r.get("player_id"), "pos": (r.get("metadata") or {}).get("position"),
              "name": " ".join(x for x in ((r.get("metadata") or {}).get("first_name"), (r.get("metadata") or {}).get("last_name")) if x)}
             for r in rows]
    return {
        "draft_id": did, "status": detail.get("status"), "type": detail.get("type"),
        "start_time": detail.get("start_time"), "teams": int(st.get("teams") or len(rosters)),
        "rounds": int(st.get("rounds") or 0), "reversal_round": int(st.get("reversal_round") or 0),
        "pick_timer": st.get("pick_timer"),
        "slots": {k[len("slots_"):]: v for k, v in st.items() if k.startswith("slots_")},
        "draft_order": detail.get("draft_order"),
        "slot_to_roster_id": detail.get("slot_to_roster_id"),
        "roster_of_user": roster_of_user,
        "picks": sorted(picks, key=lambda x: x["pick_no"] or 0),
        # Startup picks traded before or during the draft: the original team's pick in
        # that round now belongs to owner_id (both roster ids).
        "traded_picks": [{"round": int(t["round"]), "roster_id": t["roster_id"], "owner_id": t["owner_id"]}
                         for t in traded if isinstance(t, dict) and t.get("round") and t.get("roster_id") and t.get("owner_id")],
        **({"kicker_picks": {"year": kicker_class and kicker_class.get("year"), "values": kicker_values,
                              "class": (kicker_class or {}).get("names") or []}} if kicker_values else {}),
    }


def kicker_pick_slots(league: dict, rosters: list, n: int) -> dict | None:
    """For a league whose startup kickers stand in for next year's rookie picks: once
    the startup is done, {(round, slot): roster id that drafted it}. The Nth kicker
    taken is pick N of that draft (round ceil(N/n), slot ((N-1) % n) + 1)."""
    if league.get("status") in STARTUP_STATUSES or not n:
        return None
    done = [d for d in drafts(league["league_id"]) or []
            if int((d.get("settings") or {}).get("rounds") or 0) > ROOKIE_MAX_ROUNDS and d.get("status") == "complete"]
    if not done:
        return None
    d = max(done, key=lambda x: x.get("created") or 0)
    did = d["draft_id"]
    rows = get_json(f"sleeper_draft_picks_{did}", f"{V1}/draft/{did}/picks", ttl=6 * 3600) or []
    roster_of_user = {r.get("owner_id"): r["roster_id"] for r in rosters if r.get("owner_id")}
    kickers = sorted((r for r in rows if (r.get("metadata") or {}).get("position") == "K"),
                     key=lambda r: r.get("pick_no") or 0)
    out = {}
    for i, r in enumerate(kickers):
        rid = r.get("roster_id") or roster_of_user.get(r.get("picked_by"))
        if rid is not None:
            out[(i // n + 1, i % n + 1)] = int(rid)
    return out or None


def apply_kicker_picks(owned: list, slots: dict, year: int, traded: list) -> list:
    """Swap Sleeper's default `year` picks for the ones the startup kickers earned.
    Each kicker pick is keyed by its slot (original_roster_id = slot, so each round
    reads in slot order) and remembers who drafted it. A Sleeper trade of team R's
    pick in a round moves R's kicker pick in that round when R drafted exactly one."""
    rest = [p for p in owned if p["year"] != year]
    kp = [{"year": year, "round": rnd, "original_roster_id": slot, "owner_roster_id": rid, "drafter": rid}
          for (rnd, slot), rid in sorted(slots.items())]
    for t in traded or []:
        if int(t.get("season") or 0) != year:
            continue
        mine = [p for p in kp if p["round"] == int(t["round"]) and p["drafter"] == t["roster_id"]]
        if len(mine) == 1:
            mine[0]["owner_roster_id"] = t["owner_id"]
    return sorted(rest + kp, key=lambda p: (p["year"], p["round"], p["original_roster_id"]))


def _num(st: dict, key: str) -> float:
    return (st.get(key) or 0) + (st.get(f"{key}_decimal") or 0) / 100


def infer_rule(prev_rosters: list, slots: dict, playoff_teams: int) -> dict:
    """Which of worst-record-first or lowest-max-PF-first explains the last draft's non-playoff slots."""
    stats = {r["roster_id"]: r.get("settings") or {} for r in prev_rosters}
    n_out = max(len(slots) - playoff_teams, 0)
    actual = [slots[s] for s in sorted(slots)][:n_out]
    if not actual or not all(rid in stats for rid in actual):
        return {"rule": "record", "basis": "default", "matched": None, "of": n_out}
    by_record = sorted(stats, key=lambda r: (stats[r].get("wins", 0) - stats[r].get("losses", 0), _num(stats[r], "fpts")))
    by_max_pf = sorted(stats, key=lambda r: _num(stats[r], "ppts"))
    pool = set(actual)
    rec = [r for r in by_record if r in pool]
    mpf = [r for r in by_max_pf if r in pool]
    score = lambda order: sum(a == b for a, b in zip(order, actual))
    s_rec, s_mpf = score(rec), score(mpf)
    rule = "max_pf" if s_mpf > s_rec else "record"
    return {"rule": rule, "basis": "last_draft", "matched": max(s_rec, s_mpf), "of": n_out,
            "record_matched": s_rec, "max_pf_matched": s_mpf}


def project_order(teams: list, rule: str, playoff_teams: int, playoff_slots: list | None = None,
                  key: str = "projection", locked: list | None = None, results: dict | None = None) -> list:
    """Roster ids in draft order for one round (pick 1 first), from each team's `key`
    stats: "projection" for the projected order, "record" for the order if the season
    ended today.

    Playoff teams are seeded the league's way (division champions, then wildcards,
    ties to most points for). `playoff_slots` is a league that grants its playoff
    teams fixed slots: entry i is the first-round slot for the team projected to
    finish i+1 (champion first). The non-playoff teams, ordered by the league's rule,
    fill whatever slots are left.

    `locked` is the non-playoff teams' final order once the regular season is over
    (roster ids, pick 1 first): those teams take the open slots in that order, and
    everyone else is a playoff team.

    `results` {frozenset((a, b)): winner} are playoff games already played. With them
    the bracket is played out: those games go to their winners and every game still
    to play goes to the better seed, so a team that won its way on is never projected
    to finish behind the team it beat.
    """
    st = {t["roster_id"]: standing_stats(t[key]) for t in teams}
    by_id = {t["roster_id"]: t for t in teams}
    seeded = record.seed(st, playoff_teams, {t["roster_id"]: t.get("division") for t in teams})
    if locked:
        playoff = [by_id[r] for r in seeded if r not in locked]
        out = [by_id[r] for r in locked]
    else:
        playoff = [by_id[r] for r in seeded[:playoff_teams]]
        out = [by_id[r] for r in seeded[playoff_teams:]]
        if rule == "max_pf":
            out.sort(key=lambda t: st[t["roster_id"]]["max_pf"])
        else:
            out.sort(key=lambda t: (st[t["roster_id"]]["wins"], st[t["roster_id"]]["max_pf"]))
    if results and len(playoff) > 1:
        seeds = [t["roster_id"] for t in playoff]
        finish = record.bracket_finish(seeds, lambda rid, week: -seeds.index(rid), known=results)
        playoff = [by_id[r] for r in finish]
    if valid_playoff_slots(playoff_slots, len(teams), len(playoff)):
        order = [None] * len(teams)
        for place, t in enumerate(playoff):  # playoff[0] is the projected champion
            order[playoff_slots[place] - 1] = t["roster_id"]
        rest = iter(out)
        for i, taken in enumerate(order):
            if taken is None:
                order[i] = next(rest)["roster_id"]
        return order
    if results and len(playoff) > 1:
        return [t["roster_id"] for t in out + playoff[::-1]]
    playoff.sort(key=lambda t: (st[t["roster_id"]]["wins"], st[t["roster_id"]]["pf"]))
    return [t["roster_id"] for t in out + playoff]


def locked_order(entry, teams: list) -> list | None:
    """Roster ids of a league's locked non-playoff order (data/leagues.json
    draft_order.locked[year].non_playoff, Sleeper display names, pick 1 first), or
    None when any name does not match exactly one team. `roster_ids` (same order), when
    given, wins over the names, so a team changing hands can't break the lock."""
    ids_given = (entry or {}).get("roster_ids") or []
    known_ids = {t["roster_id"] for t in teams}
    if ids_given and len(set(ids_given)) == len(ids_given) and all(r in known_ids for r in ids_given):
        return list(ids_given)
    names = (entry or {}).get("non_playoff") or []
    by_owner = {}
    for t in teams:
        by_owner.setdefault((t.get("owner") or "").lower(), []).append(t["roster_id"])
    ids = []
    for nm in names:
        hit = by_owner.get(str(nm).lstrip("@").lower()) or []
        if len(hit) != 1 or hit[0] in ids:
            return None
        ids.append(hit[0])
    return ids or None


def standing_stats(s: dict) -> dict:
    """Wins (ties count half), points for and max PF from a projection or a current record."""
    return {"wins": (s.get("wins") or 0) + 0.5 * (s.get("ties") or 0), "ties": 0,
            "pf": s.get("pf", s.get("fpts")) or 0, "max_pf": s.get("max_pf") or 0}


def valid_playoff_slots(slots, n: int, playoff_teams: int) -> bool:
    """A usable fixed-slot map: one distinct slot in range per playoff team."""
    return bool(slots) and len(slots) == playoff_teams and len(set(slots)) == playoff_teams \
        and all(isinstance(s, int) and 1 <= s <= n for s in slots)


def round_seq(order: list, rnd: int, snake: bool, round_orders: dict | None = None) -> list:
    """Roster ids in pick order for round `rnd`: the league's own order for that round
    when it set one, else round one's order (reversed on even rounds of a snake)."""
    if round_orders and rnd in round_orders:
        return round_orders[rnd]
    return order[::-1] if snake and rnd % 2 == 0 else order


def slot_in_round(order: list, rnd: int, original_roster_id: int, snake: bool,
                  round_orders: dict | None = None) -> int | None:
    """Which slot of `rnd` the pick originally owned by that team falls at."""
    seq = round_seq(order, rnd, snake, round_orders)
    return seq.index(original_roster_id) + 1 if original_roster_id in seq else None


def fixed_round_orders(rounds: list | None, teams: list, roster_ids: dict | None = None) -> dict | None:
    """{round: roster ids in pick order} from an order a league wrote down (one list of
    manager names per round, original owners). None unless every name matches a team
    and every round lists each team once. `roster_ids` {name: roster id} pins names to
    their team, so a team changing hands (or left without a manager) still matches."""
    if not rounds:
        return None
    by_name = {(t.get("owner") or "").lower(): t["roster_id"] for t in teams}
    known = {t["roster_id"] for t in teams}
    by_name.update({str(k).lstrip("@").lower(): v for k, v in (roster_ids or {}).items() if v in known})
    out = {}
    for rnd, names in enumerate(rounds, 1):
        ids = [by_name.get(str(nm).lstrip("@").lower()) for nm in names]
        if None in ids or len(set(ids)) != len(teams):
            return None
        out[rnd] = ids
    return out


def slot_label(rnd: int, slot: int) -> str:
    return f"{rnd}.{slot:02d}"


def draft_board(order: list, picks: list, year: int, rounds: int, snake: bool, pick_values=None, slot_fn=None,
                round_orders: dict | None = None) -> list:
    """Every pick of `year` in projected order, with its current holder."""
    held = {(p["round"], p["original_roster_id"]): p for p in picks if p["year"] == year}
    n = len(order)
    board = []
    for rnd in range(1, rounds + 1):
        for i, orig in enumerate(round_seq(order, rnd, snake, round_orders), 1):
            pk = held.get((rnd, orig))
            board.append({"overall": (rnd - 1) * n + i, "round": rnd, "slot": i, "label": slot_label(rnd, i),
                          "original_roster_id": orig, "roster_id": pk["roster_id"] if pk else orig,
                          "pick_id": pk["id"] if pk else None, "pick_value": pk["value"] if pk else 0,
                          "slot_value": round(slot_fn((rnd - 1) * n + i)) if slot_fn
                          else round(slot_value(pick_values, year, (rnd - 1) * n + i, n)) if pick_values else None})
    return board


# ---------- class ----------

def _class_year(row: dict):
    for k in CLASS_KEYS:
        v = row.get(k)
        if v not in (None, ""):
            m = re.search(r"20\d\d", str(v))
            if m:
                return int(m.group())
    for k, v in row.items():  # unknown field name: any 20xx-looking draft year
        if isinstance(v, (int, str)) and re.fullmatch(r"20(2[6-9]|3\d)", str(v)) and "age" not in k.lower():
            return int(v)
    return None


DEVY_SNAPSHOT = Path(__file__).resolve().parent.parent / "data" / "ktc_devy_snapshot.json"
DEVY_MIN_ROWS = 20  # fewer than this is a page that changed shape, not a real board


def devy_snapshot(superflex: bool) -> tuple[list[dict], str | None]:
    """The last KTC devy board the build could read, kept in the repo as a fallback."""
    try:
        snap = json.loads(DEVY_SNAPSHOT.read_text())
    except (OSError, ValueError):
        return [], None
    rows = snap.get("superflex" if superflex else "one_qb") or snap.get("superflex") or []
    return sorted(rows, key=lambda p: -(p.get("ktc") or 0)), snap.get("as_of")


def fetch_devy(superflex: bool) -> tuple[list[dict], list[str]]:
    """(prospects best first, field names KTC used) for one QB format."""
    html = get_text(f"ktc_devy_{2 if superflex else 1}", DEVY_URL,
                    {"page": 0, "filters": "QB|WR|RB|TE", "format": 2 if superflex else 1}, ttl=6 * 3600)
    rows = parse_players_array(html)
    out = []
    for row in rows:
        block = row.get("superflexValues" if superflex else "oneQBValues") or {}
        if not block.get("value"):
            continue
        out.append({"name": row.get("playerName"), "pos": POSITION_GROUP.get(row.get("position") or "", row.get("position")),
                    "school": row.get("team") or row.get("college") or row.get("school"),
                    "age": row.get("age"), "class": _class_year(row), "ktc": float(block["value"]),
                    "ktc_rank": block.get("rank"), "ktc_pos_rank": block.get("positionalRank"),
                    "trend": block.get("overallTrend")})
    out.sort(key=lambda p: -p["ktc"])
    return out, sorted(rows[0].keys()) if rows else []


def position_factors(players: list) -> dict:
    """How this league values each position relative to the market (scoring, lineup, TE premium)."""
    out = {}
    for pos in POSITIONS:
        rows = sorted((p for p in players if p["pos"] == pos and p.get("market")), key=lambda p: -p["market"])[:24]
        # Square root: a prospect is a bet on the position, not yet on a proven fit.
        out[pos] = median(p["value"] / p["market"] for p in rows) ** 0.5 if len(rows) >= 5 else 1.0
    mean = sum(out.values()) / len(out)
    return {k: round(v / mean, 3) for k, v in out.items()}


def slot_value(pick_values, year: int, overall: int, n: int) -> float:
    """Market value of the overall-th pick, interpolated between early/mid/late round values."""
    rnd, s = (overall - 1) // n + 1, (overall - 1) % n + 1
    centers = [(n / 6, "early"), (n / 2, "mid"), (5 * n / 6, "late")]
    pts = [(c + (rnd - 1) * n, pick_values.value(year, rnd, t)) for c, t in centers]
    nxt = pick_values.value(year, rnd + 1, "early") if rnd < 5 else pts[-1][1] * 0.6
    pts.append((rnd * n + n / 6, nxt))
    x = overall
    if x <= pts[0][0]:
        prev = pick_values.value(year, rnd - 1, "late") if rnd > 1 else pts[0][1] * 1.15
        x0, y0 = pts[0][0] - n / 3, prev
        return y0 + (pts[0][1] - y0) * (x - x0) / (pts[0][0] - x0)
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        if x0 <= x <= x1:
            return y0 + (y1 - y0) * (x - x0) / (x1 - x0)
    return pts[-1][1]


CLASS_MARKET_WEIGHT = 0.5  # prospect value: share from the pick slot he ranks at; the rest from KTC's devy value


def devy_scale(players: list, market: dict):
    """Map KTC's raw value scale onto this league's values, from players KTC prices.

    KTC's devy rankings use the same scale as its dynasty rankings, so the same map
    turns a prospect's KTC value into what this league pays for that much KTC value.
    """
    pairs = [(market[p["id"]]["ktc_raw"], p["value"]) for p in players
             if p.get("value") and (market.get(p["id"]) or {}).get("ktc_raw")]
    return QuantileMap([a for a, _ in pairs], [b for _, b in pairs]) if len(pairs) >= 25 else None


def rookie_class(devy: list, year: int, players: list, pick_values, n: int, rounds: int,
                 scale=None, overrides: list | None = None) -> list:
    """The draft class on this league's value scale, best first.

    Each prospect blends what the market pays for the pick where he ranks with what
    his own KTC devy value is worth here (`scale`), so a strong class is worth more
    than its pick slots and a weak one less. `overrides` pins named prospects to a
    current player rank at their position ("WR4" is today's fourth-best WR here);
    an `overall` override locks that prospect to that overall pick in every mock.
    """
    factors = position_factors(players)
    pool = [p for p in devy if p["class"] == year] or [p for p in devy if p["class"] is None]
    total = n * max(rounds, 1)
    by_pos = {}
    for pl in sorted(players, key=lambda x: -x["value"]):
        by_pos.setdefault(pl["pos"], []).append(pl)
    pinned = {(o.get("name") or "").lower(): o for o in overrides or []}
    out = []
    for i, p in enumerate(pool, 1):
        f = factors.get(p["pos"], 1.0)
        base = slot_value(pick_values, year, i, n) if i <= total else slot_value(pick_values, year, total, n) * 0.92 ** ((i - total) / n)
        slot_part = base * f
        own = scale(p["ktc"]) * f if scale and p.get("ktc") else None
        value = CLASS_MARKET_WEIGHT * slot_part + (1 - CLASS_MARKET_WEIGHT) * own if own else slot_part
        row = {**p, "class_rank": i, "factor": f, "slot_part": round(slot_part),
               "ktc_part": round(own) if own else None}
        o = pinned.get((p["name"] or "").lower())
        rank = o and o.get("pos_rank")
        if rank and len(by_pos.get(p["pos"], [])) >= rank:
            value = by_pos[p["pos"]][rank - 1]["value"]
            row["pinned"] = f"{p['pos']}{rank}"
            row["pinned_note"] = o.get("note")
        if o and o.get("overall"):
            row["lock_overall"] = int(o["overall"])
        row["value"] = round(value)
        out.append(row)
    out.sort(key=lambda p: -p["value"])
    # A prospect locked to an overall pick sits at that spot on the board.
    for row in sorted((r for r in out if r.get("lock_overall")), key=lambda r: r["lock_overall"]):
        out.remove(row)
        out.insert(min(row["lock_overall"], len(out) + 1) - 1, row)
    return out


def class_slot_fn(pick_values, year: int, n: int, class_rows: list, weight: float = CLASS_MARKET_WEIGHT):
    """Value of the overall-th pick in `year`: the market's price for that slot blended
    with the prospect projected to go there, so the picks carry the class's strength."""
    vals = sorted((p["value"] for p in class_rows), reverse=True)

    def fn(overall: int) -> float:
        market = slot_value(pick_values, year, overall, n)
        if overall <= len(vals):
            return weight * market + (1 - weight) * vals[overall - 1]
        return market
    return fn
