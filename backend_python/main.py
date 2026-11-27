"""
SAGAR SETU — Local Development FastAPI + SQLite Server
Run locally with: uvicorn backend_python.main:app --reload --port 8000
"""
from __future__ import annotations
import hashlib
import hmac
import json
import os
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Generator, Optional

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from .optimizer import evaluate_eligibility, solve_knapsack

DB_PATH = os.environ.get("SAGAR_SETU_DB", "data/sagar_setu_local.db")
os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
SECRET_KEY = os.environ.get("SESSION_SECRET") or secrets.token_hex(32)

app = FastAPI(title="SAGAR SETU Local FastAPI Backend", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@contextmanager
def get_conn() -> Generator[sqlite3.Connection, None, None]:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    with get_conn() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS ports (
                id TEXT PRIMARY KEY, name TEXT UNIQUE, code TEXT, state TEXT,
                operational_status TEXT, supported_categories TEXT, handling_equipment TEXT,
                berths_available INTEGER, total_berths INTEGER, loading_readiness TEXT, updated_at TEXT
            );
            CREATE TABLE IF NOT EXISTS cargo (
                id TEXT PRIMARY KEY, owner_id TEXT, owner_name TEXT, cargo_name TEXT,
                commodity_type TEXT, weight_tonnes REAL, volume_m3 REAL,
                origin_port TEXT, destination_port TEXT, ready_date TEXT, delivery_deadline TEXT,
                temperature_req TEXT, is_hazardous INTEGER, special_handling TEXT, status TEXT, created_at TEXT
            );
            CREATE TABLE IF NOT EXISTS vessels (
                id TEXT PRIMARY KEY, operator_id TEXT, operator_name TEXT, vessel_name TEXT,
                vessel_type TEXT, capacity_tonnes REAL, capacity_volume_m3 REAL,
                supported_cargo_types TEXT, refrigerated INTEGER, handling_capabilities TEXT,
                home_port TEXT, availability_status TEXT, created_at TEXT
            );
            CREATE TABLE IF NOT EXISTS voyages (
                id TEXT PRIMARY KEY, vessel_id TEXT, vessel_name TEXT, operator_id TEXT,
                origin_port TEXT, destination_port TEXT, departure_date TEXT, arrival_date TEXT,
                return_departure_date TEXT, return_arrival_date TEXT,
                available_capacity_tonnes REAL, available_volume_m3 REAL,
                allocated_tonnes REAL DEFAULT 0, allocated_volume_m3 REAL DEFAULT 0,
                return_allocated_tonnes REAL DEFAULT 0, return_allocated_volume_m3 REAL DEFAULT 0,
                status TEXT, created_at TEXT
            );
            """
        )


init_db()


class OptimizeResponse(BaseModel):
    voyageId: str
    outboundTonnes: float
    outboundUtilizationPct: float
    returnTonnes: float
    returnUtilizationPct: float
    roundTripUtilizationPct: float


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok", "engine": "fastapi-sqlite-ortools"}


@app.post("/api/voyages/{voyage_id}/optimize", response_model=OptimizeResponse)
def optimize_voyage(voyage_id: str) -> OptimizeResponse:
    with get_conn() as conn:
        voyage_row = conn.execute("SELECT * FROM voyages WHERE id = ?", (voyage_id,)).fetchone()
        if not voyage_row:
            raise HTTPException(status_code=404, detail="Voyage not found")
        voyage = dict(voyage_row)
        vessel_row = conn.execute("SELECT * FROM vessels WHERE id = ?", (voyage["vesselId"] if "vesselId" in voyage else voyage["vessel_id"],)).fetchone()
        if not vessel_row:
            raise HTTPException(status_code=404, detail="Vessel not found")
        vessel = {
            "id": vessel_row["id"],
            "refrigerated": bool(vessel_row["refrigerated"]),
            "supportedCargoTypes": json.loads(vessel_row["supported_cargo_types"]),
        }
        ports = {
            r["name"]: {
                "name": r["name"],
                "operationalStatus": r["operational_status"],
                "loadingReadiness": r["loading_readiness"],
                "berthsAvailable": r["berths_available"],
                "supportedCategories": json.loads(r["supported_categories"]),
            }
            for r in conn.execute("SELECT * FROM ports").fetchall()
        }
        cargo_rows = [
            {
                "id": r["id"],
                "cargoName": r["cargo_name"],
                "commodityType": r["commodity_type"],
                "weightTonnes": float(r["weight_tonnes"]),
                "volumeM3": float(r["volume_m3"]),
                "originPort": r["origin_port"],
                "destinationPort": r["destination_port"],
                "readyDate": r["ready_date"],
                "deliveryDeadline": r["delivery_deadline"],
                "temperatureReq": r["temperature_req"],
                "isHazardous": bool(r["is_hazardous"]),
                "status": r["status"],
            }
            for r in conn.execute("SELECT * FROM cargo").fetchall()
        ]

    v_dict = {
        "originPort": voyage["origin_port"],
        "destinationPort": voyage["destination_port"],
        "departureDate": voyage["departure_date"],
        "arrivalDate": voyage["arrival_date"],
        "returnDepartureDate": voyage["return_departure_date"],
        "returnArrivalDate": voyage["return_arrival_date"],
    }

    out_eligible = [
        c for c in cargo_rows if evaluate_eligibility(c, v_dict, vessel, ports, "outbound")[0]
    ]
    ret_eligible = [
        c for c in cargo_rows if evaluate_eligibility(c, v_dict, vessel, ports, "return")[0]
    ]

    cap_t = float(voyage["available_capacity_tonnes"])
    cap_v = float(voyage["available_volume_m3"])
    out_sel = solve_knapsack(out_eligible, cap_t, cap_v)
    ret_sel = solve_knapsack(ret_eligible, cap_t, cap_v)

    out_t = round(sum(c["weightTonnes"] for c in out_sel), 2)
    ret_t = round(sum(c["weightTonnes"] for c in ret_sel), 2)
    return OptimizeResponse(
        voyageId=voyage_id,
        outboundTonnes=out_t,
        outboundUtilizationPct=round((out_t / cap_t) * 100, 2) if cap_t else 0.0,
        returnTonnes=ret_t,
        returnUtilizationPct=round((ret_t / cap_t) * 100, 2) if cap_t else 0.0,
        roundTripUtilizationPct=round(((out_t + ret_t) / (2 * cap_t)) * 100, 2) if cap_t else 0.0,
    )
