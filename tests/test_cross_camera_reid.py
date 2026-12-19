"""NETRA — CP10-D Multi-Camera Vehicle Re-Identification & Global Identity Fusion Tests.

Test Suite: tests/test_cross_camera_reid.py
Checkpoint: CP10-D
Scenarios Covered:
 1. Identical embeddings across cameras.
 2. Clearly dissimilar embeddings.
 3. Similar-looking vehicle embeddings with ambiguous scores.
 4. Different local track IDs for the same vehicle.
 5. Identical local track IDs for different vehicles.
 6. Missing appearance embeddings.
 7. Invalid embedding dimensions.
 8. NaN and infinite embedding values.
 9. Reliable exact plate agreement.
10. Conflicting reliable plate readings.
11. Partial or low-confidence plate OCR.
12. Missing timestamps.
13. Unsynchronized timestamps.
14. Duplicate global identity assignments.
15. Conflicting camera-local track assignments.
16. Unmatched track initialization.
17. Ambiguous candidate handling.
18. Contradictory evidence during global identity merging.
19. Three-camera matching consistency.
20. Deterministic output for repeatable input data.
21. Strict backend AI contract validation (extra="forbid").
"""

import math
import copy
import pytest
import numpy as np

from tracking.cross_camera_reid import (
    MultiCameraVehicleMatcher,
    CameraVehicleObservation,
    CrossCameraMatch,
    GlobalVehicleEntity,
    compute_reid_cosine_similarity,
    clean_plate_text,
    EMBEDDING_DIM,
)
from tracking.cross_camera_matching import (
    CrossCameraMatcher,
    CameraVehicleObservation as LegacyCameraObservation,
    compute_reid_cosine_similarity as legacy_compute_reid_cosine_similarity,
)
from app.schemas.ai_contracts import CrossCameraMatchInput, GlobalVehicleInput


def create_unit_vector(seed: int, dim: int = EMBEDDING_DIM) -> list:
    """Generates a deterministic synthetic 512-D L2-normalized vector."""
    rng = np.random.RandomState(seed)
    vec = rng.randn(dim).astype(np.float32)
    norm = np.linalg.norm(vec)
    if norm > 0:
        vec = vec / norm
    return vec.tolist()


def test_01_identical_embeddings_across_cameras():
    """1. Identical embeddings across cameras should achieve ~1.0 cosine similarity."""
    matcher = MultiCameraVehicleMatcher(accept_threshold=0.75)
    vec = create_unit_vector(42)

    obs1 = CameraVehicleObservation(
        camera_id="CAM_01",
        track_id=1,
        vehicle_class="car",
        first_seen_frame=10,
        last_seen_frame=50,
        representative_embedding=vec,
    )
    obs2 = CameraVehicleObservation(
        camera_id="CAM_02",
        track_id=2,
        vehicle_class="car",
        first_seen_frame=60,
        last_seen_frame=100,
        representative_embedding=copy.deepcopy(vec),
    )

    match = matcher.compare_pair(obs1, obs2)
    assert match.reid_similarity is not None
    assert pytest.approx(match.reid_similarity, abs=1e-3) == 1.0
    assert match.decision == "ACCEPT"
    assert match.matched is True
    assert match.match_score >= 0.75


def test_02_clearly_dissimilar_embeddings():
    """2. Clearly dissimilar (orthogonal/opposite) embeddings should result in low score and REJECT."""
    matcher = MultiCameraVehicleMatcher(accept_threshold=0.75, review_threshold=0.65)
    vec1 = create_unit_vector(100)
    vec2 = create_unit_vector(200)

    # Make vec2 orthogonal to vec1
    arr1 = np.array(vec1, dtype=np.float32)
    arr2 = np.array(vec2, dtype=np.float32)
    arr2 = arr2 - np.dot(arr1, arr2) * arr1
    arr2 = (arr2 / np.linalg.norm(arr2)).tolist()

    obs1 = CameraVehicleObservation(
        camera_id="CAM_01",
        track_id=10,
        vehicle_class="car",
        first_seen_frame=1,
        last_seen_frame=20,
        representative_embedding=vec1,
    )
    obs2 = CameraVehicleObservation(
        camera_id="CAM_02",
        track_id=20,
        vehicle_class="car",
        first_seen_frame=5,
        last_seen_frame=25,
        representative_embedding=arr2,
    )

    match = matcher.compare_pair(obs1, obs2)
    assert match.reid_similarity is not None
    assert abs(match.reid_similarity) < 0.10
    assert match.decision == "REJECT"
    assert match.matched is False


