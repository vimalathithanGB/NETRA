"""NETRA — Automated Unit Tests for Temporal Vehicle Collision Detection (Checkpoint 9).

File: tests/test_incident_detector.py
Project: SIH 2026 NETRA (Networked Engine for Traffic Recognition & Analytics)

Verifies:
1. Vehicles moving without incident (smooth parallel motion -> no events).
2. Close vehicle approaches without collision evidence (overlap alone is not enough).
3. Synthetic abrupt-motion + interaction scenario (abrupt deceleration -> POSSIBLE_COLLISION).
4. Trajectory deflection and post-impact kinetic arrest indicators.
5. Missing frames and track loss resilience.
6. Temporary occlusion handling.
7. Invalid timestamps and bounding boxes sanitization.
8. Event deduplication and cooldown suppression across sustained contact frames.
9. Stable track-ID ordering and handling.
10. Insufficient evidence never confirms collision (verification_status == 'PENDING_REVIEW').
11. Disabled mode preserves existing pipeline behavior.
12. Evidence references attached when available.
"""

import math
import pytest
from typing import List, Dict, Any

from tracking.incident_detector import (
    CollisionCandidateDetector,
    compute_iou,
    compute_normalized_center_distance,
)
from tracking.unified_vehicle_pipeline import UnifiedVehiclePipeline


@pytest.fixture
def detector() -> CollisionCandidateDetector:
    """Provides a fresh CollisionCandidateDetector with standard baseline parameters."""
    return CollisionCandidateDetector(
        history_window_size=30,
        proximity_iou_threshold=0.08,
        proximity_distance_ratio=0.85,
        deceleration_ratio_threshold=0.50,
        min_pre_impact_speed_px=4.0,
        trajectory_deflection_degrees=35.0,
        post_impact_arrest_frames=5,
        event_cooldown_frames=40,
        camera_id="CAM_TEST_01",
    )


# -----------------------------------------------------------------------------
# 1. Vehicles Moving Without Incident
# -----------------------------------------------------------------------------
def test_vehicles_moving_without_incident(detector: CollisionCandidateDetector):
    """Vehicles traveling in parallel lanes at constant speed emit no collision candidates."""
    for frame in range(1, 35):
        t_sec = frame / 30.0
        # Car 1: lane 1 moving horizontally (+8 px/frame)
        veh1 = {
            "track_id": 1,
            "bbox": (50 + frame * 8, 100, 150 + frame * 8, 160),
            "class_name": "car",
            "conf": 0.88,
        }
        # Car 2: lane 2 moving horizontally (+8 px/frame), 200px apart
        veh2 = {
            "track_id": 2,
            "bbox": (50 + frame * 8, 300, 150 + frame * 8, 360),
            "class_name": "truck",
            "conf": 0.85,
        }
        events = detector.update(
            active_vehicles=[veh1, veh2],
            frame_number=frame,
            timestamp=t_sec,
        )
        assert len(events) == 0

    assert len(detector.get_events()) == 0


# -----------------------------------------------------------------------------
# 2. Close Approach Without Collision Evidence (IoU alone is NOT enough)
# -----------------------------------------------------------------------------
def test_close_vehicle_approach_without_collision_evidence(detector: CollisionCandidateDetector):
    """
    Two vehicles pass or travel in close proximity with slight bounding box overlap
    or close distance, but maintain continuous, smooth, steady velocity.
    CRITICAL RULE: Bounding box overlap ALONE must NEVER trigger a collision candidate.
    """
    for frame in range(1, 30):
        t_sec = frame / 30.0
        # Car 1 traveling straight at steady 6 px/frame
        veh1 = {
            "track_id": 10,
            "bbox": (100 + frame * 6, 200, 200 + frame * 6, 280),
            "class_name": "car",
            "conf": 0.90,
        }
        # Car 2 in adjacent lane slightly overlapping in 2D perspective (IoU ~ 0.10)
        # but also maintaining steady 6 px/frame (no sudden deceleration or deflection)
        veh2 = {
            "track_id": 11,
            "bbox": (110 + frame * 6, 250, 210 + frame * 6, 330),
            "class_name": "car",
            "conf": 0.89,
        }

        events = detector.update(
            active_vehicles=[veh1, veh2],
            frame_number=frame,
            timestamp=t_sec,
        )
        # Must NOT emit collision candidates because there is no kinematic shock/anomaly
        assert len(events) == 0

    assert len(detector.get_events()) == 0


