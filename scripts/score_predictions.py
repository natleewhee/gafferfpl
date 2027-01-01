"""U10: once a gameweek's results are final, score the frozen predictions
against what actually happened and update the running model-vs-baseline
record (R15, KD3, KTD7, KTD12).

A gameweek is scored only when its bootstrap event has ``data_checked: true``
(bonus applied, stats corrected) and it is not already in the record. Live
points are fetched fresh from ``event/{gw}/live`` -- not the committed
snapshot, which ``snapshot.py`` freezes pre-bonus. A gameweek with no stored
prediction is recorded as ``no_prediction`` and never scored after the fact
(KTD7, AE4). The pass is idempotent.

Also UA1 of the 2026-09-03 safety-score plan: the same scored gameweek
updates ``data/record/residuals.json`` with each player's ``actual -
projected`` error, bucketed by position -- the realised spread the safety
score's floor/ceiling band is built from (engine.squad.floor_ceiling)."""

from __future__ import annotations

import json
import sys
import urllib.error
import urllib.request
from pathlib import Path

from engine.backtest import select_squad, xi_actual_points
from engine.config import MEANINGFUL_EDGE_PER_GW
from scripts import compute_forecast as cf

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
FPL_API = "https://fantasy.premierleague.com/api"


def fetch_event_live(gw: int) -> dict:
    req = urllib.request.Request(
        f"{FPL_API}/event/{gw}/live/", headers={"User-Agent": "gafferfpl-score-predictions/1.0"}
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def load_running() -> dict:
    path = DATA_DIR / "record" / "running.json"
    return json.loads(path.read_text()) if path.exists() else {"entries": [], "summary": {}}


POSITIONS = ("1", "2", "3", "4")  # GKP, DEF, MID, FWD -- engine.features.POSITIONS keys


def load_residuals() -> dict:
    path = DATA_DIR / "record" / "residuals.json"
    data = json.loads(path.read_text()) if path.exists() else {}
    by_position = data.get("byPosition") or {}
    data["byPosition"] = {pos: list(by_position.get(pos, [])) for pos in POSITIONS}
    data.setdefault("gameweeksIncluded", [])
    return data


def residuals_for_gameweek(predictions: dict, elements_by_id: dict, live: dict) -> dict[str, list[float]]:
    """``actual - projected`` per player this gameweek, bucketed by position,
    from the model's own frozen projections only -- the safety band (Part A)
    only needs the model's out-of-sample error. A player with no live actual
    (blank gameweek, unused sub) is skipped, not recorded as a large miss."""
    actuals = {
        el["id"]: (el.get("stats", {}) or {}).get("total_points")
        for el in live.get("elements", [])
    }
    out: dict[str, list[float]] = {pos: [] for pos in POSITIONS}
    for pid_str, projected in (predictions.get("model") or {}).items():
        if projected is None:
            continue
        pid = int(pid_str)
        actual = actuals.get(pid)
        if actual is None:
            continue
        el = elements_by_id.get(pid)
        if el is None:
            continue
        pos = str(el["element_type"])
        if pos not in out:
            continue
        out[pos].append(round(actual - projected, 2))
    return out


def _projection_list(pred_map: dict, elements_by_id: dict) -> list[dict]:
    out: list[dict] = []
    for pid_str, points in pred_map.items():
        if points is None:
            continue
        el = elements_by_id.get(int(pid_str))
        if el is None:
            continue
        out.append(
            {"id": int(pid_str), "element_type": el["element_type"], "team": el["team"], "points": points}
        )
    return out


def score_gameweek(gw: int, predictions: dict, elements_by_id: dict, live: dict) -> dict:
    """Build the model and baseline squads from the frozen projections with the
    same ``select_squad`` the backtest uses, take each best XI, and score it on
    the fresh actual points."""
    actuals = {
        el["id"]: (el.get("stats", {}) or {}).get("total_points", 0) for el in live.get("elements", [])
    }
    model_pts = xi_actual_points(
        select_squad(_projection_list(predictions["model"], elements_by_id)), actuals
    )
    baseline_pts = xi_actual_points(
        select_squad(_projection_list(predictions["baseline"], elements_by_id)), actuals
    )
    entry = {
        "gameweek": gw,
        "modelPoints": round(model_pts, 1),
        "baselinePoints": round(baseline_pts, 1),
        "delta": round(model_pts - baseline_pts, 1),
    }
    fpl_pts = fpl_points(predictions, elements_by_id, actuals)
    if fpl_pts is not None:
        entry["fplPoints"] = fpl_pts
    return entry


def fpl_points(predictions: dict, elements_by_id: dict, actuals: dict) -> float | None:
    """The same fifteen-and-XI pick from FPL's own frozen ``ep_next``, scored
    the same way. None when the week has no FPL projection frozen."""
    fpl = predictions.get("fpl")
    if not isinstance(fpl, dict) or not fpl:
        return None
    return round(xi_actual_points(select_squad(_projection_list(fpl, elements_by_id)), actuals), 1)


def summarise(entries: list[dict]) -> dict:
    scored = [e for e in entries if "modelPoints" in e]
    n = len(scored)
    model_total = sum(e["modelPoints"] for e in scored)
    baseline_total = sum(e["baselinePoints"] for e in scored)
    per_gw = round((model_total - baseline_total) / n, 3) if n else 0.0
    vs_fpl = [e for e in scored if isinstance(e.get("fplPoints"), (int, float))]
    return {
        "gameweeksScored": n,
        "modelTotal": round(model_total, 1),
        "baselineTotal": round(baseline_total, 1),
        "pooledDeltaPerGw": per_gw,
        "meaningful": per_gw >= MEANINGFUL_EDGE_PER_GW,
        # the model against FPL's own projection, on the weeks both were frozen
        "fplGameweeksScored": len(vs_fpl),
        "modelVsFplPerGw": (
            round(sum(e["modelPoints"] - e["fplPoints"] for e in vs_fpl) / len(vs_fpl), 3) if vs_fpl else None
        ),
    }



def top1k_average(eo_snapshot: dict, live: dict) -> float | None:
    """The top 1k's average score for a finished gameweek, from its EO snapshot
    (each player's effective ownership in %, captaincy included) and the real
    points: sum of EO/100 x points. Gross of hits, like a manager's own
    ``points``; the snapshot is read during the week, so autosubs aren't in it."""
    eo = eo_snapshot.get("eo")
    if not isinstance(eo, dict) or not eo:
        return None
    points = {
        el["id"]: (el.get("stats", {}) or {}).get("total_points", 0) or 0 for el in live.get("elements", [])
    }
    total = 0.0
    for pid, pct in eo.items():
        try:
            total += float(pct) / 100.0 * points.get(int(pid), 0)
        except (TypeError, ValueError):
            continue
    return round(total, 1)


def update_top1k_record(events: list[dict], data_dir: Path | None = None) -> dict:
    """``data/record/top1k.json``: the top 1k's average score per finished,
    data-checked gameweek. The EO snapshots it is built from are pruned after
    two weeks (scripts/snapshot_eo.py), so each week is kept here once, while
    both its snapshot and its frozen live points are on disk."""
    data_dir = data_dir or DATA_DIR
    path = data_dir / "record" / "top1k.json"
    record = json.loads(path.read_text()) if path.exists() else {}
    weeks = record.setdefault("gameweeks", {})
    for event in events:
        gw = event.get("id")
        if not event.get("data_checked") or str(gw) in weeks:
            continue
        eo_path = data_dir / "eo" / f"top1k-gw{gw}.json"
        live_path = data_dir / "event-live" / f"gw{gw}.json"
        if not eo_path.exists() or not live_path.exists():
            continue
        snap = json.loads(eo_path.read_text())
        avg = top1k_average(snap, json.loads(live_path.read_text()))
        if avg is None:
            continue
        weeks[str(gw)] = {"average": avg, "avgHit": snap.get("avgHit"), "n": snap.get("n"), "asOf": snap.get("asOf")}
        print(f"GW{gw}: top 1k average {avg} (n={snap.get('n')})")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(record, indent=2, sort_keys=True))
    return record