def test_03_similar_looking_vehicle_embeddings_with_ambiguous_scores():
    """3. Similar-looking vehicle embeddings resulting in ambiguous scores fall into REVIEW."""
    # Score in [0.65, 0.75) should be marked REVIEW
    matcher = MultiCameraVehicleMatcher(
        accept_threshold=0.75,
        review_threshold=0.65,
        weight_reid=0.90,
        weight_class=0.10,
    )

    # Create two vectors with cosine similarity around 0.68
    vec1 = create_unit_vector(123)
    vec_rand = create_unit_vector(456)
    arr1 = np.array(vec1, dtype=np.float32)
    arr_rand = np.array(vec_rand, dtype=np.float32)
    # Gram-Schmidt to get orthogonal component
    ortho = arr_rand - np.dot(arr1, arr_rand) * arr1
    ortho = ortho / np.linalg.norm(ortho)

    target_cos = 0.68
    arr2 = (target_cos * arr1 + np.sqrt(1.0 - target_cos ** 2) * ortho).tolist()

    obs1 = CameraVehicleObservation(
        camera_id="CAM_01",
        track_id=1,
        vehicle_class="car",
        first_seen_frame=1,
        last_seen_frame=10,
        representative_embedding=vec1,
    )
    obs2 = CameraVehicleObservation(
        camera_id="CAM_02",
        track_id=2,
        vehicle_class="car",
        first_seen_frame=20,
        last_seen_frame=30,
        representative_embedding=arr2,
    )

    match = matcher.compare_pair(obs1, obs2)
    assert match.reid_similarity is not None
    assert pytest.approx(match.reid_similarity, abs=0.02) == 0.68
    assert match.decision == "REVIEW"
    assert match.matched is False
    assert "ambiguous_review_zone" in (match.rejection_reason or "")


def test_04_different_local_track_ids_for_same_vehicle():
    """4. Different local track IDs across cameras (e.g. CAM_01 T12 and CAM_02 T7) match correctly."""
    matcher = MultiCameraVehicleMatcher(accept_threshold=0.75)
    vec = create_unit_vector(777)

    obs1 = CameraVehicleObservation(
        camera_id="CAM_01",
        track_id=12,
        vehicle_class="truck",
        first_seen_frame=10,
        last_seen_frame=40,
        representative_embedding=vec,
        plate_text="TN34L0981",
        plate_status="stable",
        plate_confidence=0.88,
    )
    obs2 = CameraVehicleObservation(
        camera_id="CAM_02",
        track_id=7,
        vehicle_class="truck",
        first_seen_frame=50,
        last_seen_frame=80,
        representative_embedding=copy.deepcopy(vec),
        plate_text="TN34L0981",
        plate_status="stable",
        plate_confidence=0.92,
    )

    match = matcher.compare_pair(obs1, obs2)
    assert match.matched is True
    assert match.decision == "ACCEPT"
    assert match.compound_a == "CAM_01_T12"
    assert match.compound_b == "CAM_02_T7"

    entities, stats = matcher.resolve_global_identities([obs1, obs2])
    assert len(entities) == 1
    assert entities[0].status == "confirmed"
    assert len(entities[0].observations) == 2


def test_05_identical_local_track_ids_for_different_vehicles():
    """5. Identical local track IDs (e.g., CAM_01 T5 and CAM_02 T5) must NOT match if appearances/plates differ."""
    matcher = MultiCameraVehicleMatcher(accept_threshold=0.75)
    vec1 = create_unit_vector(501)
    vec2 = create_unit_vector(502)

    obs1 = CameraVehicleObservation(
        camera_id="CAM_01",
        track_id=5,
        vehicle_class="bus",
        first_seen_frame=10,
        last_seen_frame=50,
        representative_embedding=vec1,
        plate_text="TN34T2858",
        plate_status="stable",
        plate_confidence=0.85,
    )
    obs2 = CameraVehicleObservation(
        camera_id="CAM_02",
        track_id=5,  # Same track ID number
        vehicle_class="car",
        first_seen_frame=10,
        last_seen_frame=50,
        representative_embedding=vec2,
        plate_text="DL01AB1234",
        plate_status="stable",
        plate_confidence=0.90,
    )

    match = matcher.compare_pair(obs1, obs2)
    # Must be rejected because compound identities CAM_01_T5 and CAM_02_T5 are distinct and conflicting
    assert match.decision == "REJECT"
    assert match.matched is False

    entities, stats = matcher.resolve_global_identities([obs1, obs2])
    assert len(entities) == 2
    assert stats["multi_camera_entities"] == 0
    assert stats["single_camera_entities"] == 2


