"""Phase 06 Isolated Verification: DB Idempotency, Zero Auto-Seeding, Confidence & Provenance.

Uses an isolated :memory: SQLite database (with spatial function stubs) and
mocked DB failures. Zero writes to the existing application PostgreSQL database.
"""
from typing import Generator
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.main import app
from app.db.session import get_db
from app.models.entities import Alert, Camera, GlobalVehicle, TrafficEvent, VehicleObservation
from app.schemas.ai_contracts import VehicleTrackInput
from app.services.ingest_service import ingest_tracks
from app.api.v1 import analytics as analytics_router


def _build_isolated_sqlite_engine():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )

    @event.listens_for(engine, "connect")
    def _register_spatial_stubs(dbapi_conn, _connection_record):
        dbapi_conn.create_function("AsEWKB", 1, lambda _x: None)
        dbapi_conn.create_function("GeomFromEWKT", 1, lambda x: x)

    with engine.begin() as conn:
        conn.execute(text("""
            CREATE TABLE cameras (
                id VARCHAR(64) PRIMARY KEY,
                name VARCHAR(128) NOT NULL,
                latitude FLOAT NOT NULL,
                longitude FLOAT NOT NULL,
                location_geom TEXT,
                status VARCHAR(32) NOT NULL DEFAULT 'online',
                location_name VARCHAR(256),
                fps INTEGER NOT NULL DEFAULT 60,
                vehicle_count INTEGER NOT NULL DEFAULT 0,
                speed_avg VARCHAR(32),
                speed_limit_kmh FLOAT,
                road_name VARCHAR(128),
                last_detection VARCHAR(64),
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
            )
        """))
        conn.execute(text("""
            CREATE TABLE global_vehicles (
                global_vehicle_id VARCHAR(64) PRIMARY KEY,
                vehicle_class VARCHAR(64) NOT NULL,
                plate_text VARCHAR(32),
                match_confidence FLOAT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
            )
        """))
        conn.execute(text("""
            CREATE TABLE vehicle_observations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                job_id VARCHAR(64),
                camera_id VARCHAR(64) NOT NULL,
                track_id INTEGER NOT NULL,
                global_vehicle_id VARCHAR(64),
                vehicle_class VARCHAR(64) NOT NULL,
                plate_text VARCHAR(32),
                plate_status VARCHAR(32) NOT NULL DEFAULT 'unknown',
                plate_confidence FLOAT,
                observation_count INTEGER NOT NULL DEFAULT 0,
                valid_observation_count INTEGER NOT NULL DEFAULT 0,
                best_ocr_confidence FLOAT,
                last_bbox JSON,
                detector_confidence FLOAT,
                first_seen_frame INTEGER,
                last_seen_frame INTEGER,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
            )
        """))
        conn.execute(text("""
            CREATE UNIQUE INDEX uq_obs_job_camera_track
            ON vehicle_observations (job_id, camera_id, track_id)
            WHERE job_id IS NOT NULL
        """))
        conn.execute(text("""
            CREATE TABLE license_plates (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                plate_text VARCHAR(32) UNIQUE NOT NULL,
                plate_status VARCHAR(32) NOT NULL DEFAULT 'unknown',
                confidence FLOAT,
                vehicle_class VARCHAR(64),
                last_camera_id VARCHAR(64),
                last_seen_timestamp TIMESTAMP,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
            )
        """))
        conn.execute(text("""
            CREATE TABLE alerts (
                id VARCHAR(64) PRIMARY KEY,
                alert_type VARCHAR(64) NOT NULL,
                severity VARCHAR(32) NOT NULL DEFAULT 'Medium',
                message VARCHAR(512),
                camera_id VARCHAR(64),
                global_vehicle_id VARCHAR(64),
                plate_text VARCHAR(32),
                location_text VARCHAR(256),
                timestamp_text VARCHAR(64),
                status VARCHAR(32) NOT NULL DEFAULT 'Pending Review',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
            )
        """))
        conn.execute(text("""
            CREATE TABLE traffic_events (
                id VARCHAR(64) PRIMARY KEY,
                event_type VARCHAR(64) NOT NULL,
                title VARCHAR(128) NOT NULL,
                severity VARCHAR(32) NOT NULL DEFAULT 'medium',
                camera_id VARCHAR(64),
                corridor VARCHAR(128),
                location_geom TEXT,
                latitude FLOAT,
                longitude FLOAT,
                description VARCHAR(512),
                timestamp_text VARCHAR(64),
                status VARCHAR(32) NOT NULL DEFAULT 'active',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
            )
        """))
        conn.execute(text("""
            CREATE TABLE vehicle_trajectories (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                global_vehicle_id VARCHAR(64) NOT NULL,
                vehicle_class VARCHAR(64) NOT NULL,
                plate_text VARCHAR(32),
                camera_sequence JSON NOT NULL,
                total_distance_meters FLOAT NOT NULL DEFAULT 0.0,
                total_travel_time_seconds FLOAT NOT NULL DEFAULT 0.0,
                average_speed_kmh FLOAT NOT NULL DEFAULT 0.0,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
            )
        """))
        conn.execute(text("""
            CREATE TABLE trajectory_segments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                trajectory_id INTEGER NOT NULL,
                from_camera VARCHAR(64) NOT NULL,
                to_camera VARCHAR(64) NOT NULL,
                from_timestamp VARCHAR(64),
                to_timestamp VARCHAR(64),
                distance_meters FLOAT NOT NULL DEFAULT 0.0,
                cumulative_distance_meters FLOAT NOT NULL DEFAULT 0.0,
                travel_time_seconds FLOAT NOT NULL DEFAULT 0.0,
                average_speed_kmh FLOAT NOT NULL DEFAULT 0.0,
                speed_limit_kmh FLOAT NOT NULL DEFAULT 0.0,
                minimum_feasible_time_seconds FLOAT NOT NULL DEFAULT 0.0,
                travel_time_feasible BOOLEAN NOT NULL DEFAULT 1,
                bearing_degrees FLOAT NOT NULL DEFAULT 0.0,
                direction VARCHAR(32),
                match_score FLOAT,
                reid_similarity FLOAT,
                available_evidence JSON,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
            )
        """))
        conn.execute(text("""
            CREATE TABLE camera_transitions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                from_camera VARCHAR(64) NOT NULL,
                to_camera VARCHAR(64) NOT NULL,
                transition_count INTEGER NOT NULL DEFAULT 1,
                avg_duration_seconds FLOAT NOT NULL DEFAULT 0.0,
                distance_meters FLOAT NOT NULL DEFAULT 0.0,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
            )
        """))
        conn.execute(text("""
            CREATE TABLE cross_camera_matches (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                camera_a VARCHAR(64) NOT NULL,
                track_a INTEGER NOT NULL,
                camera_b VARCHAR(64) NOT NULL,
                track_b INTEGER NOT NULL,
                global_vehicle_id VARCHAR(64),
                reid_similarity FLOAT NOT NULL,
                plate_match BOOLEAN NOT NULL DEFAULT 0,
                class_match BOOLEAN NOT NULL DEFAULT 0,
                available_evidence JSON,
                match_score FLOAT NOT NULL,
                threshold FLOAT NOT NULL,
                matched BOOLEAN NOT NULL DEFAULT 0,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
            )
        """))
        conn.execute(text("""
            CREATE TABLE route_predictions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                global_vehicle_id VARCHAR(64) NOT NULL,
                current_camera VARCHAR(64) NOT NULL,
                vehicle_class VARCHAR(64) NOT NULL,
                prediction_available BOOLEAN NOT NULL DEFAULT 0,
                predictions JSON NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
            )
        """))
    return engine


