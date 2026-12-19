"""Phase 08 targeted tests: SQL pagination/filtering, N+1 non-regression, matches/predictions, and DB time-series."""
import sys
from datetime import datetime, timezone
from pathlib import Path

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import event
from sqlalchemy.orm import sessionmaker

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.main import app
from app.db.session import get_db
from app.models.entities import (
    Camera,
    CrossCameraMatch,
    GlobalVehicle,
    RoutePrediction,
    VehicleObservation,
)
from tests.test_phase06_data_consistency import _build_isolated_sqlite_engine


@pytest.fixture()
def phase08_client():
    engine = _build_isolated_sqlite_engine()
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    with SessionLocal() as db:
        db.add_all([
            Camera(id="CAM-001", name="Cam 1", latitude=11.0168, longitude=76.9558, status="online"),
            Camera(id="CAM-002", name="Cam 2", latitude=11.0200, longitude=76.9600, status="online"),
        ])
        db.add_all([
            GlobalVehicle(
                global_vehicle_id="GV-001",
                vehicle_class="car",
                plate_text="TN38AB1234",
                match_confidence=0.91,
            ),
            GlobalVehicle(
                global_vehicle_id="GV-002",
                vehicle_class="bus",
                plate_text="TN38CD5678",
                match_confidence=0.84,
            ),
            GlobalVehicle(
                global_vehicle_id="GV-003",
                vehicle_class="car",
                plate_text=None,
                match_confidence=None,
            ),
        ])
        db.add_all([
            VehicleObservation(
                job_id="JOB-1",
                camera_id="CAM-001",
                track_id=10,
                global_vehicle_id="GV-001",
                vehicle_class="car",
                plate_text="TN38AB1234",
                plate_status="stable",
                best_ocr_confidence=0.92,
                created_at=datetime(2026, 10, 14, 9, 15, 0, tzinfo=timezone.utc),
            ),
            VehicleObservation(
                job_id="JOB-2",
                camera_id="CAM-002",
                track_id=20,
                global_vehicle_id="GV-001",
                vehicle_class="car",
                plate_text="TN38AB1234",
                plate_status="stable",
                best_ocr_confidence=0.89,
                created_at=datetime(2026, 10, 14, 10, 15, 0, tzinfo=timezone.utc),
            ),
            VehicleObservation(
                job_id="JOB-1",
                camera_id="CAM-001",
                track_id=11,
                global_vehicle_id="GV-002",
                vehicle_class="bus",
                plate_text="TN38CD5678",
                plate_status="needs_review",
                best_ocr_confidence=0.61,
                created_at=datetime(2026, 10, 15, 11, 0, 0, tzinfo=timezone.utc),
            ),
            VehicleObservation(
                job_id="JOB-2",
                camera_id="CAM-002",
                track_id=22,
                global_vehicle_id="GV-003",
                vehicle_class="car",
                plate_text=None,
                plate_status="unknown",
                created_at=datetime(2026, 10, 15, 11, 30, 0, tzinfo=timezone.utc),
            ),
        ])
        db.add(
            CrossCameraMatch(
                camera_a="CAM-001",
                track_a=10,
                camera_b="CAM-002",
                track_b=20,
                global_vehicle_id=None,  # Legacy-style NULL link matched via (camera, track)
                reid_similarity=0.88,
                plate_match=True,
                class_match=True,
                available_evidence=["reid", "plate"],
                match_score=0.91,
                threshold=0.62,
                matched=True,
            )
        )
        db.add(
            RoutePrediction(
                global_vehicle_id="GV-001",
                current_camera="CAM-002",
                vehicle_class="car",
                prediction_available=True,
                predictions=[{"camera_id": "CAM-003", "probability": 0.75}],
            )
        )
        db.commit()

    def _override_get_db():
        with SessionLocal() as session:
            yield session

    app.dependency_overrides[get_db] = _override_get_db
    try:
        yield TestClient(app), engine
    finally:
        app.dependency_overrides.clear()


