"""Phase 05 Isolated Verification: Video Processing Reliability & Write Endpoints.

All tests use an isolated in-memory SQLite database, temporary directories, and
mocked worker subprocesses. Zero PostgreSQL/PostGIS writes and zero GPU inference.
"""
import io
import json
import subprocess
from pathlib import Path
from typing import Generator
from unittest.mock import MagicMock, patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select, text
from sqlalchemy.orm import sessionmaker, Session
from sqlalchemy.pool import StaticPool

from app.main import app
from app.core.config import settings
from app.db.session import get_db
from app.models.entities import Alert, Camera, TrafficEvent, VehicleObservation
from app.api.v1 import video_testing as vt


@pytest.fixture()
def isolated_env(tmp_path: Path, monkeypatch):
    """Provides an isolated :memory: SQLite DB and temporary upload/run/output dirs."""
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
            INSERT INTO cameras (id, name, latitude, longitude, status, fps)
            VALUES ('CAM_01', 'Test Cam 01', 11.0183, 76.9685, 'online', 30)
        """))

    TestSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    def override_get_db() -> Generator[Session, None, None]:
        db = TestSessionLocal()
        try:
            yield db
        finally:
            db.close()

    uploads_dir = tmp_path / "uploads"
    runs_dir = tmp_path / "runs"
    outputs_dir = tmp_path / "outputs"
    uploads_dir.mkdir(parents=True, exist_ok=True)
    runs_dir.mkdir(parents=True, exist_ok=True)
    outputs_dir.mkdir(parents=True, exist_ok=True)

    monkeypatch.setattr(vt, "UPLOADS_DIR", uploads_dir)
    monkeypatch.setattr(vt, "RUNS_DIR", runs_dir)
    monkeypatch.setattr(vt, "OUTPUTS_DIR", outputs_dir)
    monkeypatch.setattr(vt, "SessionLocal", TestSessionLocal)
    app.dependency_overrides[get_db] = override_get_db

    try:
        with TestClient(app) as client:
            yield {
                "client": client,
                "SessionLocal": TestSessionLocal,
                "uploads_dir": uploads_dir,
                "runs_dir": runs_dir,
                "outputs_dir": outputs_dir,
            }
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def _write_mock_worker_outputs(job_dir: Path, tracks: list, include_video: bool = True) -> None:
    job_dir.mkdir(parents=True, exist_ok=True)
    (job_dir / "unified_vehicle_tracks.json").write_text(
        json.dumps({"vehicle_tracks": tracks, "summary_statistics": {"total_vehicle_tracks": len(tracks)}}),
        encoding="utf-8",
    )
    if include_video:
        (job_dir / "annotated_video.mp4").write_bytes(b"\x00\x00\x00\x18ftypmp42")
    (job_dir / "job_state.json").write_text(
        json.dumps({
            "job_id": job_dir.name,
            "camera_id": "CAM_01",
            "status": "PROCESSING",
            "stage": "DATABASE_INGESTION",
            "progress_percent": 85,
            "metrics": {"vehicle_tracks": len(tracks)},
        }),
        encoding="utf-8",
    )


def test_single_ingestion_idempotent_retry_and_separate_jobs(isolated_env):
    """
    1. One job ingested once.
    2. Retrying ingestion for the same job creates no duplicates.
    3. A different job on the same camera with matching track_id=1 retains separate observations.
    """
    runs_dir = isolated_env["runs_dir"]
    SessionLocal = isolated_env["SessionLocal"]

    track_a = {
        "track_id": 1,
        "vehicle_class": "car",
        "plate_text": "TN38AB1234",
        "plate_status": "stable",
        "plate_confidence": 0.91,
        "observation_count": 10,
        "valid_observation_count": 5,
        "best_ocr_confidence": 0.91,
    }
    track_b = {
        "track_id": 1,
        "vehicle_class": "truck",
        "plate_text": "TN07CY2784",
        "plate_status": "stable",
        "plate_confidence": 0.88,
        "observation_count": 8,
        "valid_observation_count": 4,
        "best_ocr_confidence": 0.88,
    }

    job_a_dir = runs_dir / "VT-JOB-A"
    _write_mock_worker_outputs(job_a_dir, [track_a], include_video=True)

    fake_proc = MagicMock()
    fake_proc.returncode = 0
    fake_proc.communicate.return_value = ("", "")

    with patch.object(vt.subprocess, "Popen", return_value=fake_proc):
        vt._process_video_background_task("VT-JOB-A", "CAM_01", Path("in.mp4"), job_a_dir)

    state_a = json.loads((job_a_dir / "job_state.json").read_text(encoding="utf-8"))
    assert state_a["status"] == "COMPLETED"
    assert state_a["processing_status"] == "COMPLETED"
    assert state_a["output_status"] == "GENERATED"
    assert state_a["ingestion_status"] == "SUCCEEDED"
    assert state_a["metrics"]["db_ingested_observations"] == 1
    assert (job_a_dir / "ingest_receipt.json").exists()

    # Retry ingestion for the same job -> zero duplicates
    status_retry, count_retry, err_retry = vt._ingest_job_tracks("VT-JOB-A", "CAM_01", job_a_dir)
    assert status_retry == "SUCCEEDED"
    assert count_retry == 1
    assert err_retry is None

    with SessionLocal() as db:
        obs_after_retry = db.execute(select(VehicleObservation)).scalars().all()
        assert len(obs_after_retry) == 1

    # Different job on same camera with track_id=1 -> must create a second observation, not merge
    job_b_dir = runs_dir / "VT-JOB-B"
    _write_mock_worker_outputs(job_b_dir, [track_b], include_video=True)
    with patch.object(vt.subprocess, "Popen", return_value=fake_proc):
        vt._process_video_background_task("VT-JOB-B", "CAM_01", Path("in2.mp4"), job_b_dir)

    with SessionLocal() as db:
        all_obs = db.execute(select(VehicleObservation).order_by(VehicleObservation.id)).scalars().all()
        assert len(all_obs) == 2
        assert all_obs[0].plate_text == "TN38AB1234"
        assert all_obs[1].plate_text == "TN07CY2784"


def test_worker_failure_and_timeout_cleanup(isolated_env, monkeypatch):
    """Worker non-zero exit and TimeoutExpired both fail cleanly and terminate process tree."""
    runs_dir = isolated_env["runs_dir"]
    monkeypatch.setattr(settings, "VIDEO_PROCESSING_TIMEOUT_SECONDS", 45)

    # 1. Non-zero exit
    fail_dir = runs_dir / "VT-FAIL-1"
    fail_dir.mkdir(parents=True, exist_ok=True)
    bad_proc = MagicMock()
    bad_proc.returncode = 2
    bad_proc.communicate.return_value = ("", "boom")
    with patch.object(vt.subprocess, "Popen", return_value=bad_proc):
        vt._process_video_background_task("VT-FAIL-1", "CAM_01", Path("in.mp4"), fail_dir)

    fail_state = json.loads((fail_dir / "job_state.json").read_text(encoding="utf-8"))
    assert fail_state["status"] == "FAILED"
    assert fail_state["processing_status"] == "FAILED"
    assert fail_state["ingestion_status"] == "NOT_RUN"
    assert "boom" in fail_state["error"]

    # 2. Timeout -> must terminate process tree so no orphan survives
    to_dir = runs_dir / "VT-TIMEOUT-1"
    to_dir.mkdir(parents=True, exist_ok=True)
    timeout_proc = MagicMock()
    timeout_proc.pid = 999999
    timeout_proc.communicate.side_effect = subprocess.TimeoutExpired(cmd=["python"], timeout=45)

    with patch.object(vt.subprocess, "Popen", return_value=timeout_proc), \
         patch.object(vt, "_terminate_process_tree") as mock_kill:
        vt._process_video_background_task("VT-TIMEOUT-1", "CAM_01", Path("in.mp4"), to_dir)
        mock_kill.assert_called_once_with(timeout_proc)

    to_state = json.loads((to_dir / "job_state.json").read_text(encoding="utf-8"))
    assert to_state["status"] == "FAILED"
    assert to_state["processing_status"] == "FAILED"
    assert "45" in to_state["error"]


def test_ingestion_failure_and_missing_video_report_partial_success(isolated_env):
    """Ingestion failure or missing video after AI success produces PARTIAL_SUCCESS, preserving valid outputs."""
    runs_dir = isolated_env["runs_dir"]
    client = isolated_env["client"]

    # 1. Ingestion fails after successful AI + video generation
    job_ingest_err = runs_dir / "VT-PARTIAL-DB"
    _write_mock_worker_outputs(
        job_ingest_err,
        [{"track_id": 1, "vehicle_class": "car", "plate_text": "TN38AB1234", "plate_status": "stable"}],
        include_video=True,
    )
    ok_proc = MagicMock()
    ok_proc.returncode = 0
    ok_proc.communicate.return_value = ("", "")

    with patch.object(vt.subprocess, "Popen", return_value=ok_proc), \
         patch.object(vt, "ingest_tracks", side_effect=RuntimeError("DB write refused")):
        vt._process_video_background_task("VT-PARTIAL-DB", "CAM_01", Path("in.mp4"), job_ingest_err)

    s1 = json.loads((job_ingest_err / "job_state.json").read_text(encoding="utf-8"))
    assert s1["status"] == "PARTIAL_SUCCESS"
    assert s1["processing_status"] == "COMPLETED"
    assert s1["output_status"] == "GENERATED"
    assert s1["ingestion_status"] == "FAILED"
    assert "DB write refused" in s1["ingestion_error"]
    assert s1["video_relative_url"] == "/api/v1/video-testing/jobs/VT-PARTIAL-DB/video"
    assert not (job_ingest_err / "ingest_receipt.json").exists()

    # 2. Missing output video after AI processing
    job_no_vid = runs_dir / "VT-NO-VIDEO"
    _write_mock_worker_outputs(job_no_vid, [], include_video=False)
    with patch.object(vt.subprocess, "Popen", return_value=ok_proc):
        vt._process_video_background_task("VT-NO-VIDEO", "CAM_01", Path("in.mp4"), job_no_vid)

    s2 = json.loads((job_no_vid / "job_state.json").read_text(encoding="utf-8"))
    assert s2["status"] == "PARTIAL_SUCCESS"
    assert s2["output_status"] == "MISSING"
    assert s2["video_relative_url"] is None
    assert client.get("/api/v1/video-testing/jobs/VT-NO-VIDEO/video").status_code == 404


def test_write_endpoints_alerts_and_incidents(isolated_env):
    """POST /alerts and POST /traffic/events/incidents generate collision-free IDs (no .count() crash)."""
    client = isolated_env["client"]

    r1 = client.post("/api/v1/alerts", json={"alert_type": "Wrong Way", "severity": "High", "plate_text": "TN38AB1234"})
    r2 = client.post("/api/v1/alerts", json={"alert_type": "Over-speeding", "severity": "Medium", "plate_text": "TN07CY2784"})
    assert r1.status_code == 201
    assert r2.status_code == 201
    assert r1.json()["id"].startswith("ALT-")
    assert r2.json()["id"].startswith("ALT-")
    assert r1.json()["id"] != r2.json()["id"]

    dup_a = client.post("/api/v1/alerts", json={"id": r1.json()["id"], "alert_type": "Dup"})
    assert dup_a.status_code == 409

    i1 = client.post("/api/v1/traffic/events/incidents", json={"title": "Lane Block", "severity": "high"})
    i2 = client.post("/api/v1/traffic/events/incidents", json={"title": "Congestion", "severity": "medium"})
    assert i1.status_code == 201
    assert i2.status_code == 201
    assert i1.json()["id"].startswith("INC-")
    assert i2.json()["id"].startswith("INC-")
    assert i1.json()["id"] != i2.json()["id"]

    dup_i = client.post("/api/v1/traffic/events/incidents", json={"id": i1.json()["id"], "title": "Dup"})
    assert dup_i.status_code == 409


def test_file_handling_validation_and_path_traversal_guards(isolated_env, monkeypatch):
    """Validates extensions, empty/oversized uploads, missing files, and invalid/traversal IDs."""
    client = isolated_env["client"]
    uploads_dir = isolated_env["uploads_dir"]

    # Invalid job IDs / traversal attempts
    assert client.get("/api/v1/video-testing/jobs/..").status_code in (400, 404)
    assert client.get("/api/v1/video-testing/jobs/bad$id").status_code == 400
    assert client.get("/api/v1/video-testing/jobs/bad$id/video").status_code == 400
    assert client.get("/api/v1/video-testing/outputs/bad$stem/video").status_code == 400
    assert client.get("/api/v1/video-testing/jobs/VT-MISSING").status_code == 404

    # Empty upload rejected with 400 and cleaned up
    empty_resp = client.post(
        "/api/v1/video-testing/jobs",
        data={"camera_id": "CAM_01"},
        files={"file": ("empty.mp4", io.BytesIO(b""), "video/mp4")},
    )
    assert empty_resp.status_code == 400
    assert list(uploads_dir.iterdir()) == []

    # Unsupported extension -> 400
    bad_ext = client.post(
        "/api/v1/video-testing/jobs",
        data={"camera_id": "CAM_01"},
        files={"file": ("bad.exe", io.BytesIO(b"123"), "application/octet-stream")},
    )
    assert bad_ext.status_code == 400

    # Oversized upload -> 413 and cleaned up
    monkeypatch.setattr(settings, "VIDEO_MAX_FILE_SIZE_MB", 1)
    big_bytes = io.BytesIO(b"x" * (1024 * 1024 + 64))
    big_resp = client.post(
        "/api/v1/video-testing/jobs",
        data={"camera_id": "CAM_01"},
        files={"file": ("big.mp4", big_bytes, "video/mp4")},
    )
    assert big_resp.status_code == 413
    assert list(uploads_dir.iterdir()) == []

    # Valid upload -> 201 (mock background execution so no subprocess runs)
    with patch.object(vt, "_process_video_background_task") as mock_bg:
        ok_resp = client.post(
            "/api/v1/video-testing/jobs",
            data={"camera_id": "CAM_01"},
            files={"file": ("sample.mp4", io.BytesIO(b"\x00\x00\x00\x18ftypmp42"), "video/mp4")},
        )
        assert ok_resp.status_code == 201
        job_id = ok_resp.json()["job_id"]
        mock_bg.assert_called_once()
        status_resp = client.get(f"/api/v1/video-testing/jobs/{job_id}")
        assert status_resp.status_code == 200
        assert status_resp.json()["status"] == "QUEUED"