def test_06_missing_appearance_embeddings():
    """6. Missing appearance embeddings (None) should be handled safely without crashing."""
    matcher = MultiCameraVehicleMatcher(accept_threshold=0.75)

    obs1 = CameraVehicleObservation(
        camera_id="CAM_01",
        track_id=1,
        vehicle_class="car",
        first_seen_frame=1,
        last_seen_frame=10,
        representative_embedding=None,  # Missing embedding
        plate_text="TN34F6843",
        plate_status="stable",
        plate_confidence=0.90,
    )
    obs2 = CameraVehicleObservation(
        camera_id="CAM_02",
        track_id=2,
        vehicle_class="car",
        first_seen_frame=20,
        last_seen_frame=30,
        representative_embedding=None,  # Missing embedding
        plate_text="TN34F6843",
        plate_status="stable",
        plate_confidence=0.92,
    )

    match = matcher.compare_pair(obs1, obs2)
    assert match.reid_similarity is None
    assert "plate" in match.available_evidence
    assert "reid" not in match.available_evidence
    # With plate matching 1.0 and class 1.0, normalized fusion score is 1.0
    assert match.match_score == 1.0
    assert match.decision == "ACCEPT"


def test_07_invalid_embedding_dimensions():
    """7. Vectors with invalid dimensions (e.g. 256 or 1024 instead of 512) return None and fail safely."""
    vec_good = create_unit_vector(1, dim=512)
    vec_bad_256 = [0.1] * 256
    vec_bad_1024 = [0.1] * 1024

    assert compute_reid_cosine_similarity(vec_good, vec_bad_256) is None
    assert compute_reid_cosine_similarity(vec_bad_1024, vec_good) is None
    assert compute_reid_cosine_similarity([], vec_good) is None


def test_08_nan_and_infinite_embedding_values():
    """8. Vectors containing NaN or +/-Inf must be rejected by compute_reid_cosine_similarity."""
    vec_valid = create_unit_vector(10)

    vec_nan = copy.deepcopy(vec_valid)
    vec_nan[5] = float("nan")

    vec_inf = copy.deepcopy(vec_valid)
    vec_inf[10] = float("inf")

    vec_neginf = copy.deepcopy(vec_valid)
    vec_neginf[20] = float("-inf")

    assert compute_reid_cosine_similarity(vec_valid, vec_nan) is None
    assert compute_reid_cosine_similarity(vec_inf, vec_valid) is None
    assert compute_reid_cosine_similarity(vec_nan, vec_inf) is None
    assert compute_reid_cosine_similarity(vec_neginf, vec_valid) is None


def test_09_reliable_exact_plate_agreement():
    """9. Reliable exact plate agreement provides strong multi-camera identity proof."""
    matcher = MultiCameraVehicleMatcher(accept_threshold=0.75)
    vec = create_unit_vector(99)

    obs1 = CameraVehicleObservation(
        camera_id="CAM_01",
        track_id=10,
        vehicle_class="bus",
        first_seen_frame=1,
        last_seen_frame=100,
        representative_embedding=vec,
        plate_text="TN-34 J 3606",  # Space and dash
        plate_status="stable",
        plate_confidence=0.89,
    )
    obs2 = CameraVehicleObservation(
        camera_id="CAM_03",
        track_id=15,
        vehicle_class="bus",
        first_seen_frame=50,
        last_seen_frame=150,
        representative_embedding=vec,
        plate_text="TN34J3606",
        plate_status="stable",
        plate_confidence=0.91,
    )

    match = matcher.compare_pair(obs1, obs2)
    assert match.plate_match is True
    assert match.decision == "ACCEPT"
    assert match.matched is True


def test_10_conflicting_reliable_plate_readings():
    """10. Conflicting reliable plate readings enforce hard rejection even if visual Re-ID is high."""
    matcher = MultiCameraVehicleMatcher(accept_threshold=0.75)
    # Similar appearance embedding (cosine sim ~0.85)
    vec1 = create_unit_vector(111)
    arr1 = np.array(vec1, dtype=np.float32)
    vec_rand = create_unit_vector(222)
    arr_rand = np.array(vec_rand, dtype=np.float32)
    ortho = arr_rand - np.dot(arr1, arr_rand) * arr1
    ortho = ortho / np.linalg.norm(ortho)
    target_cos = 0.85
    vec2 = (target_cos * arr1 + np.sqrt(1.0 - target_cos ** 2) * ortho).tolist()

    obs1 = CameraVehicleObservation(
        camera_id="CAM_01",
        track_id=1,
        vehicle_class="bus",
        first_seen_frame=1,
        last_seen_frame=20,
        representative_embedding=vec1,
        plate_text="TN34T2858",
        plate_status="stable",
        plate_confidence=0.88,
    )
    obs2 = CameraVehicleObservation(
        camera_id="CAM_02",
        track_id=2,
        vehicle_class="bus",
        first_seen_frame=10,
        last_seen_frame=30,
        representative_embedding=vec2,
        plate_text="TN34L0981",  # Definitely different vehicle
        plate_status="stable",
        plate_confidence=0.89,
    )

    match = matcher.compare_pair(obs1, obs2)
    assert match.plate_match is False
    assert match.decision == "REJECT"
    assert match.matched is False
    assert "conflicting_reliable_plates" in (match.rejection_reason or "")


