"""Deals agreed off Sleeper (data/pending_trades.json), so the draft views can show them.

An entry names its league by Sleeper id, the managers by Sleeper display name, and each
piece by Sleeper player id or pick id ("pick:<year>:<round>:<original roster id>").
`if_pick_slot` makes the deal conditional on a pick landing at a slot (the site checks it
against the projected board). An entry drops out by itself once any piece is no longer
where the deal expects it: the trade went through in Sleeper, a piece moved elsewhere, or
the pick was used.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

PENDING_FILE = Path(__file__).resolve().parent.parent / "data" / "pending_trades.json"


def load(path: Path = PENDING_FILE) -> list:
    try:
        return json.loads(path.read_text()).get("deals") or []
    except FileNotFoundError:
        return []
    except Exception as exc:
        print(f"warning: pending trades unreadable: {exc}", file=sys.stderr)
        return []


def resolve(league_id: str, teams: list, players: list, picks: list, deals: list | None = None) -> list:
    """This league's pending deals with managers turned into roster ids. A move is
    {"id", "from", "to"}; every piece must still sit with its "from" team."""
    deals = load() if deals is None else deals
    rid_of = {(t.get("owner") or t.get("name") or "").lower(): t["roster_id"] for t in teams}
    holder = {p["id"]: p.get("roster_id") for p in players}
    holder.update({p["id"]: p.get("roster_id") for p in picks})
    out = []
    for d in deals:
        if str(d.get("league")) != str(league_id):
            continue
        moves, ok = [], True
        for m in d.get("moves") or []:
            frm, to = rid_of.get(str(m.get("from", "")).lower()), rid_of.get(str(m.get("to", "")).lower())
            pid = str(m.get("id"))
            if frm is None or to is None or holder.get(pid) != frm:
                ok = False
                break
            moves.append({"id": pid, "from": frm, "to": to})
        if not ok or not moves:
            continue
        cond = d.get("if_pick_slot")
        if cond and cond.get("pick") not in holder:
            continue
        out.append({"title": d.get("title") or "Pending deal", "note": d.get("note") or "",
                    "agreed": d.get("agreed"), "if_pick_slot": cond, "moves": moves})
    return out
