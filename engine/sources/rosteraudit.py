"""RosterAudit: dynasty values built from real Sleeper trades, keyed by Sleeper id.

Free public API (rosteraudit.com/developers); its one condition is a visible link back
to rosteraudit.com wherever the values show, which the site's footer and value
labels carry. Superflex leagues read the "sf" number, others "1qb". Picks come from
its /picks list ("2027 Early 1st"...).
"""

from ..fetch import get_json
from ..league import POSITION_GROUP
from ..picks import parse_pick

BASE = "https://rosteraudit.com/wp-json/ra/v1"


def fetch(fmt, index) -> list[dict]:
    col = "sf" if fmt.superflex else "1qb"
    key = "sf_ppr" if fmt.superflex else "1qb_ppr"
    values = get_json(f"rosteraudit_values_{key}", f"{BASE}/rankings/values", {"format_key": key}, ttl=6 * 3600)
    players = index.players if hasattr(index, "players") else {}
    out = []
    for sid, row in (values or {}).items():
        if not isinstance(row, dict) or not str(sid).isdigit():
            continue  # attribution fields
        value = float(row.get(col) or 0)
        if value <= 0:
            continue
        info = players.get(str(sid)) or {}
        group = POSITION_GROUP.get(info.get("position") or "")
        out.append({"source": "rosteraudit", "sleeper_id": str(sid), "name": info.get("full_name") or "", "group": group,
                    "value": value, "kind": "player", "pick": None, "trend": None})
    try:
        picks = get_json("rosteraudit_picks", f"{BASE}/picks", ttl=12 * 3600)
    except Exception:
        picks = None
    for row in (picks or {}).get("picks") or []:
        label = row.get("label") or ""
        pick = parse_pick(label, fmt.num_teams)
        value = float(row.get("val_sf" if fmt.superflex else "val_1qb") or 0)
        if pick and value > 0:
            out.append({"source": "rosteraudit", "sleeper_id": None, "name": label, "group": "PICK",
                        "value": value, "kind": "pick", "pick": pick, "trend": None})
    if not out:
        raise ValueError("no RosterAudit values")
    return out
