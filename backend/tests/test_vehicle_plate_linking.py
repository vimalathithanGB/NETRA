"""Automated test suite for AI Vehicle Observation to GlobalVehicle Linking.

Verifies the 10 requirements specified in NETRA SIH 2026 Step 4:
1. Reliable recognized plate creates or links a GlobalVehicle.
2. A second observation with the same normalized plate reuses the existing GlobalVehicle.
3. Different camera-local track IDs do not create duplicate global identities when they have the same reliable plate.
4. A null or empty plate does not erase a previously valid plate.
5. An uncertain OCR result does not create a permanent global identity.
6. An observation with no reliable plate is still retained.
7. Conflicting plate identities are not silently merged.
8. Repeated ingestion does not create duplicate canonical vehicles.
9. GET /api/v1/vehicles can retrieve the linked plate.
10. Database uniqueness and transaction behavior are respected.

Test Isolation:
All tests use TEST_CAM_* cameras and TN99TEST* plate numbers.
The test_cleanup fixture cleans up only isolated test records before and after each test.
No development database records are deleted or modified.
"""
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, delete

from app.main import app
from app.db.session import SessionLocal
from app.models.entities import (
    Camera,
    GlobalVehicle,
    VehicleObservation,
    LicensePlate,
)
from app.schemas.ai_contracts import VehicleTrackInput
from app.services.ingest_service import (
    ingest_tracks,
    is_reliable_plate,
    normalize_plate,
    _find_or_create_global_vehicle,
)

client = TestClient(app)

TEST_CAM_1 = "TEST_CAM_01"
TEST_CAM_2 = "TEST_CAM_02"
TEST_CAMS = [TEST_CAM_1, TEST_CAM_2]
TEST_PLATE_PREFIX = "TN99TEST"


def cleanup_test_data(db):
    """Safely cleans up only isolated test data matching test camera IDs and test plate prefixes."""
    try:
        # Delete test observations
        db.execute(
            delete(VehicleObservation).where(
                (VehicleObservation.camera_id.in_(TEST_CAMS))
                | (VehicleObservation.plate_text.like(f"{TEST_PLATE_PREFIX}%"))
            )
        )
        # Delete test global vehicles
        db.execute(
            delete(GlobalVehicle).where(
                (GlobalVehicle.global_vehicle_id.like(f"GV-{TEST_PLATE_PREFIX}%"))
                | (GlobalVehicle.plate_text.like(f"{TEST_PLATE_PREFIX}%"))
            )
        )
        # Delete test license plates
        db.execute(
            delete(LicensePlate).where(
                LicensePlate.plate_text.like(f"{TEST_PLATE_PREFIX}%")
            )
        )
        # Delete test cameras
        db.execute(
            delete(Camera).where(Camera.id.in_(TEST_CAMS))
        )
        db.commit()
    except Exception:
        db.rollback()


@pytest.fixture(autouse=True)
def test_isolation():
    """Ensure clean isolated test state before and after each test."""
    db = SessionLocal()
    cleanup_test_data(db)
    db.close()
    yield
    db = SessionLocal()
    cleanup_test_data(db)
    db.close()