def test_11_partial_or_low_confidence_plate_ocr():
    """11. Partial or low-confidence plate OCR must not trigger a false match or improper hard reject."""
    matcher = MultiCameraVehicleMatcher(accept_threshold=0.75)
    vec = create_unit_vector(333)

    obs1 = CameraVehicleObservation(
        camera_id="CAM_01",
        track_id=1,
        vehicle_class="car",
        first_seen_frame=1,
        last_seen_frame=10,
        representative_embedding=vec,
        plate_text="TN34",  # Short partial string (< 4 chars)
        plate_status="tentative",
        plate_confidence=0.45,
    )
    obs2 = CameraVehicleObservation(
        camera_id="CAM_02",
        track_id=2,
        vehicle_class="car",
        first_seen_frame=15,
        last_seen_frame=25,
        representative_embedding=copy.deepcopy(vec),
        plate_text="KA05M1234",
        plate_status="stable",
        plate_confidence=0.85,
    )

    p_match, note = matcher.compute_plate_agreement(
        obs1.plate_text, obs1.plate_status, obs1.plate_confidence,
        obs2.plate_text, obs2.plate_status, obs2.plate_confidence,
    )
    # Should not be a confirmed match and should not cause a hard reliable rejection
    assert p_match is None
    assert "uncertain_or_partial_plate" in (note or "")


def test_12_missing_timestamps():
    """12. Missing timestamps do not cause crashes and are handled gracefully."""
    matcher = MultiCameraVehicleMatcher(accept_threshold=0.75)
    vec = create_unit_vector(444)

    obs1 = CameraVehicleObservation(
        camera_id="CAM_01",
        track_id=1,
        vehicle_class="car",
        first_seen_frame=10,
        last_seen_frame=50,
        representative_embedding=vec,
        first_seen_timestamp=None,
        last_seen_timestamp=None,
    )
    obs2 = CameraVehicleObservation(
        camera_id="CAM_02",
        track_id=2,
        vehicle_class="car",
        first_seen_frame=20,
        last_seen_frame=60,
        representative_embedding=copy.deepcopy(vec),
        first_seen_timestamp=None,
        last_seen_timestamp=None,
    )

    match = matcher.compare_pair(obs1, obs2)
    assert match.time_delta_seconds is None
    assert match.decision == "ACCEPT"


def test_13_unsynchronized_timestamps():
    """13. Unsynchronized timestamps: frame numbers from different videos are not assumed equal."""
    matcher = MultiCameraVehicleMatcher(accept_threshold=0.75)
    vec = create_unit_vector(555)

    # Frame 100 in CAM_01 and Frame 100 in CAM_02 without shared clock
    obs1 = CameraVehicleObservation(
        camera_id="CAM_01",
        track_id=1,
        vehicle_class="car",
        first_seen_frame=100,
        last_seen_frame=150,
        representative_embedding=vec,
        first_seen_timestamp=1700000000.0,
        last_seen_timestamp=1700000010.0,
    )
    obs2 = CameraVehicleObservation(
        camera_id="CAM_02",
        track_id=2,
        vehicle_class="car",
        first_seen_frame=100,
        last_seen_frame=150,
        representative_embedding=copy.deepcopy(vec),
        first_seen_timestamp=1700000100.0,
        last_seen_timestamp=1700000110.0,
    )

    match = matcher.compare_pair(obs1, obs2)
    # Time delta calculated from real timestamps (1700000100 - 1700000010 = 90s)
    assert match.time_delta_seconds == 90.0
    assert match.decision == "ACCEPT"