@pytest.fixture()
def iso_db():
    engine = _build_isolated_sqlite_engine()
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    def override_get_db() -> Generator[Session, None, None]:
        db = SessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    try:
        with TestClient(app) as client:
            yield client, SessionLocal
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_durable_db_idempotency_crash_recovery_and_cross_job_isolation(iso_db):
    """
    - Legacy job_id=NULL row preserved.
    - Same job ingested twice without any receipt file creates zero duplicates.
    - Different jobs with same camera_id and track_id=1 stay distinct.
    """
    _, SessionLocal = iso_db
    t1 = VehicleTrackInput(track_id=1, vehicle_class="car", plate_text="TN38AB1234", plate_status="stable", plate_confidence=0.91)
    t2 = VehicleTrackInput(track_id=1, vehicle_class="truck", plate_text="TN07CY2784", plate_status="stable", plate_confidence=0.88)

    with SessionLocal() as db:
        # Legacy NULL-job row
        db.add(Camera(id="CAM_01", name="Cam 1", latitude=11.01, longitude=76.96, status="online", fps=30))
        db.add(VehicleObservation(job_id=None, camera_id="CAM_01", track_id=1, vehicle_class="bus"))
        db.commit()

        # Crash-after-commit retry simulation: call ingest_tracks twice for VT-A (no receipt file)
        ingest_tracks(db, "CAM_01", [t1], commit=True, job_id="VT-A")
        ingest_tracks(db, "CAM_01", [t1], commit=True, job_id="VT-A")

        # Separate job VT-B with same track_id=1
        ingest_tracks(db, "CAM_01", [t2], commit=True, job_id="VT-B")

        rows = db.execute(select(VehicleObservation).order_by(VehicleObservation.id)).scalars().all()
        assert len(rows) == 3
        assert [(r.job_id, r.track_id, r.vehicle_class) for r in rows] == [
            (None, 1, "bus"),
            ("VT-A", 1, "car"),
            ("VT-B", 1, "truck"),
        ]


