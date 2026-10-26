"""NETRA — Unit and Integration Tests for Plate-to-Vehicle Association (CP10-C).

Module: tests/test_plate_association.py
Project: SIH 2026 NETRA (Networked Engine for Traffic Recognition & Analytics)

Validates all 18 mandatory association scenarios:
1. Single vehicle with one valid plate.
2. Two vehicles with two separate plates.
3. Two overlapping vehicle bounding boxes.
4. Plate near wrong vehicle but geometrically belonging to another vehicle.
5. Plate positioned outside all plausible vehicles.
6. Invalid or zero-area bounding boxes.
7. Negative or out-of-frame coordinates.
8. Multiple competing vehicle candidates.
9. Equal or nearly equal association scores (ambiguity gating).
10. Missing plate detection for several frames.
11. Temporary vehicle occlusion.
12. Vehicle crossing another vehicle's path.
13. Stale association expiration.
14. Plate detection that must remain unmatched.
15. Duplicate association prevention (1-to-1 matching per frame).
16. Compatibility with existing telemetry contracts (VehicleTrackInput).
17. Compatibility with existing plate cropper behavior.
18. Compatibility with existing class stability behavior.
"""

import sys
import math
from pathlib import Path
from typing import Dict, List, Any
import numpy as np
import pytest

# Ensure project root is in sys.path
PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from tracking.plate_vehicle_associator import (
    PlateVehicleAssociator,
    compute_box_intersection,
    AssociationResult,
)
from tracking.plate_cropper import PlateEvidenceCropper
from tracking.unified_vehicle_pipeline import UnifiedVehicleTrack, UnifiedVehiclePipeline
from backend.app.schemas.ai_contracts import VehicleTrackInput


# -----------------------------------------------------------------------------
# Scenario 1: Single vehicle with one valid plate
# -----------------------------------------------------------------------------
def test_1_single_vehicle_with_one_valid_plate():
    associator = PlateVehicleAssociator()
    vehicles = [{"track_id": 1, "bbox": (100, 100, 300, 400), "conf": 0.90, "class_name": "car"}]
    # Plate centered on lower bumper (rel_x=0.50, rel_y=0.85)
    plates = [{"bbox": (170, 340, 230, 370), "conf": 0.88}]

    results = associator.associate(plates, vehicles, frame_idx=1)
    assert len(results) == 1
    plate_dict, assoc_tid = results[0]
    assert assoc_tid == 1
    assert plate_dict["association"]["status"] == "associated"
    assert plate_dict["association"]["score"] >= 0.70
    assert associator.stats["accepted_associations"] == 1


# -----------------------------------------------------------------------------
# Scenario 2: Two vehicles with two separate plates
# -----------------------------------------------------------------------------
def test_2_two_vehicles_with_two_separate_plates():
    associator = PlateVehicleAssociator()
    vehicles = [
        {"track_id": 1, "bbox": (50, 100, 250, 400), "conf": 0.90, "class_name": "car"},
        {"track_id": 2, "bbox": (500, 100, 700, 400), "conf": 0.85, "class_name": "car"},
    ]
    plates = [
        {"bbox": (120, 340, 180, 370), "conf": 0.82},  # On Vehicle 1
        {"bbox": (570, 340, 630, 370), "conf": 0.84},  # On Vehicle 2
    ]

    results = associator.associate(plates, vehicles, frame_idx=1)
    assert len(results) == 2
    assert results[0][1] == 1
    assert results[1][1] == 2
    assert associator.stats["accepted_associations"] == 2
    assert associator.stats["unmatched_plates"] == 0