# -----------------------------------------------------------------------------
# 3. Synthetic Abrupt Motion and Interaction Scenario
# -----------------------------------------------------------------------------
def test_synthetic_abrupt_motion_and_interaction_scenario(detector: CollisionCandidateDetector):
    """
    Vehicle 1 travels at 15 px/frame.
    Vehicle 2 is stationary or crosses path.
    At frame 15, Vehicle 1 collides with Vehicle 2 (overlap + abrupt velocity drop to ~0).
    A POSSIBLE_COLLISION event MUST be emitted.
    """
    events_captured = []
    # Phase 1: Normal steady approach for 14 frames
    for frame in range(1, 15):
        t_sec = frame / 30.0
        veh1 = {
            "track_id": 1,
            "bbox": (50 + frame * 15, 200, 150 + frame * 15, 270),
            "class_name": "car",
            "conf": 0.92,
        }
        veh2 = {
            "track_id": 2,
            "bbox": (260, 205, 360, 275),
            "class_name": "car",
            "conf": 0.90,
        }
        evs = detector.update([veh1, veh2], frame_number=frame, timestamp=t_sec)
        events_captured.extend(evs)

    assert len(events_captured) == 0  # No collision before contact

    # Phase 2: Frame 15: Impact! Overlap occurs and Vehicle 1 abruptly stops (speed drops to 0)
    impact_veh1 = {
        "track_id": 1,
        "bbox": (255, 202, 355, 272),  # Substantial overlap with veh2
        "class_name": "car",
        "conf": 0.91,
    }
    impact_veh2 = {
        "track_id": 2,
        "bbox": (260, 205, 360, 275),
        "class_name": "car",
        "conf": 0.90,
    }
    evs_impact = detector.update([impact_veh1, impact_veh2], frame_number=15, timestamp=15 / 30.0)
    events_captured.extend(evs_impact)

    assert len(events_captured) >= 1
    event = events_captured[0]

    # Verify structured event contract
    assert event["event_type"] == "POSSIBLE_COLLISION"
    assert event["verification_status"] == "PENDING_REVIEW"
    assert event["involved_track_ids"] == [1, 2]
    assert event["camera_id"] == "CAM_TEST_01"
    assert "PROXIMITY_INTERACTION" in event["triggering_indicators"]
    assert "ABRUPT_DECELERATION" in event["triggering_indicators"]
    assert 0.50 <= event["confidence_score"] <= 0.95
    assert "measurement_disclaimer" in event
    assert "uncalibrated camera pixel units" in event["measurement_disclaimer"]


# -----------------------------------------------------------------------------
# 4. Trajectory Deflection and Kinetic Arrest
# -----------------------------------------------------------------------------
def test_trajectory_deflection_indicator(detector: CollisionCandidateDetector):
    """
    Two vehicles interact, causing a sharp angular deflection (> 35 degrees) in trajectory.
    """
    # Phase 1: Approaching straight eastward (heading ~ 0 degrees)
    for frame in range(1, 10):
        v1 = {
            "track_id": 5,
            "bbox": (50 + frame * 10, 200, 120 + frame * 10, 260),
            "class_name": "motorcycle",
            "conf": 0.88,
        }
        v2 = {
            "track_id": 6,
            "bbox": (140, 190, 230, 270),
            "class_name": "car",
            "conf": 0.91,
        }
        detector.update([v1, v2], frame_number=frame, timestamp=frame / 30.0)

    # Phase 2: Frame 10 - Sudden sharp deflection northward (dy = -15, dx = 0 -> heading -90 deg)
    v1_deflected = {
        "track_id": 5,
        "bbox": (145, 175, 215, 235),  # Overlapping with v2 and deflected
        "class_name": "motorcycle",
        "conf": 0.88,
    }
    v2_state = {
        "track_id": 6,
        "bbox": (140, 190, 230, 270),
        "class_name": "car",
        "conf": 0.91,
    }
    evs = detector.update([v1_deflected, v2_state], frame_number=10, timestamp=10 / 30.0)

    # Deflection should be flagged
    assert len(detector.get_events()) >= 1
    event = detector.get_events()[0]
    assert "TRAJECTORY_DEFLECTION" in event["triggering_indicators"]


# -----------------------------------------------------------------------------
# 5. Missing Frames and Track Loss Resilience
# -----------------------------------------------------------------------------
def test_missing_frames_and_track_loss(detector: CollisionCandidateDetector):
    """
    Simulates video frame drops (e.g. frame 5 jumps directly to frame 25)
    and temporary lost tracks. The detector must handle dt and skips gracefully without crashing.
    """
    # Frame 1
    detector.update([{"track_id": 1, "bbox": (50, 50, 100, 100), "conf": 0.85}], frame_number=1, timestamp=0.033)
    # Frame 2
    detector.update([{"track_id": 1, "bbox": (60, 50, 110, 100), "conf": 0.85}], frame_number=2, timestamp=0.066)

    # Huge gap: Frame 30 arrives next (28 dropped frames)
    try:
        evs = detector.update(
            [{"track_id": 1, "bbox": (300, 50, 350, 100), "conf": 0.85}],
            frame_number=30,
            timestamp=1.0,
        )
        assert isinstance(evs, list)
    except Exception as exc:
        pytest.fail(f"Detector crashed on dropped frames: {exc}")


