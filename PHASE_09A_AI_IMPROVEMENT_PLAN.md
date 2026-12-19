# Phase 09A — AI Improvement Plan (Roadmap for Phases 09B–09D)

Based strictly on confirmed Phase 09A audit findings and baseline measurements (`18.18%` end-to-end exact OCR match on `n=11` GT test images, `45.45%` plate detection precision, `0.79 FPS` end-to-end throughput, and fragmented cross-camera matching).

---

## Phase 09B — OCR & Plate Pipeline Improvements (Priority 1)

| # | Improvement | Target File(s) | Technical Change | Expected Benefit | Risk |
|---|---|---|---|---|---|
| 1 | **Remove non-format fallback acceptance** | `tracking/unified_vehicle_pipeline.py` (`update_plate_aggregation`) | Remove/gate the `else` fallback so strings failing `valid_format` (e.g. `"ONDUTY"`, `"WN04"`) cannot become `plate_text` with `plate_status="tentative"`. | Eliminates false plates like `ONDUTY` from entering `GlobalVehicle`. | Low |
| 2 | **Strict state-code validation & Bharat Series support** | `ocr/license_plate_ocr.py` (`disambiguate_indian_plate`) | Require `cand_state in INDIAN_STATE_CODES` for disambiguated candidates (blocking invalid `"LI"` in `LI0AN2614`) and add `22BH...` regex. | Prevents invalid state substitutions from passing `valid_format=True`. | Low |
| 3 | **2-row Indian plate handling & crop quality gating** | `ocr/license_plate_ocr.py`, `tracking/plate_cropper.py` | Raise `min_crop_size` from `(15,8)` to `(40,14)` + blur check (Laplacian variance); detect aspect ratio (`w / h < 2.2`) to split 2-row plates horizontally or enable text detection (`det=True` fallback) for square/2-row crops. | Fixes `TN38BW1139`→`IN38BW` and `TN66U8215`→`TN6608` row drops. | Medium (CPU latency if `det=True` runs often — gate strictly by aspect ratio / fallback) |
| 4 | **Plate crop margin expansion & plate-detector FP filtering** | `tracking/unified_vehicle_pipeline.py` | Add small horizontal padding (`5–8%`) before cropping from frame so trailing digits (`MH14EU349[8]`, `TN99F237[8]`) are not clipped; filter plate detections not associated to any vehicle track (`PlateVehicleAssociator`) or raise `plate_conf` after tuning. | Improves `det_precision` (`45.45%`) and stops right-edge digit clipping. | Low |
| 5 | **Canonical `0–1` OCR confidence persistence** | `backend/app/services/ingest_service.py` | Ensure all newly ingested `ocr_confidence` / `plate_confidence` values are validated `[0.0, 1.0]` with `confidence_scale="0-1"`. | Eliminates mixed confidence scales in future DB rows. | Low |

---

## Phase 09C — Cross-Camera Matching & Pipeline Consolidation (Priority 2)

| # | Improvement | Target File(s) | Technical Change | Expected Benefit | Risk |
|---|---|---|---|---|---|
| 1 | **Consolidate to single canonical matcher** | `tracking/cross_camera_reid.py`, `tracking/cross_camera_matching.py`, `scripts/inference/process_uploaded_videos.py` | Route all callers through `tracking/cross_camera_reid.py` (which already enforces Phase 04 class-only guard, NaN/zero-norm safety, and tiered `ACCEPT`/`REVIEW`/`REJECT`). | Eliminates conflicting `0.65` vs `0.75` thresholds and un-audited matcher drift. | Medium |
| 2 | **Wire cross-camera matching into Video Lab ingestion** | `backend/app/services/ingest_service.py`, `backend/app/api/v1/video_testing.py` | After persisting `VehicleObservation`, match unplated/tentative tracks against recent observations from **other** cameras using `cross_camera_reid.py` + `CameraTransition` temporal feasibility, persisting `CrossCameraMatch.global_vehicle_id` and `GlobalVehicle`. | Fixes `363` unlinked observations and `829` NULL-`global_vehicle_id` matches for future uploads. | Medium |
| 3 | **Sync `configs/default_config.yaml` with active weights** | `configs/default_config.yaml` | Update stale paths (`yolov8n.pt`, `osnet_x0_25.pth`) to the active UVH-26, 50ep plate, and OSNet-AIN weights. | Single source of truth for model paths. | Low |

---

## Phase 09D — Ground-Truth Validation & Benchmarks (Priority 3)

### Required Datasets Before Phase 09D Sign-off
1. **OCR Evaluation Set (`>= 100` annotated Indian plate crops):** Expand beyond the `11` GT-in-filename images in `datasets/indian_license_plate_clean/test/` (include 1-row, 2-row, tilted, and low-light plates).
2. **Genuine Multi-Camera Video Pair (`>= 2` physically separate cameras):** Synchronized clips with overlapping vehicle traffic and manually verified cross-camera vehicle IDs (cannot reuse temporally sliced single-camera footage).

### Acceptance Criteria for Phase 09D
- **OCR:** Exact plate match `>= 70%`, CER `<= 10%`, false-plate acceptance (`ONDUTY`-style non-plates) `0%`, plate detection precision `>= 75%`.
- **Cross-Camera Matching:** Precision `>= 85%`, Recall `>= 75%`, `0` class-only accepts, `100%` of accepted `CrossCameraMatch` rows linked to a non-null `global_vehicle_id`.
- **Database Integrity:** `0` broken foreign keys, `0` duplicate `(job_id, camera_id, track_id)` ingestions, `100%` `[0,1]` confidence compliance on new rows.

