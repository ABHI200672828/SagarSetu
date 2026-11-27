"""
SAGAR SETU — Cargo Optimisation Engine (Local Python / OR-Tools CP-SAT)
Uses Google OR-Tools CP-SAT solver when available, with an exact branch-and-bound fallback.
"""
from __future__ import annotations
from typing import Any, Dict, List, Tuple

try:
    from ortools.sat.python import cp_model  # type: ignore
    HAS_ORTOOLS = True
except ImportError:
    HAS_ORTOOLS = False


def evaluate_eligibility(
    cargo: Dict[str, Any],
    voyage: Dict[str, Any],
    vessel: Dict[str, Any],
    ports_by_name: Dict[str, Dict[str, Any]],
    leg: str = "outbound",
) -> Tuple[bool, List[str]]:
    reasons: List[str] = []
    leg_origin = voyage["originPort"] if leg == "outbound" else voyage["destinationPort"]
    leg_dest = voyage["destinationPort"] if leg == "outbound" else voyage["originPort"]
    leg_dep = voyage["departureDate"] if leg == "outbound" else voyage["returnDepartureDate"]
    leg_arr = voyage["arrivalDate"] if leg == "outbound" else voyage["returnArrivalDate"]

    if cargo.get("status") != "Registered":
        reasons.append(f"Cargo status is '{cargo.get('status')}'")
    if cargo.get("isHazardous"):
        reasons.append("Hazardous cargo requires specialist review in Version 1")
    if cargo["originPort"] != leg_origin or cargo["destinationPort"] != leg_dest:
        reasons.append(f"Route mismatch: requires {cargo['originPort']} -> {cargo['destinationPort']}")
    if cargo["commodityType"] not in vessel.get("supportedCargoTypes", []):
        reasons.append(f"Vessel does not carry '{cargo['commodityType']}'")
    if cargo.get("temperatureReq", "Ambient") != "Ambient" and not vessel.get("refrigerated", False):
        reasons.append("Requires refrigerated vessel capacity")
    if cargo["readyDate"] > leg_dep:
        reasons.append(f"Cargo ready date ({cargo['readyDate']}) is after departure ({leg_dep})")
    if leg_arr > cargo["deliveryDeadline"]:
        reasons.append(f"Voyage arrival ({leg_arr}) misses deadline ({cargo['deliveryDeadline']})")

    for port_label, port_name in [("Origin", leg_origin), ("Destination", leg_dest)]:
        port = ports_by_name.get(port_name)
        if not port:
            reasons.append(f"{port_label} port '{port_name}' not found")
            continue
        if port.get("operationalStatus") == "Closed":
            reasons.append(f"{port_label} port {port_name} is closed")
        if port.get("loadingReadiness") == "Halted":
            reasons.append(f"Operations halted at {port_name}")
        if port.get("berthsAvailable", 0) <= 0:
            reasons.append(f"No berths available at {port_name}")
        if cargo["commodityType"] not in port.get("supportedCategories", []):
            reasons.append(f"{port_name} does not support '{cargo['commodityType']}'")

    return len(reasons) == 0, reasons


def solve_knapsack(
    candidates: List[Dict[str, Any]], max_weight: float, max_volume: float
) -> List[Dict[str, Any]]:
    if not candidates or max_weight <= 0 or max_volume <= 0:
        return []

    if HAS_ORTOOLS:
        model = cp_model.CpModel()
        scale = 100
        x = [model.NewBoolVar(f"x_{i}") for i in range(len(candidates))]
        model.Add(
            sum(int(round(c["weightTonnes"] * scale)) * x[i] for i, c in enumerate(candidates))
            <= int(round(max_weight * scale))
        )
        model.Add(
            sum(int(round(c["volumeM3"] * scale)) * x[i] for i, c in enumerate(candidates))
            <= int(round(max_volume * scale))
        )
        model.Maximize(
            sum(int(round(c["weightTonnes"] * scale)) * x[i] for i, c in enumerate(candidates))
        )
        solver = cp_model.CpSolver()
        solver.parameters.max_time_in_seconds = 2.0
        status = solver.Solve(model)
        if status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            return [c for i, c in enumerate(candidates) if solver.BooleanValue(x[i])]

    # Exact branch-and-bound fallback
    sorted_items = sorted(candidates, key=lambda c: (-c["weightTonnes"], c["deliveryDeadline"]))
    best_weight = 0.0
    best_subset: List[Dict[str, Any]] = []

    def dfs(idx: int, cur_w: float, cur_v: float, chosen: List[Dict[str, Any]]) -> None:
        nonlocal best_weight, best_subset
        if cur_w > best_weight:
            best_weight = cur_w
            best_subset = list(chosen)
        if idx >= len(sorted_items):
            return
        item = sorted_items[idx]
        if cur_w + item["weightTonnes"] <= max_weight and cur_v + item["volumeM3"] <= max_volume:
            chosen.append(item)
            dfs(idx + 1, cur_w + item["weightTonnes"], cur_v + item["volumeM3"], chosen)
            chosen.pop()
        dfs(idx + 1, cur_w, cur_v, chosen)

    dfs(0, 0.0, 0.0, [])
    return best_subset