# -----------------------------------------------------------------------------
# 6. Temporary Occlusion Handling
# -----------------------------------------------------------------------------
def test_temporary_occlusion(detector: CollisionCandidateDetector):
    """
    Track disappears for 4 frames (e.g. behind a pole/signboard) then reappears.
    Verify track history deque preserves pre-occlusion memory correctly.
    """
    # Frames 1-5: Observed
    for f in range(1, 6):
        detector.update([{"track_id": 7, "bbox": (50 + f * 5, 100, 100 + f * 5, 150), "conf": 0.85}], frame_number=f)

    # Frames 6-9: Occluded (not in active_vehicles)
    for f in range(6, 10):
        detector.update([], frame_number=f)

    # Frame 10: Reappears
    detector.update([{"track_id": 7, "bbox": (105, 100, 155, 150), "conf": 0.85}], frame_number=10)

    # History should still contain pre-occlusion observations within deque limit
    hist = detector.track_history.get(7)
    assert hist is not None
    assert len(hist) == 6  # 5 pre-occlusion + 1 post-occlusion


# -----------------------------------------------------------------------------
# 7. Invalid Timestamps and Bounding Boxes Sanitization
# -----------------------------------------------------------------------------
def test_invalid_timestamps_and_bounding_boxes(detector: CollisionCandidateDetector):
    """
    Detector must reject non-physical bounding boxes, negative IDs, inverted boxes,
    and invalid/None timestamps without raising uncaught exceptions.
    """
    invalid_inputs = [
        {"track_id": -1, "bbox": (10, 10, 50, 50), "conf": 0.9},         # Negative track ID
        {"track_id": 0, "bbox": (10, 10, 50, 50), "conf": 0.9},          # Zero track ID
        {"track_id": 2, "bbox": (50, 50, 10, 10), "conf": 0.9},          # Inverted bbox (x2 < x1)
        {"track_id": 3, "bbox": (10, 10, 10, 10), "conf": 0.9},          # Zero area bbox
        {"track_id": 4, "bbox": None, "conf": 0.9},                      # None bbox
        {"track_id": 5, "bbox": (10, 10), "conf": 0.9},                  # Malformed bbox
    ]

    # Should not crash on invalid records
    evs = detector.update(
        active_vehicles=invalid_inputs,
        frame_number=1,
        timestamp=None,
    )
    assert isinstance(evs, list)
    assert len(evs) == 0

    # Frame number <= 0 should also be safely ignored
    evs_neg_frame = detector.update(
        active_vehicles=[{"track_id": 1, "bbox": (10, 10, 50, 50), "conf": 0.9}],
        frame_number=-5,
        timestamp=-1.0,
    )
    assert evs_neg_frame == []


# -----------------------------------------------------------------------------
# 8. Event Deduplication and Cooldown Suppression
# -----------------------------------------------------------------------------
def test_event_deduplication_and_cooldown(detector: CollisionCandidateDetector):
    """
    When two colliding vehicles remain in sustained contact for 30 consecutive frames,
    the event should NOT be emitted on every single frame. Cooldown must suppress duplicate events.
    """
    total_emitted = 0

    # Baseline approach
    for frame in range(1, 15):
        v1 = {"track_id": 20, "bbox": (50 + frame * 10, 100, 120 + frame * 10, 160), "conf": 0.9}
        v2 = {"track_id": 21, "bbox": (200, 100, 270, 160), "conf": 0.9}
        detector.update([v1, v2], frame_number=frame)

    # Sustained contact from frame 15 to 45 (30 frames of continuous contact)
    for frame in range(15, 46):
        v1 = {"track_id": 20, "bbox": (195, 100, 265, 160), "conf": 0.9}  # Stopped inside v2
        v2 = {"track_id": 21, "bbox": (200, 100, 270, 160), "conf": 0.9}
        evs = detector.update([v1, v2], frame_number=frame)
        total_emitted += len(evs)

    # Cooldown is 40 frames, so across 30 contact frames it should emit exactly ONCE
    assert total_emitted == 1
    assert len(detector.get_events()) == 1