# -----------------------------------------------------------------------------
# Scenario 3: Two overlapping vehicle bounding boxes
# -----------------------------------------------------------------------------
def test_3_two_overlapping_vehicle_bounding_boxes():
    associator = PlateVehicleAssociator()
    # Large truck (500x500) overlapping a small car (250x250)
    vehicles = [
        {"track_id": 10, "bbox": (100, 100, 600, 600), "conf": 0.92, "class_name": "truck"},
        {"track_id": 20, "bbox": (400, 300, 650, 550), "conf": 0.88, "class_name": "car"},
    ]
    # Plate physically centered on car bumper (x=500..560 -> cx=530, rel_x on car is (530-400)/250 = 0.52)
    # On truck, rel_x is (530-100)/500 = 0.86 (far off-center)
    plates = [{"bbox": (500, 480, 560, 510), "conf": 0.80}]

    results = associator.associate(plates, vehicles, frame_idx=1)
    assert len(results) == 1
    assert results[0][1] == 20  # Correctly identifies the car despite large truck overlap


# -----------------------------------------------------------------------------
# Scenario 4: Plate near wrong vehicle but geometrically belonging to another
# -----------------------------------------------------------------------------
def test_4_plate_near_wrong_vehicle_geometrically_belonging_to_another():
    associator = PlateVehicleAssociator()
    # Vehicle 1 (Sedan) with plate neatly centered on rear bumper
    # Vehicle 2 (Bus) adjacent, right next to Sedan
    vehicles = [
        {"track_id": 5, "bbox": (100, 200, 300, 500), "conf": 0.89, "class_name": "car"},
        {"track_id": 6, "bbox": (305, 150, 700, 600), "conf": 0.94, "class_name": "bus"},
    ]
    # Plate on Sedan bumper: [170, 440, 230, 470] -> pcx=200, pcy=455 (rel_x=0.5, rel_y=0.85 on Sedan)
    plates = [{"bbox": (170, 440, 230, 470), "conf": 0.85}]

    results = associator.associate(plates, vehicles, frame_idx=1)
    assert len(results) == 1
    assert results[0][1] == 5


# -----------------------------------------------------------------------------
# Scenario 5: Plate positioned outside all plausible vehicles
# -----------------------------------------------------------------------------
def test_5_plate_positioned_outside_all_plausible_vehicles():
    associator = PlateVehicleAssociator()
    vehicles = [{"track_id": 1, "bbox": (100, 100, 300, 400), "conf": 0.90, "class_name": "car"}]
    # Far away plate (e.g., roadside detection or sign)
    plates = [{"bbox": (800, 800, 860, 830), "conf": 0.75}]

    results = associator.associate(plates, vehicles, frame_idx=1)
    assert len(results) == 1
    assert results[0][1] is None
    assert results[0][0]["association"]["status"] == "unmatched"
    assert associator.stats["unmatched_plates"] == 1


# -----------------------------------------------------------------------------
# Scenario 6: Invalid or zero-area bounding boxes
# -----------------------------------------------------------------------------
def test_6_invalid_or_zero_area_bounding_boxes():
    associator = PlateVehicleAssociator()
    vehicles = [{"track_id": 1, "bbox": (100, 100, 300, 400), "conf": 0.90, "class_name": "car"}]
    # Zero-area and inverted plates
    plates = [
        {"bbox": (150, 200, 150, 200), "conf": 0.80},  # Zero area
        {"bbox": (200, 200, 100, 100), "conf": 0.80},  # Inverted
        {"bbox": (50, 50, 50, 80), "conf": 0.80},      # Zero width
    ]

    results = associator.associate(plates, vehicles, frame_idx=1)
    assert len(results) == 3
    for plate_dict, assoc_tid in results:
        assert assoc_tid is None
        assert plate_dict["association"]["status"] == "invalid_geometry"
    assert associator.stats["rejected_by_geometry"] == 3


# -----------------------------------------------------------------------------
# Scenario 7: Negative or out-of-frame coordinates
# -----------------------------------------------------------------------------
def test_7_negative_or_out_of_frame_coordinates():
    associator = PlateVehicleAssociator()
    vehicles = [{"track_id": 1, "bbox": (100, 100, 300, 400), "conf": 0.90, "class_name": "car"}]
    plates = [
        {"bbox": (-50, -20, 20, 40), "conf": 0.70},     # Negative coordinates
        {"bbox": (float("nan"), 100, 200, 200), "conf": 0.80},  # NaN
        {"bbox": (100, 100, float("inf"), 200), "conf": 0.80},  # Inf
        {"bbox": "invalid_box", "conf": 0.80},                   # Malformed type
    ]

    results = associator.associate(plates, vehicles, frame_idx=1)
    assert len(results) == 4
    for plate_dict, assoc_tid in results:
        assert assoc_tid is None
        assert plate_dict["association"]["status"] == "invalid_geometry"