def test_vehicles_pagination_filters_and_constant_queries(phase08_client):
    client, engine = phase08_client

    # Backward-compatible list response
    res_list = client.get("/api/v1/vehicles")
    assert res_list.status_code == 200
    assert res_list.headers.get("X-Total-Count") == "3"
    assert len(res_list.json()) == 3

    # include_meta + pagination + filters
    res_meta = client.get("/api/v1/vehicles?include_meta=true&vehicle_class=car&camera_id=CAM-001&limit=1&skip=0")
    assert res_meta.status_code == 200
    body = res_meta.json()
    assert body["total"] == 1
    assert len(body["items"]) == 1
    assert body["items"][0]["global_vehicle_id"] == "GV-001"

    # Normalized plate search
    res_search = client.get("/api/v1/vehicles?include_meta=true&search=TN-38-CD-5678")
    assert res_search.status_code == 200
    assert res_search.json()["total"] == 1
    assert res_search.json()["items"][0]["global_vehicle_id"] == "GV-002"

    # Date filter
    res_date = client.get("/api/v1/vehicles?include_meta=true&date_from=2026-10-15&date_to=2026-10-15")
    assert res_date.status_code == 200
    assert res_date.json()["total"] == 2

    # N+1 non-regression: constant query count <= 4 regardless of row count
    queries = []

    def _count_sql(_conn, _cursor, statement, _params, _context, _executemany):
        queries.append(statement)

    event.listen(engine, "before_cursor_execute", _count_sql)
    try:
        res_q = client.get("/api/v1/vehicles?include_meta=true&limit=50")
        assert res_q.status_code == 200
    finally:
        event.remove(engine, "before_cursor_execute", _count_sql)

    assert len(queries) <= 4, f"Expected <=4 SQL queries, observed {len(queries)}: {queries}"


def test_plates_captures_sql_filters_and_pagination(phase08_client):
    client, _ = phase08_client

    res = client.get("/api/v1/plates/captures?include_meta=true&limit=2&skip=0")
    assert res.status_code == 200
    assert res.headers.get("X-Total-Count") == "3"
    body = res.json()
    assert body["total"] == 3
    assert len(body["items"]) == 2

    # Filter by status=review
    res_rev = client.get("/api/v1/plates/captures?include_meta=true&status=review")
    assert res_rev.status_code == 200
    assert res_rev.json()["total"] == 1
    assert res_rev.json()["items"][0]["plate"] == "TN38CD5678"

    # Filter with no match returns 0, never falls back to LicensePlate
    res_none = client.get("/api/v1/plates/captures?include_meta=true&camera_id=CAM-999")
    assert res_none.status_code == 200
    assert res_none.json()["total"] == 0
    assert res_none.json()["items"] == []


def test_vehicle_matches_and_predictions_endpoints(phase08_client):
    client, _ = phase08_client

    # Matches resolved via (camera_id, track_id) even when global_vehicle_id IS NULL
    res_m = client.get("/api/v1/vehicles/GV-001/matches")
    assert res_m.status_code == 200
    m_body = res_m.json()
    assert len(m_body["matches"]) == 1
    assert m_body["matches"][0]["camera_a"] == "CAM-001"
    assert m_body["matches"][0]["camera_b"] == "CAM-002"
    assert m_body["matches"][0]["reid_similarity"] == pytest.approx(0.88)
    assert m_body["matches"][0]["matched"] is True

    # Predictions for GV-001 (present) vs GV-002 (absent, never fabricated)
    res_p1 = client.get("/api/v1/vehicles/TN38AB1234/predictions")
    assert res_p1.status_code == 200
    p1 = res_p1.json()
    assert p1["prediction_available"] is True
    assert p1["current_camera"] == "CAM-002"
    assert p1["predictions"][0]["camera_id"] == "CAM-003"

    res_p2 = client.get("/api/v1/vehicles/GV-002/predictions")
    assert res_p2.status_code == 200
    assert res_p2.json()["prediction_available"] is False
    assert res_p2.json()["predictions"] == []

    assert client.get("/api/v1/vehicles/DOES-NOT-EXIST/matches").status_code == 404
    assert client.get("/api/v1/vehicles/DOES-NOT-EXIST/predictions").status_code == 404


def test_analytics_summary_time_series_and_filters(phase08_client):
    client, _ = phase08_client

    res = client.get("/api/v1/analytics/summary")
    assert res.status_code == 200
    body = res.json()
    assert body["storage_source"] == "database"
    assert body["total_global_vehicles"] == 3
    assert body["total_observations"] == 4
    ts = body["time_series_statistics"]
    assert len(ts) == 3  # 3 distinct hour buckets: 2026-10-14 09:00, 10:00, and 2026-10-15 11:00
    assert sum(b["total_observations"] for b in ts) == 4
    for bucket in ts:
        assert "unique_global_vehicles" in bucket
        assert bucket["total_observations"] >= bucket["unique_global_vehicles"]

    # Camera + date filter
    res_cam = client.get("/api/v1/analytics/summary?camera_id=CAM-001&date_from=2026-10-14&date_to=2026-10-14")
    assert res_cam.status_code == 200
    c_body = res_cam.json()
    assert c_body["total_observations"] == 1
    assert c_body["total_global_vehicles"] == 1
    assert len(c_body["time_series_statistics"]) == 1

    # Invalid ISO date -> 400
    assert client.get("/api/v1/analytics/summary?date_from=not-a-date").status_code == 400