def test_concurrent_duplicate_ingestion_recovers_via_unique_constraint(iso_db):
    """Simulates a race where two sessions insert the same (job_id, camera_id, track_id)."""
    _, SessionLocal = iso_db
    t1 = VehicleTrackInput(track_id=7, vehicle_class="car", plate_text="TN38XY9999", plate_status="stable", plate_confidence=0.90)

    with SessionLocal() as db1, SessionLocal() as db2:
        db1.add(Camera(id="CAM_01", name="Cam 1", latitude=11.01, longitude=76.96, status="online", fps=30))
        db1.commit()

        # db1 commits first
        ingest_tracks(db1, "CAM_01", [t1], commit=True, job_id="VT-RACE")

        # db2 simulates stale read returning None before db1 committed -> hits IntegrityError on insert
        orig_execute = db2.execute
        stale_done = {"done": False}

        class _EmptyResult:
            def scalars(self):
                return self
            def first(self):
                return None

        def stale_once_execute(stmt, *args, **kwargs):
            if not stale_done["done"] and "vehicle_observations" in str(stmt):
                stale_done["done"] = True
                return _EmptyResult()
            return orig_execute(stmt, *args, **kwargs)

        with patch.object(db2, "execute", side_effect=stale_once_execute):
            count = ingest_tracks(db2, "CAM_01", [t1], commit=True, job_id="VT-RACE")
        assert count == 1

        rows = db1.execute(select(VehicleObservation).where(VehicleObservation.job_id == "VT-RACE")).scalars().all()
        assert len(rows) == 1


def test_get_requests_produce_zero_db_writes(iso_db):
    """GET /cameras, /alerts, and /traffic/events must not auto-seed records into empty tables."""
    client, SessionLocal = iso_db
    assert client.get("/api/v1/cameras").json() == []
    assert client.get("/api/v1/alerts").json() == []
    ev = client.get("/api/v1/traffic/events").json()
    assert ev["zones"] == [] and ev["incidents"] == []

    with SessionLocal() as db:
        assert db.execute(select(Camera)).scalars().all() == []
        assert db.execute(select(Alert)).scalars().all() == []
        assert db.execute(select(TrafficEvent)).scalars().all() == []


def test_database_failure_returns_503_not_fake_fixtures():
    """All core GET endpoints must return HTTP 503 on DB error instead of fake vehicles/cameras."""
    class _BrokenSession:
        def execute(self, *_a, **_kw):
            raise RuntimeError("DB connection lost")
        def scalar(self, *_a, **_kw):
            raise RuntimeError("DB connection lost")
        def get(self, *_a, **_kw):
            raise RuntimeError("DB connection lost")

    def broken_db():
        yield _BrokenSession()

    app.dependency_overrides[get_db] = broken_db
    try:
        with TestClient(app) as client:
            for path in [
                "/api/v1/cameras",
                "/api/v1/vehicles",
                "/api/v1/vehicles/TN07CY2784/trajectory",
                "/api/v1/alerts",
                "/api/v1/traffic/events",
                "/api/v1/plates/captures",
                "/api/v1/analytics/summary",
            ]:
                resp = client.get(path)
                assert resp.status_code == 503, f"Expected 503 on {path}, got {resp.status_code}"
    finally:
        app.dependency_overrides.clear()


def test_ambiguous_legacy_confidence_and_analytics_provenance(iso_db):
    """
    - Legacy mixed plate confidences return explicit unverified scale (never guessing /100).
    - Real DB analytics take priority over simulated JSON; simulated JSON is explicitly flagged.
    """
    client, SessionLocal = iso_db
    with SessionLocal() as db:
        db.add(Camera(id="CAM_01", name="Cam 1", latitude=11.01, longitude=76.96, status="online", fps=30))
        db.add(GlobalVehicle(global_vehicle_id="GV-TN38AB1234", vehicle_class="car", plate_text="TN38AB1234", match_confidence=0.91))
        db.add(VehicleObservation(
            job_id="VT-1", camera_id="CAM_01", track_id=1, global_vehicle_id="GV-TN38AB1234",
            vehicle_class="car", plate_text="TN38AB1234", plate_status="stable", best_ocr_confidence=98.5,
        ))
        db.commit()

    captures = client.get("/api/v1/plates/captures").json()
    assert len(captures) == 1
    assert captures[0]["status"] == "Tentative"
    assert captures[0]["ocr_confidence"] is None
    assert captures[0]["raw_confidence"] == 98.5
    assert captures[0]["confidence_scale"] == "unverified"

    summary = client.get("/api/v1/analytics/summary").json()
    assert summary["storage_source"] == "database"
    assert summary["data_origin"] == "unknown"
    assert summary["is_simulated"] is None
    assert summary["total_observations"] == 1
    assert summary["vehicle_class_statistics"] == {"car": 1}

    # When DB is empty and simulated disk checkpoint exists, provenance is explicitly simulated
    with SessionLocal() as db:
        db.execute(text("DELETE FROM vehicle_observations"))
        db.execute(text("DELETE FROM global_vehicles"))
        db.commit()

    analytics_router._analytics_cache.clear()
    sim_summary = client.get("/api/v1/analytics/summary").json()
    if sim_summary.get("total_observations", 0) > 0:
        assert sim_summary["provenance"] == "simulated"
        assert sim_summary["is_simulated"] is True

