# NETRA Phase 04 — Cross-Camera Vehicle Matching Fix Report

## 1. Root Cause
In both `tracking/cross_camera_reid.py` (`MultiCameraVehicleMatcher`) and `tracking/cross_camera_matching.py` (`CrossCameraMatcher`), `compute_fusion_score` dynamically normalized weights across only the non-`None` modalities:
- When visual Re-ID embeddings (`reid_similarity = None`) and plate readings (`plate_match = None`) were both unavailable, `"class"` became the sole remaining modality (`weight_class = 0.10`).
- Dynamic normalization divided `0.10 * 1.0 / 0.10 = 1.0`, producing `match_score = 1.0` (`>= 0.75`).
- `MultiCameraVehicleMatcher.compare_pair` only enforced `min_reid_for_accept` when `reid_sim is not None`, and `CrossCameraMatcher.compare_pair` lacked both an identity-evidence gate and a Re-ID acceptance floor, causing same-class pairs with zero identity evidence to be accepted as `ACCEPT` / `matched=True`.
- Additionally, `tracking/cross_camera_matching.py`'s `compute_reid_cosine_similarity` did not validate 1-D `(512,)` shape, zero-norm vectors, or malformed non-numeric inputs cleanly, and neither module enforced directed temporal ordering when source/target transition direction and comparable timestamps were established.

---

## 2. Files Changed
- `tracking/cross_camera_reid.py`
  - Added `_finite_timestamp` and `evaluate_temporal_order(obs_a, obs_b, directed=False)`.
  - Updated `compute_fusion_score` to return `(0.0, ["class"])` whenever both `reid_sim` and `plate_match` are `None` (never inflating missing evidence to `1.0`).
  - Updated `MultiCameraVehicleMatcher.compare_pair(..., directed=False)` with:
    - Directed temporal-order rejection **only** when `directed=True` and comparable finite timestamps are established (never rejecting unordered candidate pairs for a negative `time_delta_seconds`).
    - Identity-evidence gate requiring `"reid"` and/or `"plate"` (`insufficient_identity_evidence_class_only`, `match_score=0.0`, `decision="REJECT"`, `matched=False`).
- `tracking/cross_camera_matching.py`
  - Added optional `first_seen_timestamp` / `last_seen_timestamp` fields to `CameraVehicleObservation`, plus `decision`, `rejection_reason`, and `time_delta_seconds` fields (with defaults) to `MatchExplanation`.
  - Hardened `compute_reid_cosine_similarity` to validate `(512,)` shape, finite values, non-zero norm (`>= 1e-6`), L2-normalization, and conversion errors.
  - Updated `compute_fusion_score` and `CrossCameraMatcher.compare_pair(..., directed=False)` to enforce the same no-class-only, `min_reid_for_accept` (`0.65`), conflicting-plate, incompatible-class, and directed timestamp guards.
  - Passed `directed=True` from `CrossCameraMatcher.resolve_global_identities` where `obs_a -> obs_b` ordering is established.
- `tests/test_cross_camera_reid.py`
  - Added Phase 04 regression tests (`test_22` through `test_26`).

Frontend, map, authentication, upload handling, backend schemas, database, and AI model weights were **not** modified.

---

## 3. Acceptance Policy Before vs. After

| Case | Before | After |
| --- | --- | --- |
| Same class, no embedding, no plate | `match_score = 1.0`, `ACCEPT` (`matched=True`) | `match_score = 0.0`, `REJECT` (`insufficient_identity_evidence_class_only`) |
| Missing/invalid/zero-norm embedding + no plate | Zero-norm returned `0.0` in legacy matcher; `None` bypassed in `cross_camera_reid.py` | Treated as unavailable (`None`); rejected if no plate evidence |
| Below-threshold Re-ID + same class (no plate) | `CrossCameraMatcher` lacked `min_reid_for_accept` | Rejected / held (`REVIEW` in `reid` if in `[0.65, 0.75)` or below `min_reid_for_accept`; `REJECT` below threshold) |
| Valid appearance-supported match | `ACCEPT` | Preserved (`ACCEPT`) |
| Valid reliable plate-supported match (missing embedding) | `ACCEPT` | Preserved (`ACCEPT`) |
| Conflicting reliable plates | Hard `REJECT` | Preserved (`REJECT` with explicit reason) |
| Directed impossible timestamps (`directed=True`, `first_b < last_a`) | Not enforced | `REJECT` (`impossible_temporal_order...`) |
| Unordered pair (`directed=False`) with negative delta | Computed `time_delta_seconds`, not rejected | Not blindly rejected; `time_delta_seconds` still reported |
| Missing or non-finite (`NaN`/`Inf`) timestamps | Raw subtraction / skipped | Handled explicitly as `time_delta_seconds=None` (incomparable) |

---

## 4. Test Commands and Actual Results
- Command run:
  ```powershell
  $env:PYTHONPATH = 'backend'; .\venv\Scripts\python.exe -m pytest tests\test_cross_camera_reid.py tests\test_class_stability.py tests\test_plate_association.py -v --tb=short
  ```
- Result: **56 passed in 2.88s** (`26/26` in `test_cross_camera_reid.py`, `12/12` in `test_class_stability.py`, `18/18` in `test_plate_association.py`), zero GPU inference or database access used.

---

## 5. Remaining Limitations
- Unit tests use isolated synthetic fixtures (`512-D` random unit vectors, mocked plate/class records) and **do not establish real-world cross-camera accuracy, precision, or recall**.
- Real-world multi-camera evaluation remains blocked by lack of synchronized ground-truth multi-camera datasets and the `CAM_02` vs `CAM_03` video/job mapping issue noted in `NETRA_EXISTING_PROJECT_AUDIT.md`.
- Other ad-hoc matchers noted in `NETRA_EXISTING_PROJECT_AUDIT.md` (`AI-05`: `scripts/inference/run_real_multicamera_test.py`, `scripts/evaluation/eval_checkpoint4_reid_crosscamera.py`) were not consolidated in this phase.
- Physical camera topology / travel-time bounds (`CAM_01 -> CAM_02 -> CAM_03`) are not enforced yet when clocks are unsynchronized.

---

## 6. Historical Data Requiring Later Review
- Existing stored records in PostgreSQL (`cross_camera_matches`, `global_vehicles`) and previously generated JSON artifacts (e.g., `runs/checkpoint10d/cross_camera_matches.json`, `accepted_identity_links.json`, `runs/cross_camera/`) were **not** modified or regenerated.
- Per `NETRA_EXISTING_PROJECT_AUDIT.md`, `63 / 312` (`20.2%`) of previously accepted links in `runs/checkpoint10d/accepted_identity_links.json` had `available_evidence == ["class"]` and `match_score == 1.0`. Those historical links and any corresponding stored database entities remain invalid until explicitly audited, quarantined, or recomputed in a later data-repair phase.