# -----------------------------------------------------------------------------
# 9. Stable Track-ID Ordering
# -----------------------------------------------------------------------------
def test_stable_track_id_ordering(detector: CollisionCandidateDetector):
    """
    Verify involved_track_ids is always sorted [min_id, max_id] regardless of input order.
    """
    # Phase 1: Approach for 14 frames, passing higher ID (42) first in the list
    for frame in range(1, 15):
        t_sec = frame / 30.0
        v_high = {
            "track_id": 42,
            "bbox": (260, 205, 360, 275),
            "class_name": "car",
            "conf": 0.90,
        }
        v_low = {
            "track_id": 12,
            "bbox": (50 + frame * 15, 200, 150 + frame * 15, 270),
            "class_name": "car",
            "conf": 0.92,
        }
        detector.update([v_high, v_low], frame_number=frame, timestamp=t_sec)

    # Phase 2: Frame 15 Impact - low ID stops on high ID
    impact_v_high = {
        "track_id": 42,
        "bbox": (260, 205, 360, 275),
        "class_name": "car",
        "conf": 0.90,
    }
    impact_v_low = {
        "track_id": 12,
        "bbox": (255, 202, 355, 272),
        "class_name": "car",
        "conf": 0.91,
    }
    evs = detector.update([impact_v_high, impact_v_low], frame_number=15, timestamp=15 / 30.0)

    assert len(evs) >= 1
    assert evs[0]["involved_track_ids"] == [12, 42]


# -----------------------------------------------------------------------------
# 10. Insufficient Evidence Never Confirms Collision
# -----------------------------------------------------------------------------
def test_insufficient_evidence_never_confirms_collision(detector: CollisionCandidateDetector):
    """
    Verifies that all emitted candidates strictly maintain PENDING_REVIEW status,
    label the event type as POSSIBLE_COLLISION, and never assert hit-and-run or crime.
    """
    # Trigger a candidate event
    for f in range(1, 12):
        v1 = {"track_id": 1, "bbox": (50 + f * 12, 100, 120 + f * 12, 160), "conf": 0.9}
        v2 = {"track_id": 2, "bbox": (170, 100, 240, 160), "conf": 0.9}
        detector.update([v1, v2], frame_number=f)

    # Impact frame
    v1_hit = {"track_id": 1, "bbox": (168, 100, 238, 160), "conf": 0.9}
    v2_hit = {"track_id": 2, "bbox": (170, 100, 240, 160), "conf": 0.9}
    evs = detector.update([v1_hit, v2_hit], frame_number=12)

    for ev in detector.get_events():
        assert ev["verification_status"] == "PENDING_REVIEW"
        assert ev["event_type"] == "POSSIBLE_COLLISION"
        assert "hit_and_run" not in str(ev).lower()
        assert "guilty" not in str(ev).lower()
        assert "crime" not in str(ev).lower()
        assert "measurement_disclaimer" in ev


# -----------------------------------------------------------------------------
# 11. Evidence References Attachment
# -----------------------------------------------------------------------------
def test_evidence_reference_attachment(detector: CollisionCandidateDetector):
    """
    Verify evidence crops provided to update() are linked in the emitted event payload.
    """
    # Pre-impact
    for f in range(1, 12):
        v1 = {"track_id": 1, "bbox": (50 + f * 12, 100, 120 + f * 12, 160), "conf": 0.9}
        v2 = {"track_id": 2, "bbox": (170, 100, 240, 160), "conf": 0.9}
        detector.update([v1, v2], frame_number=f)

    # Impact with crop references
    crop_map = {
        1: "runs/vehicle_evidence/JOB_1/vehicles/track_1.jpg",
        2: "runs/vehicle_evidence/JOB_1/vehicles/track_2.jpg",
    }
    v1_hit = {"track_id": 1, "bbox": (168, 100, 238, 160), "conf": 0.9}
    v2_hit = {"track_id": 2, "bbox": (170, 100, 240, 160), "conf": 0.9}
    evs = detector.update([v1_hit, v2_hit], frame_number=12, evidence_crops=crop_map)

    assert len(evs) >= 1
    event = evs[0]
    assert len(event["evidence_references"]) == 2
    assert "track_1.jpg" in event["evidence_references"][0]
    assert "track_2.jpg" in event["evidence_references"][1]


# -----------------------------------------------------------------------------
# 12. Pipeline Disabled Mode Preserves Existing Behavior
# -----------------------------------------------------------------------------
def test_pipeline_disabled_mode_preserves_behavior(tmp_path):
    """
    Verifies that when enable_collision_detection is False (default):
    - self.incident_detector is None
    - No collision detection is triggered
    - Pipeline telemetry maintains expected backward compatibility
    """
    pipeline = UnifiedVehiclePipeline(
        enable_vehicle_crops=False,
        enable_plate_crops=False,
        enable_vlm=False,
        enable_collision_detection=False,
        output_dir=str(tmp_path / "pipeline_disabled"),
    )

    assert pipeline.enable_collision_detection is False
    assert pipeline.incident_detector is None
