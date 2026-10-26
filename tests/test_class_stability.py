"""Automated Unit & Integration Tests for Temporal Vehicle Class Stability (Checkpoint 10-B).

Verifies all requirements specified in Checkpoint 10-B:
1. Stable repeated observations of one vehicle class.
2. A single noisy class prediction is resisted.
3. Multiple competing class observations resolve to the highest-evidence class.
4. A genuinely different class becoming dominant transitions cleanly.
5. A short-lived track with insufficient evidence remains tentative.
6. Missing detections and temporary occlusions are handled smoothly.
7. Multiple tracks maintain independent class histories.
8. Track IDs remain unchanged.
9. Unknown or invalid class IDs and invalid confidences are handled safely.
10. Bounded history prevents unbounded memory growth.
11. Compatibility with existing telemetry contracts (VehicleTrackInput validation).
12. Existing vehicle and plate evidence cropper behavior is preserved.
"""
from collections import deque
import numpy as np
import pytest

from tracking.unified_vehicle_pipeline import (
    UnifiedVehicleTrack,
    VehicleClassObservation,
    UnifiedVehiclePipeline,
)
from app.schemas.ai_contracts import VehicleTrackInput


def test_1_stable_repeated_observations_of_one_vehicle_class():
    """1. Verify that consistent repeated observations produce a stable class prediction with 0 switches."""
    track = UnifiedVehicleTrack(
        track_id=1,
        vehicle_class="car",
        first_seen_frame=1,
        class_history_len=50,
        min_class_observations=3,
        min_class_stability=0.60,
    )

    for f_idx in range(1, 11):
        success = track.add_class_observation(class_name="car", confidence=0.85, frame_idx=f_idx)
        assert success is True

    assert track.vehicle_class == "car"
    assert track.class_status == "stable"
    assert track.class_switches == 0
    assert track.class_confidence == 0.85
    assert track.class_observation_count == 10


def test_2_single_noisy_class_prediction_resisted():
    """2. Verify that an isolated noisy detection does not switch the stable vehicle class."""
    track = UnifiedVehicleTrack(
        track_id=2,
        vehicle_class="car",
        first_seen_frame=1,
        class_history_len=50,
        min_class_observations=3,
        min_class_stability=0.60,
    )

    # 10 consistent observations of 'car' (total weight: 8.5)
    for f_idx in range(1, 11):
        track.add_class_observation(class_name="car", confidence=0.85, frame_idx=f_idx)

    assert track.vehicle_class == "car"
    assert track.class_status == "stable"

    # Frame 11: 1 noisy 'truck' observation (weight: 0.70)
    track.add_class_observation(class_name="truck", confidence=0.70, frame_idx=11)

    # Stable class must remain 'car'
    assert track.vehicle_class == "car"
    assert track.raw_class == "truck"  # raw detection tracks instantaneous detection
    assert track.class_switches == 0   # no spurious switch
    assert track.class_status == "stable"


def test_3_multiple_competing_class_observations():
    """3. Verify that competing classes resolve via confidence-weighted voting."""
    track = UnifiedVehicleTrack(
        track_id=3,
        vehicle_class="car",
        first_seen_frame=1,
        class_history_len=50,
        min_class_observations=3,
        min_class_stability=0.50,
    )

    # 3 observations of 'car' with moderate confidence 0.60 (weight: 1.80)
    for f in range(1, 4):
        track.add_class_observation(class_name="car", confidence=0.60, frame_idx=f)

    # 5 observations of 'van' with higher confidence 0.80 (weight: 4.00)
    for f in range(4, 9):
        track.add_class_observation(class_name="van", confidence=0.80, frame_idx=f)

    # 'van' has accumulated 4.00 weight vs 1.80 for 'car' -> 'van' wins
    assert track.vehicle_class == "van"
    votes = track.get_class_votes()
    assert votes["van"] == pytest.approx(4.00, rel=1e-3)
    assert votes["car"] == pytest.approx(1.80, rel=1e-3)