# -----------------------------------------------------------------------------
# Scenario 8: Multiple competing vehicle candidates
# -----------------------------------------------------------------------------
def test_8_multiple_competing_vehicle_candidates():
    associator = PlateVehicleAssociator(ambiguity_margin=0.08)
    # Two vehicles where Vehicle 1 is a much better fit than Vehicle 2
    vehicles = [
        {"track_id": 1, "bbox": (100, 100, 300, 400), "conf": 0.90, "class_name": "car"},
        {"track_id": 2, "bbox": (180, 250, 500, 500), "conf": 0.85, "class_name": "truck"},
    ]
    # Plate centered on Vehicle 1 bumper (rel_x=0.50, rel_y=0.85 on Veh 1)
    # On Vehicle 2, it is at top-left edge (rel_x=0.06, rel_y=0.42), which is poorly centered
    plates = [{"bbox": (170, 340, 230, 370), "conf": 0.85}]

    results = associator.associate(plates, vehicles, frame_idx=1)
    assert len(results) == 1
    assert results[0][1] == 1


# -----------------------------------------------------------------------------
# Scenario 9: Equal or nearly equal association scores (Ambiguity Gating)
# -----------------------------------------------------------------------------
def test_9_equal_or_nearly_equal_association_scores():
    # Symmetrically overlapping vehicles creating identical scores
    associator = PlateVehicleAssociator(ambiguity_margin=0.08)
    vehicles = [
        {"track_id": 1, "bbox": (100, 100, 300, 400), "conf": 0.90, "class_name": "car"},
        {"track_id": 2, "bbox": (102, 100, 302, 400), "conf": 0.90, "class_name": "car"},
    ]
    plates = [{"bbox": (171, 340, 231, 370), "conf": 0.85}]

    results = associator.associate(plates, vehicles, frame_idx=1)
    assert len(results) == 1
    plate_dict, assoc_tid = results[0]
    # Ambiguity gating triggers: match rejected to prevent guessing
    assert assoc_tid is None
    assert plate_dict["association"]["status"] == "ambiguous"
    assert "ambiguous_candidates" in plate_dict["association"]["reason"]
    assert associator.stats["ambiguous_plates"] == 1


# -----------------------------------------------------------------------------
# Scenario 10: Missing plate detection for several frames
# -----------------------------------------------------------------------------
def test_10_missing_plate_detection_for_several_frames():
    associator = PlateVehicleAssociator(max_temporal_gap_frames=10)
    vehicles = [{"track_id": 1, "bbox": (100, 100, 300, 400), "conf": 0.90, "class_name": "car"}]
    plate = [{"bbox": (170, 340, 230, 370), "conf": 0.85}]

    # Frame 1: Associated
    r1 = associator.associate(plate, vehicles, frame_idx=1)
    assert r1[0][1] == 1

    # Frames 2-5: Plate undetected (0 plates detected)
    for f in range(2, 6):
        rf = associator.associate([], vehicles, frame_idx=f)
        assert len(rf) == 0

    # Frame 6: Plate reappears (4 frames gap < max_temporal_gap_frames)
    r6 = associator.associate(plate, vehicles, frame_idx=6)
    assert r6[0][1] == 1
    assert r6[0][0]["association"]["temporal_bonus"] > 0.0
    assert associator.stats["temporal_continuities"] >= 1