def test_14_duplicate_global_identity_assignments():
    """14. Every observation belongs to exactly one global entity with no duplicate assignments."""
    matcher = MultiCameraVehicleMatcher(accept_threshold=0.75)
    vec1 = create_unit_vector(1)
    vec2 = create_unit_vector(2)

    obs_list = [
        CameraVehicleObservation("CAM_01", 1, "car", 1, 10, vec1),
        CameraVehicleObservation("CAM_02", 2, "car", 2, 12, copy.deepcopy(vec1)),
        CameraVehicleObservation("CAM_03", 3, "bus", 5, 20, vec2),
        CameraVehicleObservation("CAM_01", 4, "bus", 6, 22, copy.deepcopy(vec2)),
    ]

    entities, stats = matcher.resolve_global_identities(obs_list)
    assert len(entities) == 2

    # Check each compound_id appears in exactly one entity
    seen_compounds = set()
    for entity in entities:
        for obs_rec in entity.observations:
            cid = obs_rec["compound_id"]
            assert cid not in seen_compounds, f"Duplicate assignment of {cid}"
            seen_compounds.add(cid)

    assert len(seen_compounds) == 4


def test_15_conflicting_camera_local_track_assignments():
    """15. Two tracks from the same camera must never be merged into the same global entity (Camera Exclusivity)."""
    matcher = MultiCameraVehicleMatcher(accept_threshold=0.75)
    vec = create_unit_vector(88)

    # Both tracks are from CAM_01
    obs1 = CameraVehicleObservation("CAM_01", 1, "car", 1, 10, vec)
    obs2 = CameraVehicleObservation("CAM_01", 2, "car", 15, 25, copy.deepcopy(vec))

    match = matcher.compare_pair(obs1, obs2)
    assert match.decision == "REJECT"
    assert match.rejection_reason == "same_camera_prohibition"

    entities, stats = matcher.resolve_global_identities([obs1, obs2])
    assert len(entities) == 2
    assert stats["multi_camera_entities"] == 0


def test_16_unmatched_track_initialization():
    """16. Unmatched tracks receive independent canonical Global Vehicle IDs (GV_xxxxxx)."""
    matcher = MultiCameraVehicleMatcher(accept_threshold=0.75)
    vec1 = create_unit_vector(10)
    vec2 = create_unit_vector(20)

    obs1 = CameraVehicleObservation("CAM_01", 1, "car", 1, 10, vec1)
    obs2 = CameraVehicleObservation("CAM_02", 2, "bus", 2, 12, vec2)

    entities, stats = matcher.resolve_global_identities([obs1, obs2])
    assert len(entities) == 2
    assert all(e.status == "single_camera" for e in entities)
    assert entities[0].global_vehicle_id.startswith("GV_")
    assert entities[1].global_vehicle_id.startswith("GV_")
    assert entities[0].global_vehicle_id != entities[1].global_vehicle_id


def test_17_ambiguous_candidate_handling():
    """17. Ambiguous candidates are flagged for review and not automatically merged."""
    matcher = MultiCameraVehicleMatcher(accept_threshold=0.75, review_threshold=0.65)
    vec1 = create_unit_vector(701)
    arr1 = np.array(vec1, dtype=np.float32)
    vec_rand = create_unit_vector(702)
    arr_rand = np.array(vec_rand, dtype=np.float32)
    ortho = arr_rand - np.dot(arr1, arr_rand) * arr1
    ortho = ortho / np.linalg.norm(ortho)

    target_cos = 0.69
    arr2 = (target_cos * arr1 + np.sqrt(1.0 - target_cos ** 2) * ortho).tolist()

    obs1 = CameraVehicleObservation("CAM_01", 1, "car", 1, 10, vec1)
    obs2 = CameraVehicleObservation("CAM_02", 2, "car", 15, 25, arr2)

    matches = matcher.match_all_pairs([obs1, obs2])
    assert len(matches) == 1
    assert matches[0].decision == "REVIEW"

    entities, stats = matcher.resolve_global_identities([obs1, obs2], matches=matches)
    assert stats["review_matches"] == 1
    assert stats["accepted_matches"] == 0
    # They should not be merged because candidate was in REVIEW
    assert len(entities) == 2
    assert stats["multi_camera_entities"] == 0


