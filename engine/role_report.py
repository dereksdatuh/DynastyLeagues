"""CI report: players whose role just changed, and how this build moves them against
the live site. Prints a markdown table (for the run summary) and one GitHub notice per
flagged player, so the numbers can be read without downloading artifacts.

    python -m engine.role_report site/data https://dereksdatuh.github.io/DynastyLeagues/data "Blake Corum"

The optional third argument names players (comma separated) to report even when not flagged.
"""

import json
import os
import pathlib
import sys
import urllib.request


def _live(base: str, lid: str) -> dict:
    try:
        with urllib.request.urlopen(f"{base}/{lid}.json", timeout=30) as r:
            return {p["id"]: p for p in json.load(r).get("players", [])}
    except Exception as exc:  # the live site is only a comparison
        print(f"warning: live {lid} failed: {exc}", file=sys.stderr)
        return {}


def main(out_dir: str, live_base: str, watch: str = "") -> None:
    names = {n.strip().lower() for n in watch.split(",") if n.strip()}
    out = pathlib.Path(out_dir)
    idx = json.loads((out / "index.json").read_text())
    seen, rows = set(), ["\n### Role changes (value and points vs the live site)\n",
                         "| League | Player | Change | Value | PPG | ROS |\n|---|---|---|---|---|---|"]
    for lg in idx["leagues"]:
        data = json.loads((out / f'{lg["id"]}.json').read_text())
        flagged = [p for p in data["players"]
                   if (p.get("situation") or {}).get("role_change") or p["name"].lower() in names]
        if not flagged:
            continue
        live = _live(live_base, lg["id"])
        for p in sorted(flagged, key=lambda p: -p["value"]):
            o = live.get(p["id"], {})
            cell = lambda k: f'{o.get(k, "?")} → {p.get(k)}'
            ch = (p.get("situation") or {}).get("role_change") or "none"
            rows.append(f'| {lg["name"]} | {p["name"]} {p["pos"]} | {ch} | {cell("value")} | {cell("ppg")} | {cell("ros_ppg")} |')
            if p["id"] not in seen:
                seen.add(p["id"])
                print(f'::notice title=Role {ch}: {p["name"]}::{lg["name"]}: value {cell("value")}, '
                      f'ppg {cell("ppg")}, ROS {cell("ros_ppg")}; '
                      f'usage {json.dumps({k: v for k, v in (p.get("situation") or {}).items() if k != "notes"})}, '
                      f'games {json.dumps(p.get("games"))}')
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a") as f:
            f.write("\n".join(rows) + "\n")
    else:
        print("\n".join(rows))


if __name__ == "__main__":
    main(*sys.argv[1:4])
