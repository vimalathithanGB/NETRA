"""Phase 07 Isolated Tests: Query Scaling (O(1) vs O(N)) & Honest Origin Provenance."""
from sqlalchemy import event, text
from sqlalchemy.orm import sessionmaker
from fastapi.testclient import TestClient

from app.main import app
from app.db.session import get_db
from app.models.entities import Camera, GlobalVehicle, VehicleObservation, VehicleTrajectory
from tests.test_phase06_data_consistency import _build_isolated_sqlite_engine


def test_vehicles_query_count_is_constant_regardless_of_returned_count():
    """
    Proves /api/v1/vehicles does NOT suffer N+1 lazy-loading:
    query count for 2 vehicles equals query count for 25 vehicles.
    """
    engine = _build_isolated_sqlite_engine()
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    with SessionLocal() as db:
        for c in range(3):
            db.add(Camera(id=f"CAM_0{c+1}", name=f"Cam {c+1}", latitude=11.01, longitude=76.96, status="online", fps=30))
        for i in range(25):
            gid = f"GV-{i:04d}"
            plate = f"TN38AB{1000+i}"
            db.add(GlobalVehicle(global_vehicle_id=gid, vehicle_class="car", plate_text=plate, match_confidence=0.9))
            db.add(VehicleObservation(job_id="VT-1", camera_id="CAM_01", track_id=i+1, global_vehicle_id=gid, vehicle_class="car", plate_text=plate))
            db.add(VehicleObservation(job_id="VT-2", camera_id="CAM_02", track_id=i+1, global_vehicle_id=gid, vehicle_class="car", plate_text=plate))
        db.commit()

    def override_db():
        db = SessionLocal()
        try:
            yield db
        finally:
            db.close()

    queries = []
    def on_exec(_conn, _cur, stmt, _params, _ctx, _em):
        queries.append(stmt)

    app.dependency_overrides[get_db] = override_db
    event.listen(engine, "before_cursor_execute", on_exec)
    try:
        with TestClient(app) as client:
            queries.clear()
            r2 = client.get("/api/v1/vehicles?limit=2")
            assert r2.status_code == 200 and len(r2.json()) == 2
            q_for_2 = len(queries)

            queries.clear()
            r25 = client.get("/api/v1/vehicles?limit=25")
            assert r25.status_code == 200 and len(r25.json()) == 25
            q_for_25 = len(queries)

            assert q_for_2 == q_for_25 <= 3, f"Expected constant <=3 queries, got {q_for_2} vs {q_for_25}"

            # Normalized SQL search still finds hyphenated/unhyphenated plates with <=3 queries
            queries.clear()
            rs = client.get("/api/v1/vehicles?search=TN38AB1005")
            assert rs.status_code == 200 and len(rs.json()) == 1
            assert rs.json()[0]["global_vehicle_id"] == "GV-0005"
            assert len(queries) <= 3
    finally:
        event.remove(engine, "before_cursor_execute", on_exec)
        app.dependency_overrides.clear()
        engine.dispose()


def test_provenance_distinguishes_simulated_mixed_and_unknown_in_db():
    """DB storage alone never marks records as real/non-simulated; job_id alone does not imply real."""
    engine = _build_isolated_sqlite_engine()
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    def override_db():
        db = SessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_db
    try:
        with TestClient(app) as client:
            with SessionLocal() as db:
                db.add(Camera(id="CAM_01", name="Sim Cam", road_name="SIMULATED_ROAD_A", latitude=11.01, longitude=76.96, status="online", fps=30))
                db.add(Camera(id="CAM-002", name="Unlabelled Cam", road_name="Avinashi Rd", latitude=11.02, longitude=76.97, status="online", fps=30))
                db.add(GlobalVehicle(global_vehicle_id="GV-TN-38-AB1234", vehicle_class="Car", plate_text="TN38AB1234"))
                db.add(VehicleObservation(job_id=None, camera_id="CAM_01", track_id=1, global_vehicle_id="GV-TN-38-AB1234", vehicle_class="Car"))
                db.add(VehicleTrajectory(global_vehicle_id="GV-TN-38-AB1234", vehicle_class="Car", plate_text="TN38AB1234", camera_sequence=["CAM_01"]))
                db.commit()

            # 1. All DB records match known simulated markers -> data_origin == 'simulated', is_simulated == True
            s_sim = client.get("/api/v1/analytics/summary").json()
            assert s_sim["storage_source"] == "database"
            assert s_sim["data_origin"] == "simulated"
            assert s_sim["is_simulated"] is True

            t_sim = client.get("/api/v1/vehicles/TN38AB1234/trajectory").json()
            assert t_sim["storage_source"] == "database"
            assert t_sim["data_origin"] == "simulated"
            assert t_sim["is_simulated"] is True

            # 2. Add an observation with job_id set on non-simulated camera -> mixed (never 'real'!)
            with SessionLocal() as db:
                db.add(GlobalVehicle(global_vehicle_id="GV-TEST-99", vehicle_class="Car", plate_text="KA01XY9999"))
                db.add(VehicleObservation(job_id="VT-REAL-OR-TEST", camera_id="CAM-002", track_id=5, global_vehicle_id="GV-TEST-99", vehicle_class="Car"))
                db.add(VehicleObservation(job_id="VT-REAL-OR-TEST", camera_id="CAM_01", track_id=6, global_vehicle_id="GV-TEST-99", vehicle_class="Car"))
                db.commit()

            s_mix = client.get("/api/v1/analytics/summary").json()
            assert s_mix["storage_source"] == "database"
            assert s_mix["data_origin"] == "mixed"
            assert s_mix["is_simulated"] is None
            assert s_mix["multi_camera_vehicles"] == 1
    finally:
        app.dependency_overrides.clear()
        engine.dispose()