def test_18_contradictory_evidence_during_global_identity_merging():
    """18. Anti-Poisoning: Contradictory evidence (e.g. conflicting plates) blocks transitive cluster merging."""
    matcher = MultiCameraVehicleMatcher(accept_threshold=0.75)
    vec = create_unit_vector(900)

    # obs_a and obs_b have identical embeddings and match
    obs_a = CameraVehicleObservation(
        "CAM_01", 1, "car", 1, 10, vec,
        plate_text="TN34A1111", plate_status="stable", plate_confidence=0.90,
    )
    # obs_b has no plate
    obs_b = CameraVehicleObservation(
        "CAM_02", 2, "car", 15, 25, copy.deepcopy(vec),
        plate_text=None, plate_status="unknown",
    )
    # obs_c has a conflicting plate
    obs_c = CameraVehicleObservation(
        "CAM_03", 3, "car", 30, 40, copy.deepcopy(vec),
        plate_text="TN34B9999", plate_status="stable", plate_confidence=0.90,
    )

    matches = matcher.match_all_pairs([obs_a, obs_b, obs_c])
    # Pair A-C must be REJECT due to conflicting reliable plates
    ac_match = [m for m in matches if (m.compound_a == "CAM_01_T1" and m.compound_b == "CAM_03_T3") or
                                      (m.compound_a == "CAM_03_T3" and m.compound_b == "CAM_01_T1")][0]
    assert ac_match.decision == "REJECT"
    assert "conflicting_reliable_plates" in (ac_match.rejection_reason or "")

    entities, stats = matcher.resolve_global_identities([obs_a, obs_b, obs_c], matches=matches)
    # Verify that A and C are NEVER placed in the same cluster
    for entity in entities:
        cids = [o["compound_id"] for o in entity.observations]
        assert not ("CAM_01_T1" in cids and "CAM_03_T3" in cids), "Anti-poisoning failed: conflicting plates merged!"


def test_19_three_camera_matching_consistency():
    """19. A vehicle traversing 3 cameras (CAM_01 -> CAM_02 -> CAM_03) forms a consistent 3-camera entity."""
    matcher = MultiCameraVehicleMatcher(accept_threshold=0.75)
    vec = create_unit_vector(999)

    obs1 = CameraVehicleObservation("CAM_01", 10, "truck", 10, 40, vec, plate_text="TN34L0981", plate_status="stable", plate_confidence=0.9)
    obs2 = CameraVehicleObservation("CAM_02", 20, "truck", 50, 80, copy.deepcopy(vec), plate_text="TN34L0981", plate_status="stable", plate_confidence=0.9)
    obs3 = CameraVehicleObservation("CAM_03", 30, "truck", 90, 120, copy.deepcopy(vec), plate_text="TN34L0981", plate_status="stable", plate_confidence=0.9)

    entities, stats = matcher.resolve_global_identities([obs1, obs2, obs3])
    assert len(entities) == 1
    assert entities[0].evidence_summary["camera_count"] == 3
    assert set(entities[0].evidence_summary["camera_list"]) == {"CAM_01", "CAM_02", "CAM_03"}
    assert stats["multi_camera_entities"] == 1


def test_20_deterministic_output_for_repeatable_input_data():
    """20. Running matching twice on identical inputs produces bit-for-bit identical results."""
    matcher1 = MultiCameraVehicleMatcher(accept_threshold=0.75)
    matcher2 = MultiCameraVehicleMatcher(accept_threshold=0.75)

    vec1 = create_unit_vector(111)
    vec2 = create_unit_vector(222)
    obs_list = [
        CameraVehicleObservation("CAM_01", 1, "car", 1, 10, vec1, plate_text="ABC1234", plate_status="stable", plate_confidence=0.8),
        CameraVehicleObservation("CAM_02", 2, "car", 5, 15, copy.deepcopy(vec1), plate_text="ABC1234", plate_status="stable", plate_confidence=0.8),
        CameraVehicleObservation("CAM_03", 3, "bus", 20, 30, vec2),
    ]

    matches1 = matcher1.match_all_pairs(obs_list)
    matches2 = matcher2.match_all_pairs(obs_list)
    entities1, stats1 = matcher1.resolve_global_identities(obs_list, matches1)
    entities2, stats2 = matcher2.resolve_global_identities(obs_list, matches2)

    assert [m.to_dict() for m in matches1] == [m.to_dict() for m in matches2]
    assert [e.to_dict() for e in entities1] == [e.to_dict() for e in entities2]
    assert stats1 == stats2


def test_21_backend_ai_contracts_compatibility():
    """21. Validates strict schema conformance with backend Pydantic models (extra='forbid')."""
    matcher = MultiCameraVehicleMatcher(accept_threshold=0.75)
    vec = create_unit_vector(50)

    obs1 = CameraVehicleObservation("CAM_01", 1, "car", 1, 10, vec, plate_text="TN01A1234", plate_status="stable", plate_confidence=0.85)
    obs2 = CameraVehicleObservation("CAM_02", 2, "car", 5, 15, copy.deepcopy(vec), plate_text="TN01A1234", plate_status="stable", plate_confidence=0.85)

    match = matcher.compare_pair(obs1, obs2)
    contract_match = match.to_contract_dict()
    # Validate Pydantic model parsing
    pydantic_match = CrossCameraMatchInput.model_validate(contract_match)
    assert pydantic_match.camera_a == "CAM_01"
    assert pydantic_match.matched is True

    entities, _ = matcher.resolve_global_identities([obs1, obs2])
    contract_entity = entities[0].to_contract_dict()
    # Validate Pydantic model parsing
    pydantic_entity = GlobalVehicleInput.model_validate(contract_entity)
    assert pydantic_entity.global_vehicle_id.startswith("GV_")
    assert len(pydantic_entity.observations) == 2


