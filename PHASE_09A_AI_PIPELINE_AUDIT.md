# Phase 09A — Existing AI Pipeline Audit

**Audit Scope:** Read-only architecture and source-code audit of NETRA's AI/CV pipeline.  
**Database Integrity:** Zero modifications to schemas, weights, thresholds, or `Netra` records.

---

## 1. Complete AI Component Inventory

| Component | Source Files | Model / Algorithm | Weights / Config | Input → Output | Thresholds & Params | Status | Known Limitations |
|---|---|---|---|---|---|---|---|
| **Vehicle Detection & Classification** | `tracking/unified_vehicle_pipeline.py` | Ultralytics YOLOv8n (UVH-26) | `runs/vehicle_detection/vehicle_yolov8n_uvh26/weights/best.pt` | BGR frame → bbox `[x1,y1,x2,y2]`, class (`car, motorcycle, auto_rickshaw, bus, truck, van`), conf `[0,1]` | `vehicle_conf=0.40`, temporal class voting (`min_class_observations=3`, `min_class_stability=0.60`, `class_hysteresis=1.05`) | **Implemented & Active** | `configs/default_config.yaml` still lists `models/yolov8n.pt` (stale); class names differ in casing from legacy DB rows (`Car`, `Sedan`, `Commercial SUV`) |
| **Single-Camera Tracking** | `tracking/unified_vehicle_pipeline.py`, `tracking/tracker_config.yaml` | ByteTrack (Ultralytics `.track()`) | `tracking/tracker_config.yaml` | Detections → local `track_id` | `track_high_thresh=0.40`, `track_low_thresh=0.10`, `new_track_thresh=0.45`, `track_buffer=30`, `match_thresh=0.80`, `fuse_score=True` | **Implemented & Active** | Local `track_id` only; IDs reset per video/camera |
| **License Plate Detection** | `tracking/unified_vehicle_pipeline.py` | Ultralytics YOLOv8n (50ep plate detector) | `runs/detect/runs/plate_detection/vehicle_plate_yolov8n_50ep/weights/best.pt` | Full BGR frame (`imgsz=1280`) → plate bboxes + conf | `plate_conf=0.35` | **Implemented & Active** | High FP rate (`det_precision=0.4545` on test GT subset); `configs/default_config.yaml` lists stale `models/yolov8n-plate.pt` |
| **Plate-to-Vehicle Association** | `tracking/plate_vehicle_associator.py` | `PlateVehicleAssociator` (IoP + vertical/horiz/scale priors + temporal memory) | Built-in defaults | Plate boxes + vehicle tracks → 1-to-1 `(plate, track_id)` | `min_association_score=0.45`, `ambiguity_margin=0.05`, `temporal_expiry_frames=30` | **Implemented & Active** | None critical observed in unit tests |
| **Plate Cropper** | `tracking/plate_cropper.py` | `PlateEvidenceCropper` | `crop_confidence_threshold=0.50`, `min_crop_size=(15,8)` | Raw frame + bbox → clipped JPEG crop | `min_crop_size=(15,8)` | **Implemented & Active** | Minimum crop size `15x8` allows unreadable low-res crops into OCR |
| **License Plate OCR** | `ocr/license_plate_ocr.py` | PaddleOCR (`det=False, rec=True, cls=True`, `enable_mkldnn=False`, CPU) | PaddleOCR default `en` weights | BGR crop → `{text, confidence, raw_text, valid_format}` | `confidence_threshold=0.50`, `target_height=48`, `padding_ratio=0.08`, CLAHE `clip=1.5` | **Implemented & Active** | `det=False` single-line recognition drops a row on 2-row Indian plates; `18.9s` cold init; `612.5ms/crop` CPU latency; no perspective/deblurring |
| **Plate Normalization & Disambiguation** | `ocr/license_plate_ocr.py`, `backend/app/services/ingest_service.py` | `clean_plate_text`, `disambiguate_indian_plate`, `BASELINE_INDIAN_PLATE_REGEX` | Built-in `INDIAN_STATE_CODES` (used only as `-0.5` bonus) | Raw text → `(cleaned_text, valid_format)` | `^[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{4}$` | **Implemented & Active** | State code check is a soft bonus, not a gate (accepts `"LI0AN2614"`); omits Bharat Series (`22BH...`); `update_plate_aggregation` fallback accepts non-format strings like `"ONDUTY"` |
| **Re-ID Feature Extraction** | `reid/vehicle_reid.py`, `reid/osnet_ain.py` | OSNet-AIN `x1_0` (pure PyTorch) | `weights/osnet_ain_x1_0_vehicle_reid.pt` (`208x208` input) | Vehicle crop → L2-normalized `512-D` float vector | `reid_interval=10` frames | **Implemented & Active** | `configs/default_config.yaml` lists stale `models/osnet_x0_25.pth`; `weights/osnet_ain_x1_0_vehicle_reid.onnx` also present on disk |
| **Cross-Camera Matching & Global ID** | `tracking/cross_camera_reid.py`, `tracking/cross_camera_matching.py`, `scripts/inference/process_uploaded_videos.py` | Cosine Re-ID + Plate + Class fusion | `cross_camera_reid.py`: accept `0.75`, review `0.65`; `process_uploaded_videos.py`: `0.65` | Pairwise tracks → `CrossCameraMatch`, `GV_xxxxxx` | Weights: `0.60` Re-ID, `0.30` Plate, `0.10` Class (`cross_camera_reid.py`) | **Fragmented (3 implementations)** | **Not invoked by live Video Lab uploads** (`run_video_testing_pipeline.py` → `ingest_tracks` resolves `GlobalVehicle` by plate only, leaving unplated tracks `global_vehicle_id=NULL`). `process_uploaded_videos.py` saved `829` matches with `global_vehicle_id=NULL`. |
| **Trajectory Reconstruction** | `trajectory/trajectory_reconstruction.py`, `backend/app/services/trajectory_service.py` | Haversine distance + speed feasibility | `configs/cameras.yaml` | Ordered observations → `VehicleTrajectory`, `TrajectorySegment` | Speed limit feasibility check | **Implemented (offline)** | Uses synthetic timestamps on `test_2.mp4` segments, causing `13/24` infeasible segments; `47/63` zero-distance trajectories |
| **Route Prediction** | `analytics/route_prediction.py` | Empirical `CameraTransition` frequency baseline | DB `camera_transitions` / JSON | `(global_vehicle_id, current_camera)` → next-camera probs | Min history count | **Implemented (offline baseline)** | Only `2` rows in `Netra`; no live update hook on upload |
| **VLM & Incident Detector** | `tracking/vlm_analyzer.py`, `tracking/incident_detector.py` | Florence-2-base (`models/vlm/florence-2-base/model.safetensors`), collision heuristic | Local safetensors | Frame/crops → captions / alerts | Disabled by default in `run_video_testing_pipeline.py` | **Inactive in Video Lab** | Imported in `unified_vehicle_pipeline.py` but not enabled in live runner |