def test_4_genuinely_different_class_becoming_dominant():
    """4. Verify that when sufficient new evidence supports a different class, the track updates cleanly."""
    track = UnifiedVehicleTrack(
        track_id=4,
        vehicle_class="car",
        first_seen_frame=1,
        class_history_len=20,
        min_class_observations=3,
        min_class_stability=0.60,
    )

    # Initial distant views: 3 frames of 'car' (total weight: 1.8)
    for f in range(1, 4):
        track.add_class_observation(class_name="car", confidence=0.60, frame_idx=f)

    assert track.vehicle_class == "car"

    # Closer approach: 15 consecutive frames of 'truck' with high confidence 0.90 (total weight: 13.5)
    for f in range(4, 19):
        track.add_class_observation(class_name="truck", confidence=0.90, frame_idx=f)

    # Genuinely different class is now overwhelmingly supported
    assert track.vehicle_class == "truck"
    assert track.class_switches == 1
    assert track.class_status == "stable"


def test_5_short_lived_track_with_insufficient_evidence():
    """5. Verify that short-lived tracks (< min_class_observations) remain 'tentative'."""
    track = UnifiedVehicleTrack(
        track_id=5,
        vehicle_class="motorcycle",
        first_seen_frame=1,
        class_history_len=50,
        min_class_observations=3,
        min_class_stability=0.60,
    )

    # Only 1 observation recorded
    track.add_class_observation(class_name="motorcycle", confidence=0.55, frame_idx=1)

    assert track.class_observation_count == 1
    assert track.vehicle_class == "motorcycle"
    assert track.class_status == "tentative"  # Must not claim high certainty!


def test_6_missing_detections_and_temporary_occlusion():
    """6. Verify that occlusion gaps do not clear or reset the track's class history."""
    track = UnifiedVehicleTrack(
        track_id=6,
        vehicle_class="bus",
        first_seen_frame=1,
        class_history_len=50,
        min_class_observations=3,
        min_class_stability=0.60,
    )

    # Seen in frames 1..5
    for f in range(1, 6):
        track.add_class_observation(class_name="bus", confidence=0.92, frame_idx=f)

    assert track.vehicle_class == "bus"
    assert track.class_status == "stable"
    assert track.class_observation_count == 5

    # Frames 6..15: Temporary occlusion (no observations added)
    # Track state remains intact during occlusion
    assert track.vehicle_class == "bus"
    assert track.class_status == "stable"
    assert track.class_observation_count == 5

    # Frame 16: Vehicle re-emerges from occlusion
    track.add_class_observation(class_name="bus", confidence=0.95, frame_idx=16)

    assert track.vehicle_class == "bus"
    assert track.class_observation_count == 6
    assert track.class_switches == 0


def test_7_multiple_tracks_maintain_independent_class_histories():
    """7. Verify that multiple tracks maintain completely isolated and independent class histories."""
    track_1 = UnifiedVehicleTrack(track_id=101, vehicle_class="car", first_seen_frame=1)
    track_2 = UnifiedVehicleTrack(track_id=102, vehicle_class="motorcycle", first_seen_frame=1)

    for f in range(1, 6):
        track_1.add_class_observation("car", 0.88, f)
        track_2.add_class_observation("motorcycle", 0.94, f)

    assert track_1.track_id == 101
    assert track_1.vehicle_class == "car"
    assert track_1.class_observation_count == 5

    assert track_2.track_id == 102
    assert track_2.vehicle_class == "motorcycle"
    assert track_2.class_observation_count == 5

    # Histories must be distinct objects
    assert track_1.class_observations is not track_2.class_observations


def test_8_track_ids_remain_unchanged():
    """8. Verify that aggregating class evidence never modifies or overwrites the ByteTrack track ID."""
    original_id = 9999
    track = UnifiedVehicleTrack(track_id=original_id, vehicle_class="truck", first_seen_frame=10)

    for f in range(10, 25):
        track.add_class_observation("truck", 0.89, f)

    assert track.track_id == original_id