# ---------------------------------------------------------------------------
# Phase 04 Regression Tests (AI-01 & Cross-Camera Matching Consistency)
# ---------------------------------------------------------------------------

def test_22_class_only_without_plate_or_embedding_rejected_in_both_matchers():
    """Same class with no plate and no embedding must REJECT (never match_score=1.0)."""
    matcher = MultiCameraVehicleMatcher(accept_threshold=0.75)
    obs1 = CameraVehicleObservation("CAM_01", 1, "car", 1, 10, None)
    obs2 = CameraVehicleObservation("CAM_02", 2, "car", 15, 25, None)

    match = matcher.compare_pair(obs1, obs2)
    assert match.matched is False
    assert match.decision == "REJECT"
    assert match.match_score == 0.0
    assert match.reid_similarity is None
    assert match.plate_match is None
    assert match.available_evidence == ["class"]
    assert match.rejection_reason == "insufficient_identity_evidence_class_only"

    # Also ensure compute_fusion_score itself does not inflate class-only to 1.0
    fusion_score, fusion_ev = matcher.compute_fusion_score(None, None, 1.0)
    assert fusion_score == 0.0
    assert fusion_ev == ["class"]

    # Legacy CrossCameraMatcher must enforce the same guard
    legacy_matcher = CrossCameraMatcher(match_threshold=0.75)
    l_obs1 = LegacyCameraObservation("CAM_01", 1, "car", 1, 10, None, "unknown", 0.0, None)
    l_obs2 = LegacyCameraObservation("CAM_02", 2, "car", 15, 25, None, "unknown", 0.0, None)
    l_match = legacy_matcher.compare_pair(l_obs1, l_obs2)
    assert l_match.matched is False
    assert l_match.decision == "REJECT"
    assert l_match.match_score == 0.0
    assert l_match.rejection_reason == "insufficient_identity_evidence_class_only"


def test_23_below_threshold_appearance_plus_same_class_rejected():
    """Below-threshold Re-ID similarity + same class without plate must not ACCEPT."""
    matcher = MultiCameraVehicleMatcher(accept_threshold=0.75, review_threshold=0.65, min_reid_for_accept=0.65)
    vec1 = create_unit_vector(101)
    vec_rand = create_unit_vector(102)
    arr1 = np.array(vec1, dtype=np.float32)
    arr_r = np.array(vec_rand, dtype=np.float32)
    ortho = arr_r - np.dot(arr1, arr_r) * arr1
    ortho = ortho / np.linalg.norm(ortho)
    # Cosine similarity = 0.40 -> fusion (0.6*0.4 + 0.1*1.0)/0.7 = 0.4857 < 0.65
    vec2 = (0.40 * arr1 + math.sqrt(1.0 - 0.40 ** 2) * ortho).tolist()

    obs1 = CameraVehicleObservation("CAM_01", 1, "car", 1, 10, vec1)
    obs2 = CameraVehicleObservation("CAM_02", 2, "car", 15, 25, vec2)
    match = matcher.compare_pair(obs1, obs2)
    assert match.matched is False
    assert match.decision == "REJECT"

    legacy_matcher = CrossCameraMatcher(match_threshold=0.75)
    l1 = LegacyCameraObservation("CAM_01", 1, "car", 1, 10, None, "unknown", 0.0, vec1)
    l2 = LegacyCameraObservation("CAM_02", 2, "car", 15, 25, None, "unknown", 0.0, vec2)
    l_match = legacy_matcher.compare_pair(l1, l2)
    assert l_match.matched is False
    assert l_match.decision == "REJECT"


