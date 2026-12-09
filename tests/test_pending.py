from engine import pending

TEAMS = [{"roster_id": 4, "name": "SamSin123", "owner": "SamSin123"},
         {"roster_id": 7, "name": "The Liability Department", "owner": "mattycajun"}]
DEAL = {"league": "99", "title": "Handshake", "if_pick_slot": {"pick": "pick:2027:1:4", "slot": 1},
        "moves": [{"id": "9509", "from": "mattycajun", "to": "SamSin123"},
                  {"id": "pick:2027:1:4", "from": "SamSin123", "to": "mattycajun"}]}


def test_resolves_managers_to_rosters():
    out = pending.resolve("99", TEAMS, [{"id": "9509", "roster_id": 7}], [{"id": "pick:2027:1:4", "roster_id": 4}], [DEAL])
    assert out[0]["moves"] == [{"id": "9509", "from": 7, "to": 4}, {"id": "pick:2027:1:4", "from": 4, "to": 7}]
    assert out[0]["if_pick_slot"]["slot"] == 1


def test_drops_once_done_in_sleeper_or_other_league():
    done = pending.resolve("99", TEAMS, [{"id": "9509", "roster_id": 4}], [{"id": "pick:2027:1:4", "roster_id": 7}], [DEAL])
    assert done == []
    assert pending.resolve("12", TEAMS, [{"id": "9509", "roster_id": 7}], [{"id": "pick:2027:1:4", "roster_id": 4}], [DEAL]) == []


def test_drops_when_pick_used():
    assert pending.resolve("99", TEAMS, [{"id": "9509", "roster_id": 7}], [], [DEAL]) == []


def test_repo_file_loads():
    assert isinstance(pending.load(), list)