---

## 2. Actual Video Processing Execution Flow (Video Lab)

1. **Upload:** `POST /api/v1/video-testing/jobs` (`backend/app/api/v1/video_testing.py`) validates extension (`.mp4/.avi/.mov/.mkv`), size limit (`VIDEO_MAX_FILE_SIZE_MB`), and spawns subprocess using root `venv/Scripts/python.exe` (PyTorch + CUDA).
2. **Runner:** `scripts/inference/run_video_testing_pipeline.py` instantiates `UnifiedVehiclePipeline(vehicle_conf=0.40, plate_conf=0.35, ocr_conf=0.50, ocr_interval=5, reid_interval=10, job_id=job_id)`.
3. **Per-Frame Inference (`UnifiedVehiclePipeline.process_video`):**
   - Extracts frames sequentially via `cv2.VideoCapture`.
   - Runs YOLOv8n UVH-26 + ByteTrack (`persist=True`).
   - Every 10 frames per track (`reid_interval=10`): crops vehicle → OSNet-AIN `512-D` L2-normalized embedding → temporal average & L2-normalize.
   - Runs Plate YOLOv8n (`imgsz=1280, conf=0.35`) → `PlateVehicleAssociator` (IoP + temporal memory).
   - Every 5 frames per track (`ocr_interval=5`): crops plate → `LicensePlateOCR.predict()` → `UnifiedVehicleTrack.add_plate_observation()` → `update_plate_aggregation()`.
4. **Transcoding & Handoff:** FFmpeg transcodes `raw_annotated.mp4` → H.264 `annotated_video.mp4`, writes `unified_vehicle_tracks.json` + `job_state.json`.
5. **Single-Owner DB Ingestion (`video_testing.py` → `ingest_service.py:ingest_tracks`):**
   - Persists `VehicleObservation` rows idempotently via `(job_id, camera_id, track_id)`.
   - Resolves/creates `GlobalVehicle` **only** when `is_reliable_plate(...)` is true.
   - **Gap:** Never runs cross-camera Re-ID matching against existing DB tracks/embeddings.

---

## 3. Confirmed Root Causes of Historical & Pipeline Defects

1. **False Plate `"ONDUTY"` (`GV_000042`, `GV_000047`):**
   - **Confirmed in `tracking/unified_vehicle_pipeline.py:412-419`:** When `valid_obs` (regex-valid reads) is empty, `update_plate_aggregation` falls back to `max(plate_observations, key=ocr_confidence)` and accepts any non-empty `cleaned_text` with `ocr_confidence >= 0.50` as `plate_status="tentative"`. High-confidence bumper text `"ON DUTY"` → `"ONDUTY"` bypasses format validation!
2. **829 `cross_camera_matches` with `global_vehicle_id = NULL`:**
   - **Confirmed in `scripts/inference/process_uploaded_videos.py:183-197`:** `compute_cross_camera_matches` persisted `CrossCameraMatch(...)` without setting `global_vehicle_id` and without clustering into `GlobalVehicle` entities.
3. **363 `vehicle_observations` with `global_vehicle_id = NULL`:**
   - **Confirmed in `backend/app/services/ingest_service.py`:** `ingest_tracks` only links `GlobalVehicle` via `is_reliable_plate(...)`. Unplated or low-confidence vehicles never receive cross-camera Re-ID matching or a `global_vehicle_id`.
4. **13 Infeasible Trajectory Segments & 47 Zero-Distance Trajectories:**
   - **Confirmed in `trajectory/trajectory_reconstruction.py`:** Simulated camera segments from short clips (e.g. `test_2.mp4`, `228` frames = `7.6s`) mapped onto physical Coimbatore camera coordinates (`> 500m` apart) yield physically impossible speeds (`travel_time_feasible = false`), while single-camera / same-coordinate (`CAM-001` vs `CAM_01`) trajectories produce `0.0m` distance.
5. **Duplicate Matchers & Stale Configs:**
   - **Confirmed:** 3 separate matchers exist (`tracking/cross_camera_reid.py`, `tracking/cross_camera_matching.py`, `scripts/inference/process_uploaded_videos.py`) with different thresholds (`0.75` vs `0.65`) and fusion formulas. `configs/default_config.yaml` references non-existent `models/yolov8n.pt`, `models/yolov8n-plate.pt`, `models/osnet_x0_25.pth`.