def test_24_invalid_zero_norm_and_malformed_embeddings_handled_safely():
    """Empty, zero-norm, malformed, and non-finite embeddings are treated as unavailable."""
    vec_good = create_unit_vector(201)
    vec_zero = [0.0] * EMBEDDING_DIM
    vec_malformed = [["bad"]] * 512

    assert compute_reid_cosine_similarity(vec_good, vec_zero) is None
    assert compute_reid_cosine_similarity(vec_good, vec_malformed) is None
    assert legacy_compute_reid_cosine_similarity(vec_good, vec_zero) is None
    assert legacy_compute_reid_cosine_similarity(vec_good, vec_malformed) is None
    assert legacy_compute_reid_cosine_similarity([], vec_good) is None

    matcher = MultiCameraVehicleMatcher()
    obs1 = CameraVehicleObservation("CAM_01", 1, "car", 1, 10, vec_good)
    obs2 = CameraVehicleObservation("CAM_02", 2, "car", 15, 25, vec_zero)
    match = matcher.compare_pair(obs1, obs2)
    assert match.matched is False
    assert match.decision == "REJECT"
    assert match.match_score == 0.0
    assert match.rejection_reason == "insufficient_identity_evidence_class_only"


def test_25_valid_appearance_and_plate_policies_preserved_in_legacy_matcher():
    """Legacy CrossCameraMatcher accepts valid appearance/plate matches and rejects conflicting plates."""
    legacy_matcher = CrossCameraMatcher(match_threshold=0.75)
    vec = create_unit_vector(301)

    # Appearance-supported
    a1 = LegacyCameraObservation("CAM_01", 1, "car", 1, 10, None, "unknown", 0.0, vec)
    a2 = LegacyCameraObservation("CAM_02", 2, "car", 15, 25, None, "unknown", 0.0, copy.deepcopy(vec))
    res_app = legacy_matcher.compare_pair(a1, a2)
    assert res_app.matched is True
    assert res_app.decision == "ACCEPT"

    # Plate-supported (missing embedding)
    p1 = LegacyCameraObservation("CAM_01", 1, "car", 1, 10, "TN38AB1234", "stable", 0.9, None)
    p2 = LegacyCameraObservation("CAM_02", 2, "car", 15, 25, "TN38AB1234", "stable", 0.9, None)
    res_plate = legacy_matcher.compare_pair(p1, p2)
    assert res_plate.matched is True
    assert res_plate.decision == "ACCEPT"

    # Conflicting plates even with identical embedding -> REJECT
    c1 = LegacyCameraObservation("CAM_01", 1, "car", 1, 10, "TN38AB1234", "stable", 0.9, vec)
    c2 = LegacyCameraObservation("CAM_02", 2, "car", 15, 25, "TN07CY2784", "stable", 0.9, copy.deepcopy(vec))
    res_conflict = legacy_matcher.compare_pair(c1, c2)
    assert res_conflict.matched is False
    assert res_conflict.decision == "REJECT"
    assert res_conflict.rejection_reason == "conflicting_plates"


def test_26_temporal_ordering_directed_vs_unordered_and_incomparable_timestamps():
    """
    - Directed transition (directed=True) with impossible timestamp order -> REJECT.
    - Unordered candidate pair (directed=False / match_all_pairs) with negative delta -> NOT blindly rejected.
    - Missing or non-finite (NaN) timestamps -> handled explicitly with time_delta_seconds=None.
    """
    matcher = MultiCameraVehicleMatcher(accept_threshold=0.75)
    vec = create_unit_vector(401)

    earlier = CameraVehicleObservation(
        "CAM_01", 1, "car", 1, 10, vec,
        first_seen_timestamp=1700000000.0, last_seen_timestamp=1700000010.0,
    )
    later = CameraVehicleObservation(
        "CAM_02", 2, "car", 20, 30, copy.deepcopy(vec),
        first_seen_timestamp=1700000050.0, last_seen_timestamp=1700000060.0,
    )

    # Unordered pair: (later, earlier) has negative delta, must NOT be blindly rejected
    unordered = matcher.compare_pair(later, earlier, directed=False)
    assert unordered.time_delta_seconds == -60.0
    assert unordered.matched is True
    assert unordered.decision == "ACCEPT"

    # match_all_pairs with reversed list order must still link valid vehicle
    entities, stats = matcher.resolve_global_identities([later, earlier])
    assert len(entities) == 1
    assert stats["multi_camera_entities"] == 1

    # Directed transition (later -> earlier) establishes impossible temporal order -> REJECT
    impossible_dir = matcher.compare_pair(later, earlier, directed=True)
    assert impossible_dir.matched is False
    assert impossible_dir.decision == "REJECT"
    assert "impossible_temporal_order" in (impossible_dir.rejection_reason or "")

    # Incomparable (NaN) timestamp does not crash or falsely reject
    bad_ts = CameraVehicleObservation(
        "CAM_02", 3, "car", 20, 30, copy.deepcopy(vec),
        first_seen_timestamp=float("nan"), last_seen_timestamp=float("nan"),
    )
    incomp = matcher.compare_pair(earlier, bad_ts, directed=True)
    assert incomp.time_delta_seconds is None
    assert incomp.matched is True