# -----------------------------------------------------------------------------
# Scenario 11: Temporary vehicle occlusion
# -----------------------------------------------------------------------------
def test_11_temporary_vehicle_occlusion():
    associator = PlateVehicleAssociator(temporal_expiry_frames=30)
    # Frame 1: Vehicle and plate active
    v1 = [{"track_id": 7, "bbox": (200, 200, 400, 500), "conf": 0.88, "class_name": "car"}]
    p1 = [{"bbox": (270, 440, 330, 470), "conf": 0.85}]
    r1 = associator.associate(p1, v1, frame_idx=1)
    assert r1[0][1] == 7

    # Frames 2-4: Vehicle temporarily occluded (no active vehicle detections)
    for f in range(2, 5):
        associator.associate([], [], frame_idx=f)

    # Frame 5: Vehicle emerges
    r5 = associator.associate(p1, v1, frame_idx=5)
    assert r5[0][1] == 7


# -----------------------------------------------------------------------------
# Scenario 12: Vehicle crossing another vehicle's path
# -----------------------------------------------------------------------------
def test_12_vehicle_crossing_another_vehicles_path():
    associator = PlateVehicleAssociator()
    # Vehicle 1 established on left, Vehicle 2 established on right
    v_f1 = [
        {"track_id": 1, "bbox": (100, 100, 300, 400), "conf": 0.90, "class_name": "car"},
        {"track_id": 2, "bbox": (500, 100, 700, 400), "conf": 0.90, "class_name": "car"},
    ]
    p_f1 = [{"bbox": (170, 340, 230, 370), "conf": 0.85}]
    r1 = associator.associate(p_f1, v_f1, frame_idx=1)
    assert r1[0][1] == 1

    # Frame 2: Vehicle 2 moves close to Vehicle 1, causing overlap
    v_f2 = [
        {"track_id": 1, "bbox": (150, 100, 350, 400), "conf": 0.90, "class_name": "car"},
        {"track_id": 2, "bbox": (220, 100, 420, 400), "conf": 0.90, "class_name": "car"},
    ]
    p_f2 = [{"bbox": (220, 340, 280, 370), "conf": 0.85}]
    r2 = associator.associate(p_f2, v_f2, frame_idx=2)
    # Established temporal continuity on Track 1 prevents improper swap to Track 2
    assert r2[0][1] == 1


# -----------------------------------------------------------------------------
# Scenario 13: Stale association expiration
# -----------------------------------------------------------------------------
def test_13_stale_association_expiration():
    associator = PlateVehicleAssociator(temporal_expiry_frames=20)
    vehicles = [{"track_id": 1, "bbox": (100, 100, 300, 400), "conf": 0.90, "class_name": "car"}]
    plate = [{"bbox": (170, 340, 230, 370), "conf": 0.85}]

    # Associate at frame 1
    associator.associate(plate, vehicles, frame_idx=1)
    assert 1 in associator.track_memory

    # Advance beyond expiration window (gap = 25 frames > 20)
    associator.clean_stale_tracks(current_frame=26)
    assert 1 not in associator.track_memory


# -----------------------------------------------------------------------------
# Scenario 14: Plate detection that must remain unmatched
# -----------------------------------------------------------------------------
def test_14_plate_detection_that_must_remain_unmatched():
    associator = PlateVehicleAssociator()
    vehicles = [{"track_id": 1, "bbox": (100, 100, 300, 400), "conf": 0.90, "class_name": "car"}]
    # Candidate plate on building or roadside billboard
    billboard_plate = [{"bbox": (50, 700, 110, 730), "conf": 0.65}]

    results = associator.associate(billboard_plate, vehicles, frame_idx=1)
    assert len(results) == 1
    assert results[0][1] is None
    assert results[0][0]["association"]["status"] == "unmatched"