def main(fetch=fetch_event_live) -> int:
    bootstrap = cf.load_bootstrap()
    if bootstrap is None:
        print("No bootstrap-static snapshot yet — run scripts/snapshot.py first", file=sys.stderr)
        return 1

    elements_by_id = {el["id"]: el for el in bootstrap["elements"]}
    running = load_running()
    already = {e["gameweek"] for e in running["entries"]}
    residuals = load_residuals()
    residuals_already = set(residuals["gameweeksIncluded"])

    # A week scored before FPL's projection was frozen for it (the file was
    # filled in later from a pre-deadline snapshot) gets that one figure added;
    # its model and baseline figures stay as they were.
    for entry in running["entries"]:
        if "modelPoints" not in entry or "fplPoints" in entry:
            continue
        pred_path = DATA_DIR / "predictions" / f"gw{entry['gameweek']}.json"
        if not pred_path.exists():
            continue
        predictions = json.loads(pred_path.read_text())
        if not predictions.get("fpl"):
            continue
        try:
            live = fetch(entry["gameweek"])
        except urllib.error.URLError as exc:
            print(f"GW{entry['gameweek']}: live fetch failed ({exc!r}) — FPL figure skipped", file=sys.stderr)
            continue
        actuals = {
            el["id"]: (el.get("stats", {}) or {}).get("total_points", 0) for el in live.get("elements", [])
        }
        entry["fplPoints"] = fpl_points(predictions, elements_by_id, actuals)
        print(f"GW{entry['gameweek']}: FPL projection {entry['fplPoints']} (added)")

    for event in bootstrap.get("events", []):
        gw = event["id"]
        if gw in already or not event.get("data_checked"):
            continue

        pred_path = DATA_DIR / "predictions" / f"gw{gw}.json"
        if not pred_path.exists():
            running["entries"].append({"gameweek": gw, "status": "no_prediction"})
            print(f"GW{gw}: no stored prediction — recorded as no_prediction (AE4)")
            continue

        try:
            live = fetch(gw)
        except urllib.error.URLError as exc:
            print(f"GW{gw}: live fetch failed ({exc!r}) — skipping", file=sys.stderr)
            continue

        predictions = json.loads(pred_path.read_text())
        entry = score_gameweek(gw, predictions, elements_by_id, live)
        running["entries"].append(entry)
        print(
            f"GW{gw}: model {entry['modelPoints']}  baseline {entry['baselinePoints']}  "
            f"delta {entry['delta']}"
        )

        if gw not in residuals_already:
            gw_residuals = residuals_for_gameweek(predictions, elements_by_id, live)
            for pos, vals in gw_residuals.items():
                residuals["byPosition"][pos].extend(vals)
            residuals["gameweeksIncluded"].append(gw)
            residuals_already.add(gw)

    try:
        update_top1k_record(bootstrap.get("events", []))
    except (OSError, ValueError) as exc:  # a side record: never fail the scoring pass for it
        print(f"top 1k record skipped ({exc!r})", file=sys.stderr)

    running["entries"].sort(key=lambda e: e["gameweek"])
    running["summary"] = summarise(running["entries"])

    out_path = DATA_DIR / "record" / "running.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(running, indent=2, sort_keys=True))
    print(f"running record -> {out_path}: {running['summary']}")

    residuals["gameweeksIncluded"].sort()
    residuals_path = DATA_DIR / "record" / "residuals.json"
    residuals_path.parent.mkdir(parents=True, exist_ok=True)
    residuals_path.write_text(json.dumps(residuals, indent=2, sort_keys=True))
    print(f"residuals -> {residuals_path}: {len(residuals['gameweeksIncluded'])} gameweek(s)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