def test_9_unknown_or_invalid_class_observations_handled_safely():
    """9. Verify that empty names, invalid confidences, NaNs, and negative values are rejected."""
    track = UnifiedVehicleTrack(track_id=9, vehicle_class="car", first_seen_frame=1)

    # Empty string -> Rejected
    assert track.add_class_observation("", 0.80, 1) is False

    # None string -> Rejected
    assert track.add_class_observation(None, 0.80, 2) is False

    # Negative confidence -> Rejected
    assert track.add_class_observation("car", -0.50, 3) is False

    # Zero confidence -> Rejected
    assert track.add_class_observation("car", 0.0, 4) is False

    # NaN confidence -> Rejected
    assert track.add_class_observation("car", float("nan"), 5) is False

    # Inf confidence -> Rejected
    assert track.add_class_observation("car", float("inf"), 6) is False

    # Valid observation -> Accepted
    assert track.add_class_observation("car", 0.82, 7) is True
    assert track.class_observation_count == 1


def test_10_bounded_history_and_memory_behavior():
    """10. Verify that class history is strictly bounded by max_history_len to prevent memory leaks."""
    history_limit = 25
    track = UnifiedVehicleTrack(
        track_id=10,
        vehicle_class="car",
        first_seen_frame=1,
        class_history_len=history_limit,
    )

    # Add 100 observations
    for f in range(1, 101):
        track.add_class_observation("car", 0.85, f)

    assert track.class_observation_count == history_limit
    assert len(track.class_observations) == history_limit
    # Oldest element in window should be frame 100 - 25 + 1 = 76
    assert track.class_observations[0].frame_idx == 76
    assert track.class_observations[-1].frame_idx == 100


def test_11_compatibility_with_existing_telemetry_contracts():
    """11. Verify that to_record_dict() strictly conforms to VehicleTrackInput schema (extra='forbid')."""
    track = UnifiedVehicleTrack(track_id=11, vehicle_class="bus", first_seen_frame=1)
    for f in range(1, 6):
        track.add_class_observation("bus", 0.93, f)
    track.last_seen_frame = 5
    track.last_bbox = (10, 20, 100, 150)
    track.last_detector_conf = 0.93

    record = track.to_record_dict()

    # Must contain exact expected keys
    assert record["track_id"] == 11
    assert record["vehicle_class"] == "bus"
    assert record["first_seen_frame"] == 1
    assert record["last_seen_frame"] == 5
    assert record["frame_count"] == 5
    assert record["last_bbox"] == [10, 20, 100, 150]
    assert record["detector_confidence"] == 0.93

    # CRITICAL: Must validate successfully against Pydantic VehicleTrackInput without extra-field errors!
    validated = VehicleTrackInput.model_validate(record)
    assert validated.track_id == 11
    assert validated.vehicle_class == "bus"
    assert validated.last_bbox == [10, 20, 100, 150]


def test_12_unified_pipeline_configuration_and_evidence_integration(tmp_path):
    """12. Verify UnifiedVehiclePipeline configures class aggregation and preserves evidence cropper behavior."""
    import unittest.mock as mock

    with mock.patch("tracking.unified_vehicle_pipeline.YOLO"), \
         mock.patch("tracking.unified_vehicle_pipeline.VehicleReIDExtractor"), \
         mock.patch("tracking.unified_vehicle_pipeline.LicensePlateOCR"):
        pipeline = UnifiedVehiclePipeline(
            vehicle_conf=0.40,
            plate_conf=0.35,
            class_history_len=40,
            min_class_observations=4,
            min_class_stability=0.65,
            output_dir=str(tmp_path),
            job_id="TEST_CLASS_STABILITY_JOB",
        )

        assert pipeline.class_history_len == 40
        assert pipeline.min_class_observations == 4
        assert pipeline.min_class_stability == 0.65
        assert pipeline.cropper is not None
        assert pipeline.plate_cropper is not None