# -----------------------------------------------------------------------------
# Scenario 15: Duplicate association prevention (1-to-1 matching per frame)
# -----------------------------------------------------------------------------
def test_15_duplicate_association_prevention():
    associator = PlateVehicleAssociator()
    vehicles = [{"track_id": 1, "bbox": (100, 100, 300, 400), "conf": 0.90, "class_name": "car"}]
    # Two plates detected within the same vehicle box (e.g., sticker + real plate)
    plates = [
        {"bbox": (170, 340, 230, 370), "conf": 0.90},  # Perfectly centered on bumper
        {"bbox": (170, 200, 230, 230), "conf": 0.70},  # Windshield / hood sticker
    ]

    results = associator.associate(plates, vehicles, frame_idx=1)
    assert len(results) == 2
    # First plate gets Vehicle 1; second plate cannot claim Vehicle 1
    assert results[0][1] == 1
    assert results[1][1] is None
    assert results[1][0]["association"]["status"] == "unmatched"
    assert associator.stats["conflicts_resolved"] == 1


# -----------------------------------------------------------------------------
# Scenario 16: Compatibility with existing telemetry contracts
# -----------------------------------------------------------------------------
def test_16_compatibility_with_existing_telemetry_contracts():
    track = UnifiedVehicleTrack(track_id=42, vehicle_class="car", first_seen_frame=1)
    track.last_bbox = (100, 100, 300, 400)
    track.last_seen_frame = 20
    track.last_detector_conf = 0.88
    track.plate_text = "KA01AB1234"
    track.plate_status = "stable"
    track.plate_confidence = 0.91

    record = track.to_record_dict()
    # Must validate against strict Pydantic VehicleTrackInput without extra="forbid" errors
    pydantic_obj = VehicleTrackInput.model_validate(record)
    assert pydantic_obj.track_id == 42
    assert pydantic_obj.plate_text == "KA01AB1234"
    assert pydantic_obj.plate_status == "stable"


# -----------------------------------------------------------------------------
# Scenario 17: Compatibility with existing plate cropper behavior
# -----------------------------------------------------------------------------
def test_17_compatibility_with_existing_plate_cropper_behavior(tmp_path):
    cropper = PlateEvidenceCropper(
        job_id="TEST_ASSOC_CROP",
        output_base_dir=tmp_path / "evidence",
        crop_confidence_threshold=0.50,
    )
    frame = np.full((500, 500, 3), 128, dtype=np.uint8)

    # 1. Associated crop
    saved_assoc = cropper.evaluate_and_save_crop(
        frame=frame,
        plate_bbox=(100, 100, 160, 130),
        plate_detector_confidence=0.75,
        frame_number=1,
        associated_track_id=5,
    )
    assert saved_assoc is True
    assert "track_5" in cropper.best_crops
    assert cropper.best_crops["track_5"]["associated_track_id"] == 5

    # 2. Unassociated crop
    saved_unassoc = cropper.evaluate_and_save_crop(
        frame=frame,
        plate_bbox=(200, 200, 260, 230),
        plate_detector_confidence=0.75,
        frame_number=1,
        associated_track_id=None,
    )
    assert saved_unassoc is True
    assert "unassociated_1" in cropper.best_crops
    assert cropper.best_crops["unassociated_1"]["associated_track_id"] is None


# -----------------------------------------------------------------------------
# Scenario 18: Compatibility with existing class stability behavior
# -----------------------------------------------------------------------------
def test_18_compatibility_with_existing_class_stability_behavior():
    track = UnifiedVehicleTrack(
        track_id=1,
        vehicle_class="car",
        first_seen_frame=1,
        class_history_len=50,
        min_class_observations=3,
        min_class_stability=0.60,
    )

    # Feed class observations
    for f in range(1, 6):
        track.add_class_observation("car", 0.90, f)

    assert track.vehicle_class == "car"
    assert track.class_status == "stable"

    # Associator execution does not disturb track state or class voting
    associator = PlateVehicleAssociator()
    vehicles = [{"track_id": track.track_id, "bbox": (100, 100, 300, 400), "conf": 0.90, "class_name": track.vehicle_class}]
    plates = [{"bbox": (170, 340, 230, 370), "conf": 0.85}]

    res = associator.associate(plates, vehicles, frame_idx=5)
    assert res[0][1] == 1
    assert track.vehicle_class == "car"
    assert track.class_status == "stable"