@pytest.fixture
def db_session():
    """Provides a transactional database session for tests."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


# -------------------------------------------------------------------------
# Requirement 1: Reliable recognized plate creates or links a GlobalVehicle
# -------------------------------------------------------------------------
def test_01_reliable_plate_creates_global_vehicle(db_session):
    """Verify that a reliable recognized plate creates and links a canonical GlobalVehicle."""
    plate = f"{TEST_PLATE_PREFIX}01"
    track = VehicleTrackInput(
        track_id=101,
        vehicle_class="Car",
        plate_text=plate,
        plate_status="stable",
        plate_confidence=95.0,
        best_ocr_confidence=96.5,
        observation_count=10,
        valid_observation_count=5,
        first_seen_frame=100,
        last_seen_frame=150,
    )

    count = ingest_tracks(db_session, TEST_CAM_1, [track], commit=True)
    assert count == 1

    # Verify observation
    obs = db_session.execute(
        select(VehicleObservation).where(
            VehicleObservation.camera_id == TEST_CAM_1,
            VehicleObservation.track_id == 101,
        )
    ).scalar_one_or_none()

    assert obs is not None
    assert obs.plate_text == plate
    expected_gv_id = f"GV-{plate}"
    assert obs.global_vehicle_id == expected_gv_id

    # Verify GlobalVehicle record
    gv = db_session.get(GlobalVehicle, expected_gv_id)
    assert gv is not None
    assert gv.global_vehicle_id == expected_gv_id
    assert gv.plate_text == plate
    assert gv.vehicle_class == "Car"
    assert gv.match_confidence is not None


# -------------------------------------------------------------------------
# Requirement 2: Second observation with same normalized plate reuses GlobalVehicle
# -------------------------------------------------------------------------
def test_02_second_observation_reuses_global_vehicle(db_session):
    """Verify that another observation with different spacing/hyphens reuses the same GlobalVehicle."""
    plate_raw_1 = f"{TEST_PLATE_PREFIX}02"
    plate_raw_2 = f"TN 99-TEST-02"

    track1 = VehicleTrackInput(
        track_id=201,
        vehicle_class="SUV",
        plate_text=plate_raw_1,
        plate_status="stable",
        plate_confidence=92.0,
        valid_observation_count=3,
        first_seen_frame=10,
        last_seen_frame=20,
    )
    ingest_tracks(db_session, TEST_CAM_1, [track1], commit=True)

    obs1 = db_session.execute(
        select(VehicleObservation).where(
            VehicleObservation.camera_id == TEST_CAM_1,
            VehicleObservation.track_id == 201,
        )
    ).scalar_one_or_none()
    assert obs1 is not None
    gv_id_1 = obs1.global_vehicle_id
    assert gv_id_1 == f"GV-{plate_raw_1}"

    # Ingest second observation on TEST_CAM_2 with spaced plate
    track2 = VehicleTrackInput(
        track_id=202,
        vehicle_class="SUV",
        plate_text=plate_raw_2,
        plate_status="tentative",
        plate_confidence=85.0,
        best_ocr_confidence=88.0,
        valid_observation_count=2,
        first_seen_frame=50,
        last_seen_frame=60,
    )
    ingest_tracks(db_session, TEST_CAM_2, [track2], commit=True)

    obs2 = db_session.execute(
        select(VehicleObservation).where(
            VehicleObservation.camera_id == TEST_CAM_2,
            VehicleObservation.track_id == 202,
        )
    ).scalar_one_or_none()
    assert obs2 is not None
    assert obs2.global_vehicle_id == gv_id_1, "Second observation must link to the same GlobalVehicle"

    # Verify no duplicate GlobalVehicle was created
    norm = normalize_plate(plate_raw_1)
    gvs = db_session.execute(
        select(GlobalVehicle).where(GlobalVehicle.global_vehicle_id == f"GV-{norm}")
    ).scalars().all()
    assert len(gvs) == 1, "Exactly one canonical GlobalVehicle must exist"


# -------------------------------------------------------------------------
# Requirement 3: Cross-camera safety (different local track IDs)
# -------------------------------------------------------------------------
def test_03_cross_camera_track_id_independence(db_session):
    """Verify camera-local track IDs remain distinct while linking to common GlobalVehicle."""
    plate = f"{TEST_PLATE_PREFIX}03"

    # Both cameras happen to observe a vehicle with local track_id = 999
    track_cam1 = VehicleTrackInput(
        track_id=999,
        vehicle_class="Sedan",
        plate_text=plate,
        plate_status="stable",
        valid_observation_count=4,
    )
    track_cam2 = VehicleTrackInput(
        track_id=999,
        vehicle_class="Sedan",
        plate_text=plate,
        plate_status="stable",
        valid_observation_count=3,
    )

    ingest_tracks(db_session, TEST_CAM_1, [track_cam1], commit=True)
    ingest_tracks(db_session, TEST_CAM_2, [track_cam2], commit=True)

    obs_cam1 = db_session.execute(
        select(VehicleObservation).where(
            VehicleObservation.camera_id == TEST_CAM_1,
            VehicleObservation.track_id == 999,
        )
    ).scalar_one_or_none()

    obs_cam2 = db_session.execute(
        select(VehicleObservation).where(
            VehicleObservation.camera_id == TEST_CAM_2,
            VehicleObservation.track_id == 999,
        )
    ).scalar_one_or_none()

    assert obs_cam1 is not None and obs_cam2 is not None
    assert obs_cam1.id != obs_cam2.id, "Observations must be separate database rows"
    assert obs_cam1.camera_id == TEST_CAM_1
    assert obs_cam2.camera_id == TEST_CAM_2
    assert obs_cam1.global_vehicle_id == f"GV-{plate}"
    assert obs_cam2.global_vehicle_id == f"GV-{plate}"
    assert obs_cam1.global_vehicle_id == obs_cam2.global_vehicle_id


# -------------------------------------------------------------------------
# Requirement 4: Null or empty plate does not erase a previously valid plate
# -------------------------------------------------------------------------
def test_04_null_plate_does_not_erase_valid_plate(db_session):
    """Verify that an update with null/empty plate text preserves existing plate & global_vehicle_id."""
    plate = f"{TEST_PLATE_PREFIX}04"

    initial_track = VehicleTrackInput(
        track_id=401,
        vehicle_class="Car",
        plate_text=plate,
        plate_status="stable",
        plate_confidence=94.0,
        valid_observation_count=4,
        first_seen_frame=1,
        last_seen_frame=50,
    )
    ingest_tracks(db_session, TEST_CAM_1, [initial_track], commit=True)

    # Later update for same track has no OCR read (plate_text is None)
    update_track = VehicleTrackInput(
        track_id=401,
        vehicle_class="Car",
        plate_text=None,
        plate_status="unknown",
        plate_confidence=None,
        observation_count=30,
        first_seen_frame=1,
        last_seen_frame=120,
    )
    ingest_tracks(db_session, TEST_CAM_1, [update_track], commit=True)

    obs = db_session.execute(
        select(VehicleObservation).where(
            VehicleObservation.camera_id == TEST_CAM_1,
            VehicleObservation.track_id == 401,
        )
    ).scalar_one_or_none()

    assert obs is not None
    assert obs.plate_text == plate, "Previously valid plate must NOT be overwritten by None"
    assert obs.global_vehicle_id == f"GV-{plate}", "GlobalVehicle link must be preserved"
    assert obs.last_seen_frame == 120, "Non-plate fields should update properly"


# -------------------------------------------------------------------------
# Requirement 5: Uncertain OCR does not create a permanent global identity
# -------------------------------------------------------------------------
def test_05_uncertain_ocr_does_not_create_global_vehicle(db_session):
    """Verify that unreliable plate reads (fragments or low confidence) do NOT create GlobalVehicle."""
    # Fragment with only letters (no digits): e.g. "FO"
    frag_track = VehicleTrackInput(
        track_id=501,
        vehicle_class="Car",
        plate_text="FO",
        plate_status="unknown",
        plate_confidence=60.0,
        valid_observation_count=0,
    )
    # Low confidence tentative read with 0 valid observations
    low_conf_track = VehicleTrackInput(
        track_id=502,
        vehicle_class="Truck",
        plate_text=f"{TEST_PLATE_PREFIX}05",
        plate_status="tentative",
        plate_confidence=45.0,
        valid_observation_count=0,
    )

    ingest_tracks(db_session, TEST_CAM_1, [frag_track, low_conf_track], commit=True)

    obs1 = db_session.execute(
        select(VehicleObservation).where(
            VehicleObservation.camera_id == TEST_CAM_1,
            VehicleObservation.track_id == 501,
        )
    ).scalar_one_or_none()
    assert obs1 is not None
    assert obs1.global_vehicle_id is None, "Fragment plate must not link to GlobalVehicle"

    obs2 = db_session.execute(
        select(VehicleObservation).where(
            VehicleObservation.camera_id == TEST_CAM_1,
            VehicleObservation.track_id == 502,
        )
    ).scalar_one_or_none()
    assert obs2 is not None
    assert obs2.global_vehicle_id is None, "Low confidence read must not link to GlobalVehicle"

    # Confirm no GlobalVehicle exists for either
    gv = db_session.get(GlobalVehicle, f"GV-{TEST_PLATE_PREFIX}05")
    assert gv is None


# -------------------------------------------------------------------------
# Requirement 6: Observation without reliable plate is still retained
# -------------------------------------------------------------------------
def test_06_observation_without_plate_retained(db_session):
    """Verify that vehicle observations with no plate are fully stored with null global_vehicle_id."""
    no_plate_track = VehicleTrackInput(
        track_id=601,
        vehicle_class="Motorcycle",
        plate_text=None,
        plate_status="unknown",
        observation_count=25,
        first_seen_frame=200,
        last_seen_frame=250,
    )

    ingest_tracks(db_session, TEST_CAM_1, [no_plate_track], commit=True)

    obs = db_session.execute(
        select(VehicleObservation).where(
            VehicleObservation.camera_id == TEST_CAM_1,
            VehicleObservation.track_id == 601,
        )
    ).scalar_one_or_none()

    assert obs is not None
    assert obs.vehicle_class == "Motorcycle"
    assert obs.plate_text is None
    assert obs.global_vehicle_id is None
    assert obs.observation_count == 25


# -------------------------------------------------------------------------
# Requirement 7: Conflicting plate identities are not silently merged
# -------------------------------------------------------------------------
def test_07_conflicting_plates_not_merged(db_session):
    """Verify that different plates create separate distinct GlobalVehicles."""
    plate_a = f"{TEST_PLATE_PREFIX}07A"
    plate_b = f"{TEST_PLATE_PREFIX}07B"

    track_a = VehicleTrackInput(
        track_id=701,
        vehicle_class="Car",
        plate_text=plate_a,
        plate_status="stable",
        valid_observation_count=5,
    )
    track_b = VehicleTrackInput(
        track_id=702,
        vehicle_class="Bus",
        plate_text=plate_b,
        plate_status="stable",
        valid_observation_count=5,
    )

    ingest_tracks(db_session, TEST_CAM_1, [track_a, track_b], commit=True)

    gv_a = db_session.get(GlobalVehicle, f"GV-{plate_a}")
    gv_b = db_session.get(GlobalVehicle, f"GV-{plate_b}")

    assert gv_a is not None and gv_b is not None
    assert gv_a.global_vehicle_id != gv_b.global_vehicle_id
    assert gv_a.plate_text == plate_a
    assert gv_b.plate_text == plate_b
    assert gv_a.vehicle_class == "Car"
    assert gv_b.vehicle_class == "Bus"


# -------------------------------------------------------------------------
# Requirement 8: Repeated ingestion does not create duplicate canonical vehicles
# -------------------------------------------------------------------------
def test_08_repeated_ingestion_idempotency(db_session):
    """Verify that repeated ingestion of identical tracks is idempotent and creates no duplicate records."""
    plate = f"{TEST_PLATE_PREFIX}08"
    track = VehicleTrackInput(
        track_id=801,
        vehicle_class="Van",
        plate_text=plate,
        plate_status="stable",
        plate_confidence=97.0,
        valid_observation_count=6,
        first_seen_frame=100,
        last_seen_frame=150,
    )

    # Ingest 3 times consecutively
    ingest_tracks(db_session, TEST_CAM_1, [track], commit=True)
    ingest_tracks(db_session, TEST_CAM_1, [track], commit=True)
    ingest_tracks(db_session, TEST_CAM_1, [track], commit=True)

    # Verify exactly 1 observation
    obs_list = db_session.execute(
        select(VehicleObservation).where(
            VehicleObservation.camera_id == TEST_CAM_1,
            VehicleObservation.track_id == 801,
        )
    ).scalars().all()
    assert len(obs_list) == 1

    # Verify exactly 1 GlobalVehicle
    gvs = db_session.execute(
        select(GlobalVehicle).where(GlobalVehicle.global_vehicle_id == f"GV-{plate}")
    ).scalars().all()
    assert len(gvs) == 1


# -------------------------------------------------------------------------
# Requirement 9: GET /api/v1/vehicles retrieves linked plate and observations
# -------------------------------------------------------------------------
def test_09_api_vehicles_retrieves_linked_plate(db_session):
    """Verify that GET /api/v1/vehicles returns canonical vehicles with plate and camera observations."""
    plate = f"{TEST_PLATE_PREFIX}09"
    track = VehicleTrackInput(
        track_id=901,
        vehicle_class="Auto",
        plate_text=plate,
        plate_status="stable",
        plate_confidence=93.5,
        valid_observation_count=4,
        first_seen_frame=300,
        last_seen_frame=350,
    )
    ingest_tracks(db_session, TEST_CAM_1, [track], commit=True)

    # Query vehicles API via exact search
    res = client.get(f"/api/v1/vehicles?search={plate}")
    assert res.status_code == 200
    data = res.json()
    assert len(data) >= 1

    matched = next((v for v in data if v["global_vehicle_id"] == f"GV-{plate}"), None)
    assert matched is not None, f"GV-{plate} must be returned in API response"
    assert matched["plate_text"] == plate
    assert matched["vehicle_class"] == "Auto"
    assert TEST_CAM_1 in matched["camera_observations"]
    assert len(matched["timeline"]) >= 1

    # Verify frame preservation without timestamp fabrication
    timeline_item = matched["timeline"][0]
    assert timeline_item["first_seen_frame"] == 300
    assert timeline_item["last_seen_frame"] == 350
    assert timeline_item["camera_id"] == TEST_CAM_1

    # Query vehicles API via normalized search with spaces/hyphens
    spaced_search = "TN 99-TEST-09"
    res_spaced = client.get(f"/api/v1/vehicles?search={spaced_search}")
    assert res_spaced.status_code == 200
    data_spaced = res_spaced.json()
    matched_spaced = next((v for v in data_spaced if v["global_vehicle_id"] == f"GV-{plate}"), None)
    assert matched_spaced is not None, "Normalized search must find vehicle despite spaces/hyphens"


# -------------------------------------------------------------------------
# Requirement 10: Database uniqueness and transaction behavior are respected
# -------------------------------------------------------------------------
def test_10_database_uniqueness_and_transaction_behavior(db_session):
    """Verify transaction rollback safety and graceful collision handling."""
    plate = f"{TEST_PLATE_PREFIX}10"

    # Test collision safety in _find_or_create_global_vehicle
    gv1 = _find_or_create_global_vehicle(db_session, plate, "Car", 0.95)
    assert gv1.global_vehicle_id == f"GV-{plate}"
    db_session.commit()

    # Calling it again on committed or separate lookup reuses without primary key violation
    gv2 = _find_or_create_global_vehicle(db_session, plate, "Car", 0.98)
    assert gv2.global_vehicle_id == gv1.global_vehicle_id

    # Test transaction rollback: an uncommitted session rollback leaves no phantom records
    uncommitted_plate = f"{TEST_PLATE_PREFIX}10_ROLLBACK"
    track_rollback = VehicleTrackInput(
        track_id=1010,
        vehicle_class="Van",
        plate_text=uncommitted_plate,
        plate_status="stable",
        valid_observation_count=5,
    )
    # Ingest with commit=False, then roll back
    ingest_tracks(db_session, TEST_CAM_1, [track_rollback], commit=False)
    db_session.rollback()

    # Verify neither observation nor global vehicle was committed
    obs_check = db_session.execute(
        select(VehicleObservation).where(
            VehicleObservation.camera_id == TEST_CAM_1,
            VehicleObservation.track_id == 1010,
        )
    ).scalar_one_or_none()
    assert obs_check is None, "Rollback must prevent observation persistence"

    gv_check = db_session.get(GlobalVehicle, f"GV-{uncommitted_plate}")
    assert gv_check is None, "Rollback must prevent GlobalVehicle persistence"
