# NETRA Existing Project Audit

**Project:** NETRA — Networked Engine for Traffic Recognition & Analytics (`SIH2026-AI-ENGINE`)  
**Audit Date:** 2026-12-19  
**Git Head Inspected:** `1226b1f` (`main...origin/main`, clean working tree)  
**Scope:** Analysis only. Zero application files modified, zero dependencies installed, zero migrations run, zero database connections opened, zero credentials or token values printed.

> **Important Epistemic Note:** Prior markdown reports (`runs/audit/`, `reports/CP10-*.md`, `runs/phase2/*`) were treated as *claims to verify*, not proof of working behavior. Several verification scripts (`verify_cp10_real_ai_ingestion.py`, `verify_cp11_backend_api_queries.py`, `verify_cp12_frontend_integration.py`) hardcode `True` flags and `"PASS"` output strings without executing the checks they claim. Every finding below distinguishes **code exists** from **verified by unit test**, **verified by run artifact**, **simulation**, and **unverified at runtime / DB**.

---

## Executive Summary

NETRA already has a working core single-video CV stack (custom UVH-26 YOLOv8n vehicle detector, custom YOLOv8n plate detector, ByteTrack, CPU PaddleOCR, OpenVINO OSNet-AIN 512-D vehicle Re-ID, `PlateVehicleAssociator`), a functioning FastAPI service layer, an Alembic-migrated PostgreSQL + PostGIS schema, and a working MapLibre GL JS + OpenFreeMap map component (`MapLibreTrackingMap.tsx` + `mapcn/*`).

However, **the project is not ready for direct replacement of the frontend without addressing critical truthfulness, integration, identity, and security gaps first**. Specifically:
- Cross-camera matching (`cross_camera_reid.py` and `cross_camera_matching.py`) inflates **class-only matches** (missing Re-ID embedding and plate) to `match_score = 1.0`, bypassing `min_reid_for_accept` — confirmed in **63 / 312 (20.2%)** accepted links in `runs/checkpoint10d/accepted_identity_links.json`, including `GV_000001`.
- Multiple backend and frontend layers silently inject **hardcoded fake/demo data** (offline fallback vehicles, Delhi-NCR incidents/zones mixed with Coimbatore cameras, hardcoded predicted corridors, fake `98.5%` / `99.2%` confidences, hardcoded `"VAHAN 4.0 Synced"`, `"LIVE OPTICAL STREAM"` on looping recorded MP4s, simulated 44,595 vph analytics served before live DB queries).
- Confidence scales (`0–1` vs `0–100`) are mixed across AI outputs, backend schemas, DB services, and UI — causing `MapLibreTrackingMap.tsx:567` to render **`9920.0%`** for `99.2` and `TrackingPage.jsx:427` to render a `0.95%` progress bar for `0.95`.
- Backend APIs have **zero authentication/authorization**, path traversal risk on `video_testing.py`, `AttributeError` bugs on `POST /api/v1/alerts` and `POST /api/v1/traffic/events/incidents`, double DB ingestion on uploaded videos, and a 300s worker timeout shorter than the observed 436.57s runtime of `VID20261013155532.mp4`.
- The new Figma frontend **can cleanly preserve** `MapLibreTrackingMap.tsx` + `components/gis/mapcn/*` + `public/maplibre-gl-worker.mjs`, provided 4 targeted defects in `Map.tsx`, `MapLibreTrackingMap.tsx`, and `MapControls.tsx` are fixed (especially basemap style switching dropping route layers).

---

## A. Current Architecture and Verified Capabilities

### A.1 Repository Inventory

#### Frontend (`frontend/`)
- **Framework & Build:** React `^18.3.1`, Vite `^6.2.0`, `@vitejs/plugin-react ^4.3.4`, TypeScript `^7.0.2` (note mismatch: `@types/react ^19.3.0` / `@types/react-dom ^19.3.0` alongside React 18), `tsconfig.json` has `strict: false`, `allowJs: true`.
- **Map & Unused Legacy Deps:** `maplibre-gl` `6.14.0` (active), plus **unused** `cesium ^1.146.0`, `vite-plugin-cesium ^1.2.23`, `leaflet ^1.9.4`, `react-leaflet ^4.2.1`, `@types/leaflet ^1.9.22`.
- **Entry & Routing:** `frontend/src/main.jsx` (mounts `<App />` in `StrictMode`; still imports unused `leaflet/dist/leaflet.css`). `frontend/src/App.jsx` implements custom `window.history.pushState` / `popstate` routing (no React Router).
- **Valid Routes (`App.jsx:17-26`):** `/intro`, `/login`, `/dashboard`, `/cameras`, `/anpr`, `/tracking`, `/video-testing`, `/live-video-testing`. (No `/analytics`, `/alerts`, or `/vehicles/:id` route.)
- **State Management:** Local React `useState`/`useEffect`/`useRef` hooks plus `sessionStorage`/`localStorage` (`netra_officer_session`, `netra_remember_officer`, `netra_registered_officers`, `netra_intro_shown`, `netra_page_refreshing`, `netra_spa_redirect`). No Redux/Zustand/TanStack Query; only `MapContext`, `MarkerContext`, `RouteContext` exist inside `components/gis/mapcn/`.
- **Active Pages (`frontend/src/pages/`):** `LoginPage.jsx`, `DashboardPage.jsx`, `CamerasPage.jsx`, `AnprPage.jsx`, `TrackingPage.jsx`, `LiveVideoTestingPage.jsx`.
- **Active Shared Components:** `AppHeader.jsx`, `Sidebar.jsx`, `Footer.jsx`, `IntroScreen.jsx`, `Modals.jsx` (mounted in `App.jsx` but never triggered), `ErrorBoundary.jsx`.
- **Active GIS Components:** `components/gis/TrafficMap.tsx` (pass-through wrapper), `components/gis/MapLibreTrackingMap.tsx`, `components/gis/mapcn/{Map,MapContext,MapControls,MapMarker,MapPopup,MapRoute}.tsx`.
- **Unused/Legacy Components Still in `src/`:** `Header.jsx`, `LoginHeader.jsx`, `Navigation.jsx`, `components/gis/GodsEyeGlobe.tsx`, `src/godeye/*`, `components/gis/{CameraMarker,IncidentMarker,VehicleMarker,TrajectoryLine,MapLegend}.tsx`, `services/routingService.ts`.
- **Services:** `services/gisService.ts` (fetch wrappers; `getTrafficAnalytics`, `getOdMatrix`, `subscribeToRealTimeUpdates` are unused), `services/routingService.ts` (unused).
- **Licensing Note:** `frontend/THIRD_PARTY_LICENSES_GODS_EYE.txt` notes MIT license for code with **non-commercial / share-alike carve-outs** (CC BY-NC-SA 3.0, CC BY-NC 4.0, ODbL 1.0) on God's Eye third-party assets. Audit before distributing any inherited assets from `godeye/`.

#### Backend (`backend/`)
- **Framework:** FastAPI `0.141.1`, Starlette `1.6.0`, Uvicorn `0.53.0`, Pydantic `2.13.5` / `pydantic-settings 2.15.0`, SQLAlchemy `2.0.54`, GeoAlchemy2 `0.17.1`, Alembic `1.20.0`, `psycopg2-binary 2.9.13`, `bcrypt 5.0.0`, `python-jose 3.5.0`, `python-multipart >=0.0.9`.
- **Entrypoint:** `backend/app/main.py` — mounts `/health`, canonical `/api/v1/*` (`api_router`), and undocumented compatibility bridge `/api/*` (`include_in_schema=False`, re-mounting cameras, vehicles, traffic, plates, alerts, analytics, video_testing — **not** detections/status).
- **Routers (`backend/app/api/v1/`):**
  - `router.py`: `GET /api/v1/status`
  - `cameras.py`: `GET /cameras`, `GET /cameras/{camera_id}`, `POST /cameras`
  - `vehicles.py`: `GET /vehicles`, `GET /vehicles/{plate}/trajectory`
  - `detections.py`: `POST /ingest`, `/ingest/tracks`, `/ingest/matches`, `/ingest/global-vehicles`, `/ingest/trajectories`, `/ingest/predictions`
  - `plates.py`: `GET /plates/captures`
  - `traffic.py`: `GET /traffic/events`, `POST /traffic/events/incidents`
  - `alerts.py`: `GET /alerts`, `POST /alerts`
  - `analytics.py`: `GET /analytics/summary`, `POST /analytics/ingest`, `GET /analytics/heatmap`, `GET /analytics/od-matrix`, `GET /analytics/routes`
  - `video_testing.py`: `POST /video-testing/jobs`, `GET /video-testing/jobs`, `GET /video-testing/jobs/{job_id}`, `GET /video-testing/jobs/{job_id}/video`, `GET /video-testing/outputs/{video_stem}/video`
- **Services (`backend/app/services/`):** `camera_service.py`, `ingest_service.py`, `traffic_service.py`, `trajectory_service.py`.
- **Core:** `core/config.py`, `core/security.py` (bcrypt + JWT helpers — **not wired to any router**).
- **DB:** `db/base.py`, `db/session.py`, `db/seed.py`.

#### AI Pipeline Modules & Actual Weights on Disk
- **Ingestion Bridge:** `ai_engine/integration/ai_backend_ingestion.py`, `ai_engine/integration/backend_client.py`.
- **Inference:** `inference/image_inference.py`, `inference/video_inference.py`, `inference/plate_ocr_pipeline.py`.
- **OCR:** `ocr/license_plate_ocr.py` (`PaddleOCR`, CPU `use_gpu=False`, `SVTR_LCNet` rec + angle cls).
- **Re-ID:** `reid/osnet_ain.py`, `reid/vehicle_reid.py` (`OSNetAIN` `osnet_ain_x1_0`, 512-D L2-normalized, `208x208` RGB `[0,1]`, OpenVINO OMZ `vehicle-reid-0001`).
- **Tracking & Fusion:** `tracking/bytetrack_tracker.py`, `tracking/tracker_config.yaml`, `tracking/plate_cropper.py`, `tracking/vehicle_cropper.py`, `tracking/plate_vehicle_associator.py`, `tracking/reid_tracker.py`, `tracking/plate_track_pipeline.py`, `tracking/unified_vehicle_pipeline.py`, `tracking/cross_camera_matching.py`, `tracking/cross_camera_reid.py`, `tracking/incident_detector.py`, `tracking/vlm_analyzer.py`.
- **Trajectory & Analytics:** `trajectory/trajectory_reconstruction.py`, `analytics/camera_graph.py`, `analytics/route_prediction.py`, `analytics/traffic_analytics.py`.
- **Runner Scripts:** `scripts/inference/{run_video_testing_pipeline,process_uploaded_videos,run_real_multicamera_test}.py` (plus thin `runpy` shims at `scripts/run_video_testing_pipeline.py` and `scripts/process_uploaded_videos.py`), `scripts/maintenance/merge_cam001.py`.
- **Weights Present on Disk (all gitignored):**
  - `runs/vehicle_detection/vehicle_yolov8n_uvh26/weights/best.pt` (6.23 MB, 6 UVH-26 classes)
  - `runs/detect/runs/plate_detection/vehicle_plate_yolov8n_50ep/weights/best.pt` (6.25 MB)
  - `weights/osnet_ain_x1_0_vehicle_reid.pt` (8.94 MB) & `.onnx` (8.84 MB)
  - `weights/yolo26n.pt` (5.54 MB — **unreferenced** by audited scripts)
  - `models/vlm/florence-2-base/{model.safetensors,pytorch_model.bin}` (~463 MB + ~464 MB — **not wired** into backend or video-testing pipeline)
- **Referenced But Missing on Disk:** `models/yolov8n.pt`, `models/yolov8n-plate.pt`, `models/osnet_x0_25.pth` (`configs/default_config.yaml:31-32,54-55`), `yolov8n.pt` (`inference/{image,video}_inference.py`), `data/videos/test_2.mp4`.

#### Database Models & Migrations (`backend/alembic/versions/`)
- **11 SQLAlchemy entities** in `backend/app/models/entities.py` (docstring wrongly says "9"): `cameras`, `global_vehicles`, `vehicle_observations`, `license_plates`, `cross_camera_matches`, `vehicle_trajectories`, `trajectory_segments`, `route_predictions`, `camera_transitions`, `alerts`, `traffic_events`.
- **Migration 1:** `1c0e9fb651b7_create_initial_netra_tables.py` (9 tables; **does not run `CREATE EXTENSION IF NOT EXISTS postgis`**).
- **Migration 2:** `2a4b6c8d1e3f_cp9_schema_alignment_and_alerts.py` (adds `cameras.{road_name,speed_limit_kmh}`, `vehicle_observations.{last_bbox,detector_confidence}`, `trajectory_segments.{match_score,reid_similarity,available_evidence}`, plus `alerts` and `traffic_events`).

#### Configuration & Environment Variable Names (Values Redacted)
- `backend/.env` & `backend/.env.local-backup` (gitignored): `APP_NAME`, `APP_ENV`, `DEBUG`, `DATABASE_URL`, `SECRET_KEY`, `ACCESS_TOKEN_EXPIRE_MINUTES`, `API_V1_PREFIX`, `CORS_ORIGINS`.
- `frontend/.env.production` (gitignored): `VITE_API_BASE_URL`.
- AI Engine runtime env: `NETRA_BACKEND_URL` (defaults to `http://127.0.0.1:8000` in `ai_engine/integration/backend_client.py:29`).
- YAML configs: `configs/cameras.yaml`, `configs/default_config.yaml`, `tracking/tracker_config.yaml`.

#### Development Commands & How the App Currently Runs
- **Backend:** `cd backend && .\.venv\Scripts\uvicorn.exe app.main:app --reload --host 0.0.0.0 --port 8000` (requires local PostgreSQL 14+ with PostGIS 3+ enabled and Alembic migrations applied).
- **Frontend:** `cd frontend && npm run dev` (Vite binds `127.0.0.1:5173`, proxies `/api` and `/health` to `http://127.0.0.1:8000`, returning synthetic HTTP `503` JSON when backend is offline). `npm run build` / `npm run preview`.
- **Video Processing Worker:** Backend spawns `venv\Scripts\python.exe scripts/run_video_testing_pipeline.py` (prefers root `venv` for PyTorch/CUDA). Requires local `ffmpeg` on `PATH` for H.264 transcode (inferred from `raw_annotated.mp4` -> `annotated_video.mp4` outputs; not executed during audit).
- **External Services Required:**
  1. PostgreSQL + PostGIS (`DATABASE_URL`).
  2. `https://tiles.openfreemap.org/styles/{liberty,bright,positron}` (MapLibre vector tiles & styles).
  3. `https://fonts.googleapis.com` (Public Sans, Noto Sans, Inter, JetBrains Mono, Material Symbols Outlined).
  4. `https://router.project-osrm.org` (only in currently unused `routingService.ts`).
  5. `https://lh3.googleusercontent.com/aida-public/...` (external fallback camera image in `CamerasPage.jsx:187`).
  6. OpenVINO OMZ download URL (only if `weights/osnet_ain_x1_0_vehicle_reid.{pt,onnx}` are absent).

#### Existing Test Inventory & Safe vs Unsafe Split
- `backend/tests/`: 11 files, 71 tests. **Only 2 files (`test_security.py`, `test_health.py` — 6 tests) are safe without a DB.** 7 files write directly to live `DATABASE_URL` (5 leave persistent records with zero or partial cleanup; `test_video_testing.py` spawns a real AI video job).
- Root `tests/`: 9 files, 118 tests. **6 files (82 tests) are safe pure unit tests** (`PYTHONPATH=backend` required). `test_incident_detector.py::test_12` loads real models; `test_vlm_analyzer.py::test_16` runs Florence-2; `test_ai_backend_integration.py` queries live DB/API.
- Module tests: `ocr/test_license_plate_ocr.py` (loads PaddleOCR), `reid/test_vehicle_reid.py` (loads OSNet-AIN; `test_2.mp4` missing), `tracking/test_checkpoint6_validation.py` (read-only artifacts; claims 16 rules, implements 15), `trajectory/test_trajectory.py` & `analytics/test_traffic_analytics.py` (read-only artifacts + runs `pip check`).

### A.2 Capability Truth Matrix

| Capability | Code Exists | Executed / Verified | Evidence Class | Reality Summary |
|---|---|---|---|---|
| Single-video vehicle detection (UVH-26 YOLOv8n) | Yes | Artifacts on disk | Real single-video run | 3 phone/CCTV clips processed (`4.43–8.42 FPS` on RTX 3050 CUDA). Not real-time 30–60 FPS. |
| Plate detection (custom YOLOv8n) | Yes | Artifacts on disk | Real single-video run | 317 / 615 / 2,815 detections across the 3 jobs. |
| Plate-to-vehicle association (`PlateVehicleAssociator`) | Yes | 18/18 unit tests PASS | Verified unit + run artifact | Stateful in `unified_vehicle_pipeline.py`; stateless in `plate_track_pipeline.py`; bypassed in `run_real_multicamera_test.py`. |
| Plate OCR (PaddleOCR CPU) + regex voting | Yes | Artifacts on disk | Real single-video run, **no accuracy metric** | Low stable yield (`1/45`, `3/48`, `7/221` tracks). Invalid state codes (`YN34E2928`) & fragments (`ANO`, `FO`, `434`) leak into `stable`/`tentative`. |
| ByteTrack local tracking + class stability | Yes | 12/12 unit tests PASS | Verified unit + run artifact | Track IDs are local `int`, reset per video. Class stability only in `unified_vehicle_pipeline.py`. |
| OSNet-AIN 512-D vehicle Re-ID | Yes | Artifacts on disk | Real extraction | Authentic vehicle Re-ID weights (OMZ `vehicle-reid-0001`). **Not** person Re-ID. |
| Cross-camera matching & global IDs | Yes | 21/21 unit tests PASS | **Defective logic; no ground truth** | `63/312` accepted links are class-only `score=1.0`; `157/312` have negative `time_delta_seconds`; `ground_truth_labels_available: false`. |
| Trajectory reconstruction & speed | Yes | Artifacts on disk | **Simulation only** | Baseline uses single video `test_2.mp4` sliced into 3 cameras with hardcoded `2026-01-01T09:30:00` anchor -> `399.11–3,593.63 km/h`, `0/14` feasible. |
| Traffic analytics / OD / route prediction | Yes | Artifacts on disk | **Simulation only** | `runs/analytics/traffic_analytics_summary.json` has `"dataset_type": "simulated_multi_camera"`, `44,595.4 vph` extrapolated from 2.5s. |
| Incident collision detector | Yes | 11/12 unit tests safe | Prototype, **unwired** | 2D pixel heuristic; disabled by default; not exposed in backend/UI. |
| VLM reasoning (Florence-2-base) | Yes | Not executed in audit | Prototype, **unwired** | Local weights exist; README claims **Qwen3-VL** (0 code refs). Not wired into backend/UI. |
| FastAPI REST API + Pydantic schemas | Yes | 6/6 safe tests PASS | Partial verification | Live DB read/write paths unverified in this audit (no authorized read-only DB connection). |
| Auth / RBAC / VAHAN 4.0 / WebSockets | **No** | N/A | **Stub / Fake UI** | JWT helpers unused; login is client-side localStorage; VAHAN 4.0 does not exist; WebSocket hook is a no-op stub. |
| MapLibre GL map (OpenFreeMap) | Yes | Static audit only | Code exists (not browser-tested) | Works structurally with ResizeObserver & proper cleanup, but has style-switch & popup bugs. |

---

## B. Findings Grouped by Application Section

Every finding uses the format: **Severity · Evidence · Location · Actual · Expected · Impact · Fix · Verification**.

### B.1 Dashboard (`frontend/src/pages/DashboardPage.jsx`)

- **DASH-01 · High · Confirmed · `DashboardPage.jsx:27, 960-1002, 1018-1029`**
  - *Actual:* `mapMode` state (`'radar'` / `'heatmap'`) toggles button styling only; it is never passed to `<TrafficMap />`, which also has no heatmap layer.
  - *Expected:* Switching to Heatmap renders an actual density layer from `/api/v1/analytics/heatmap` (clearly labeled if simulated) or the control is removed.
  - *Impact:* Operators believe they are inspecting a traffic density heatmap when nothing changed on the map.
  - *Fix:* Add a MapLibre `heatmap` source/layer fed by `/api/v1/analytics/heatmap` (gated behind live DB aggregation) and wire `mapMode` through props.
  - *Verification:* Click "Heatmap", verify a MapLibre heatmap layer exists via `map.getLayer(...)` and visually updates with camera observation counts.

- **DASH-02 · High · Confirmed · `DashboardPage.jsx:328-354, 1018-1029, 1569-1573`**
  - *Actual:* `trajectoryPolyline` and `observedCameraIdSet` are computed and line 1571 renders `"✓ Highlighted on GIS Map"`, yet neither `trajectory` nor `selectedVehicleTrajectory` is ever passed to `<TrafficMap />`.
  - *Expected:* Selecting a vehicle draws its trajectory on the map and highlights observed camera nodes.
  - *Impact:* UI falsely claims the route is highlighted on the map while the map stays unchanged.
  - *Fix:* Pass `trajectory={selectedVehicleTrajectory}` and `selectedCamera` to `<MapLibreTrackingMap />` (remove `TrafficMap` indirection).
  - *Verification:* Select a vehicle with >=2 detections; confirm `netra-verified-trajectory` GeoJSON source has >=2 coordinates on the dashboard map.

- **DASH-03 · High · Confirmed · `DashboardPage.jsx:1019`**
  - *Actual:* `<TrafficMap key={`${selectedCity}-${mapResetKey}`} ...>` destroys and re-initializes the entire MapLibre GL WebGL instance on every city switch or Reset Map click.
  - *Expected:* Single persistent map instance using imperative `flyTo` / `fitBounds`.
  - *Impact:* Flicker, wasted WebGL contexts, re-fetched vector tiles, and lost basemap style / projection selection on reset.
  - *Fix:* Remove dynamic `key`; expose `flyTo`/`resetView` via ref or imperative effect on `MapLibreTrackingMap`.
  - *Verification:* Click Reset Map 5 times; assert `maplibregl.Map` constructor count remains `1` and selected basemap style persists.

- **DASH-04 · High · Confirmed · `DashboardPage.jsx:1372, 1420-1422, 1513-1522`**
  - *Actual:* Table column `"Last Seen"` displays `v.last_seen_cam` (a camera ID like `CAM_03`), and detail cards `"First Seen"` / `"Last Seen"` also show camera IDs instead of timestamps.
  - *Expected:* Timestamp fields display ISO/formatted timestamps (with date/TZ), and camera IDs appear under `"First Camera"` / `"Last Camera"`.
  - *Impact:* Operators cannot tell *when* a vehicle was last seen (minutes vs months ago).
  - *Fix:* Extend `/api/v1/vehicles` to return `first_seen_at` / `last_seen_at` (actual observation timestamps) alongside `first_seen_cam` / `last_seen_cam`.
  - *Verification:* Inspect table cell and verify timestamp value parses cleanly as a date/time, distinct from camera ID.

- **DASH-05 · High · Confirmed · `DashboardPage.jsx:97, 101, 402, 422, 468, 524, 528-529`**
  - *Actual:* Four KPI cards mislead: (1) `"PostgreSQL Active"` badge is hardcoded even when backend is offline; `"active in view"` counts all `filteredCameras` regardless of `status`. (2) `"Vehicles Detected"` displays `globalVehicles.length`, capped at `limit=50`. (3) `"ANPR Captures"` displays `anprList.length` capped at `limit=15`, labels all rows `"verified"` (including `"Review"`), and badges `"PaddleOCR Real-time"`.
  - *Expected:* True DB totals (`total` field from API), health badge backed by `/health` + DB readiness probe, online vs configured camera split, verified-only count with truthful wording.
  - *Impact:* Severe misreporting of network size, throughput, and system availability.
  - *Fix:* Add a backend `/api/v1/overview/summary` (proposed) returning exact `COUNT(*)` aggregates and DB connectivity; split online vs total cameras.
  - *Verification:* Seed >50 vehicles and >15 plates; assert KPI cards exceed 50 and 15 and match DB `COUNT(*)`, and offline backend flips status pill to Offline.

- **DASH-06 · Medium · Confirmed · `DashboardPage.jsx:54, 798`**
  - *Actual:* Add-camera banner says `"Click any point on the Leaflet map below"` (map is MapLibre) and `temporaryPin` state is never passed to `<TrafficMap />`, so clicking gives no visual pin feedback.
  - *Expected:* Copy names the map accurately and renders a draggable/preview marker at `temporaryPin`.
  - *Impact:* Users cannot visually verify placement coordinates before saving.
  - *Fix:* Add optional `draftPin: [lat, lng] | null` marker prop to `MapLibreTrackingMap` and update copy.
  - *Verification:* Enter Add Camera mode, click map, confirm a temporary pin appears at the exact `[lng, lat]` shown in form inputs.

- **DASH-07 · Medium · Confirmed · `DashboardPage.jsx:28, 36, 93-95, 196, 304, 1354, 1534, 1686`**
  - *Actual:* `trafficEvents` is fetched on mount and never rendered (unused call). `handleSearchVehicle` synthesizes `match_confidence: 0.98` when trajectory exists without a GV record (L304), has no "not found" feedback, and clears search by calling `fetchAllData()` which re-centers the map (L81-91). Client-side duplicate camera ID check is case-insensitive while backend PK is case-sensitive upsert (L196). Inline grid `'1.1fr 1fr'` (L1354) has no responsive breakpoint. Sequence badges use `key={camId}` (duplicate if revisited, L1534). Alerts silently truncate at `.slice(0, 4)` (L1686) and `"View Incident Tracking →"` links to `/tracking`. Zero error/offline banners.
  - *Expected:* Remove dead fetch or render zones/incidents; show real loading/empty/error states; responsive CSS grid; unique keys (`${camId}-${idx}`); avoid silently overwriting existing cameras.
  - *Impact:* Wasted API calls, hidden failures, mobile overflow, React key warnings, fake confidence values.
  - *Fix:* Clean up unused fetches, wire error states (stop swallowing errors in `gisService.ts`), add responsive media query, add backend conflict check or explicit upsert confirmation.
  - *Verification:* Disable backend and load Dashboard — verify error banners render; resize to 390px — verify no horizontal overflow.

### B.2 Live Cameras (`frontend/src/pages/CamerasPage.jsx`)

- **CAM-01 · Critical · Confirmed · `CamerasPage.jsx:159-163, 211, 240`**
  - *Actual:* Hardcodes recorded MP4 job IDs (`JOB-CAM01-155508`, `JOB-CAM02-155602`, `JOB-CAM03-155532`) via substring matching (`cid.includes('CAM_02') || cid.includes('CAM_002')` — also collides `CAM_02` and `CAM-002`, which are distinct cameras in `configs/cameras.yaml`!), loops them with `<video autoPlay loop>`, and overlays `"REC ● LIVE OPTICAL STREAM"` and `"LIVE INFERENCE ACTIVE ON NODE"`.
  - *Expected:* Explicitly label recorded/processed playback as `"RECORDED REPLAY — <job_id>"`, match camera IDs strictly (no substring aliasing), and reserve `"LIVE"` exclusively for active RTSP/WebRTC streams.
  - *Impact:* Operators believe prerecorded phone/sample MP4s are live traffic CCTV feeds; `CAM-002` (RS Puram) plays `CAM_02`'s (Dr. Radhakrishnan Rd) video.
  - *Fix:* Replace hardcoded map with a backend camera-to-latest-job/stream endpoint returning `feed_type: "recorded_replay" | "rtsp_live" | "none"`.
  - *Verification:* Select `CAM_01` and `CAM-002`; verify `CAM_01` shows a `"RECORDED"` badge with job ID/timestamp and `CAM-002` does not play `CAM_02`'s footage.

- **CAM-02 · High · Confirmed · `CamerasPage.jsx:20, 22-23, 102, 187`**
  - *Actual:* Hardcodes `latency: '< 10ms'`, `edgeModel: 'NETRA-YOLO-v11'` (actual model on disk is custom **YOLOv8n** trained on UVH-26), defaults `fps: c.fps || 60` (YAML uses `30`), displays `{camList.length} Active Feeds` (counts offline/degraded cameras too), and loads an external `lh3.googleusercontent.com/aida-public/...` image for cameras without a video.
  - *Expected:* Display real model metadata from backend, online-only count (`X online / Y configured`), `N/A` when latency isn't measured, and a local offline/no-feed placeholder.
  - *Impact:* False operational health and model claims; broken third-party image URLs in air-gapped/offline environments.
  - *Fix:* Remove hardcoded telemetry strings and external Google URL; expose real `model_name`, `stream_status`, `last_heartbeat_at` from backend.
  - *Verification:* Set one camera to `offline` in DB; confirm badge reads `N-1 online / N configured` and no external `googleusercontent.com` requests occur in DevTools Network tab.

- **CAM-03 · High · Confirmed · `CamerasPage.jsx:161-163, 173-182, 120-337`**
  - *Actual:* Video `src` uses relative `/api/v1/video-testing/...` ignoring `VITE_API_BASE_URL` (breaks cross-origin prod deploys like Vercel). `<video>` lacks `onError` handler and `runs/` is gitignored so fresh deploys return 404 silently. Grid `span 8` / `span 4` has no responsive breakpoint. Zero error/empty-corridor state.
  - *Expected:* Prefix with `API_BASE_URL`, add video error fallback UI, responsive stacking, and backend error state.
  - *Impact:* Dead black video box in deployed environments and cramped mobile layout.
  - *Fix:* Build stream URLs through `gisService.ts` using `VITE_API_BASE_URL`, handle `onError`, and add responsive grid classes.
  - *Verification:* Build with `VITE_API_BASE_URL=https://example.test`, confirm `<video src>` uses that origin; block video request and confirm error overlay renders.

### B.3 ANPR Detection (`frontend/src/pages/AnprPage.jsx`)

- **ANPR-01 · Critical · Confirmed · `AnprPage.jsx:54, 90, 200`, `backend/app/services/traffic_service.py:240, 253`**
  - *Actual:* Page claims `"synchronized with MoRTH VAHAN national registry"`, `"VAHAN 4.0 Synced"`, and fallback status `'VAHAN Verified'`. **Zero VAHAN integration exists anywhere in the backend.** Backend merely returns `"Verified"` when `plate_status == "stable"` (meaning >=3 regex-valid OCR reads with mean conf >=0.70 — not even checking Indian state codes) and `"Review"` otherwise.
  - *Expected:* Distinguish three concepts explicitly: `format_valid` (regex + valid state code), `multi_frame_stable` (temporal vote), and `human_reviewed` / `registry_verified` (`false` / `"Not Connected"` until an actual VAHAN integration exists).
  - *Impact:* Severe truthfulness/legal-compliance risk: officers may treat unverified OCR reads as government-registry-verified plates.
  - *Fix:* Replace all VAHAN labels with `"OCR Consensus (Stable)"` / `"Needs Review"` and return structured `plate_status`, `format_valid`, `registry_status: "not_connected"` from `/api/v1/plates/captures`.
  - *Verification:* Search repo for `vahan` (case-insensitive) — confirm zero claims of live sync without an actual VAHAN HTTP client.

- **ANPR-02 · High · Confirmed · `AnprPage.jsx:14-31, 183-188`, `backend/app/services/traffic_service.py:238-240, 251-253`**
  - *Actual:* `getPlateCaptures()` swallows all errors and returns `[]`, making `AnprPage.jsx`'s `.catch()` error UI dead/unreachable. Backend fabricates `"14:22:00"`, `"CAM_01"`, and `"98.5%"` / `"98.0%"` when missing, and blindly formats `f"{val:.1f}%"` even when `val` is `0–1` scale (e.g., `0.95` -> `"0.9%"`). UI falls back to `'98.5%'` and checks `parseFloat(item.confidence) > 98` (colors 95% yellow!). Notice `"Timestamp (IST)"` header while backend formats `created_at` (server/UTC timezone, **not** converted to IST!).
  - *Expected:* Propagate HTTP errors, emit numeric `confidence` consistently in `0–1` (or `0–100`) with `null` when unknown, emit ISO-8601 UTC timestamp and convert to IST in browser (`Asia/Kolkata`).
  - *Impact:* Silent failures on backend outage, wrong percentages (`0.9%` or fabricated `98.5%`), wrong timezone by 5h30m.
  - *Fix:* Return typed numeric `confidence: float | null`, `observed_at: datetime | null`, and `created_at: datetime`; remove fallback literals; let `gisService.ts` throw on non-OK HTTP responses.
  - *Verification:* Stop backend — confirm error banner shows instead of "No ANPR plate sightings". Ingest `0.92` OCR conf — confirm UI renders `92.0%`.

- **ANPR-03 · Medium · Confirmed · `AnprPage.jsx:34-41, 103`, `backend/app/api/v1/plates.py:13`**
  - *Actual:* Client-side search only filters the first `50` records (no server-side search/pagination/sorting). `<table>` has no `overflow-x: auto` wrapper (overflows horizontally on small screens). Backend `limit: int = 100` lacks upper bound (`Query(ge=1, le=500)`).
  - *Expected:* Server-side `search`, `status`, `camera_id`, `offset`/`limit` with bounded `le` and total count; responsive table container.
  - *Impact:* Older matching plates are invisible to search; unbounded `?limit=1000000` can overload DB.
  - *Fix:* Add query params & `overflow-x: auto` container.
  - *Verification:* Request `/api/v1/plates/captures?limit=10000` and confirm HTTP 422; verify plate #51 is discoverable via server-side search.

### B.4 Vehicle Tracking (`frontend/src/pages/TrackingPage.jsx`, `TrackingPage.css`)

- **TRK-01 · Critical · Confirmed · `TrackingPage.jsx:421, 427, 477`, `MapLibreTrackingMap.tsx:567`**
  - *Actual:* **Cross-layer confidence scale mismatch (0–1 vs 0–100):**
    - `ingest_service.py:180` stores `match_confidence` in `0–1`, while `vehicles.py:104` offline fallback returns `98.5` (`0–100`). `TrackingPage.jsx:427` sets `style={{ width: `${vehicleDetails?.match_confidence || 98.5}%` }}`, rendering `0.95` as a **0.95% sliver**.
    - `trajectory_service.py:167, 183, 214` hardcodes `confidence=99.2` / `99.0` (`0–100`), while `MapLibreTrackingMap.tsx:567` renders `(popupDetection.confidence * 100).toFixed(1)%` -> **`9920.0%` / `9900.0%`**.
  - *Expected:* One canonical numeric scale (`0.0–1.0` float) across AI, DB, and API, formatted to `0–100%` strictly at display time via a shared formatter.
  - *Impact:* Physically impossible `9920.0%` confidence popups and broken confidence bars destroy demo and operational credibility.
  - *Fix:* Standardize API confidence fields to `0.0–1.0 | null` everywhere; add shared `formatConfidence()` helper in frontend.
  - *Verification:* Open detection popup and confidence bar for a vehicle with DB `match_confidence=0.85` and detection confidence `0.92`; confirm both display `85.0%` / `92.0%` and bar width is `85%`.

- **TRK-02 · High · Confirmed · `TrackingPage.jsx:38, 382, 399, 405, 421, 478-479, 499-500, 647, 656`**
  - *Actual:* Line 500 claims `"Zero mock cameras, fake vehicles, or simulated routes active."`, yet the page contains hardcoded fallbacks `'GV_000001'`, `42.5 km/h`, `3.4 km`, `'98.5%'`, `'40 km/h'`, `'North'`, hardcoded timeline connector **`~4m (42 km/h)`** on *every* segment (L647), hardcoded **`PREDICTED EXIT CORRIDORS (45% / 35% / 20%)`** (L656), and hardcoded quick presets `['TN07CY2784', 'TN38AB1234', 'TN34L0981', 'GV_000001', 'GV_000032']` (mixing offline-fallback/seed IDs with real/missing IDs).
  - *Expected:* Render actual segment `travel_time_seconds`, `average_speed_kmh`, `distance_meters`, `travel_time_feasible` from backend; show `N/A` when missing; render predicted corridors strictly from `/api/v1/ingest/predictions` read API (proposed) or mark clearly as unavailable.
  - *Impact:* Directly misleads investigators with invented durations, speeds, and probabilities.
  - *Fix:* Remove all fabricated fallback constants and hardcoded connector/prediction strings; expose segment metrics on `VehicleTrajectoryResponse`.
  - *Verification:* Load a trajectory whose segments have different travel times/speeds; verify each connector displays its real duration/speed (or `"Timing unavailable"`).

- **TRK-03 · High · Confirmed · `TrackingPage.jsx:112, 160-174, 336-364, 444, 614, 618`**
  - *Actual:* `searchStatus === 'ERROR'` is set in `catch` (L110) but **no JSX branch renders it** (blank panel on error!). `executeVehicleSearch` depends on `monitoringActive`, tearing down/recreating the 7s polling interval on toggle; no `AbortController` or request-sequence token prevents stale responses from overwriting newer searches; `key={pt.cameraId}` (L618) collides on revisited cameras; `selectedDetection?.cameraId === d.cameraId` highlights all revisits together.
  - *Expected:* Render explicit error UI with retry; guard async searches with sequence ID / `AbortController`; key by detection index/ID (`${pt.cameraId}-${idx}`).
  - *Impact:* Silent blank states, race conditions during fast typing/preset clicking, React duplicate-key warnings.
  - *Fix:* Add `ERROR` state card, use `AbortController` + ref request counter, compare detection by unique index/ID.
  - *Verification:* Simulate 500 error on search — confirm error card renders; click two presets rapidly with throttled network — confirm UI settles on the second target.

- **TRK-04 · Medium · Confirmed · `TrackingPage.css:10-11, 233-236`, `TrackingPage.jsx:311-330, 448-452, 620-624`**
  - *Actual:* `height: calc(100vh - 65px); min-height: 720px;` overflows vertically if `AppHeader` wraps or viewport height `< 785px`. `.netra-sidebar-panel` (`min-width: 360px`) has **no responsive media queries** in `TrackingPage.css` (plus fixed `260px` app `Sidebar` -> `620px` consumed before map even starts!). Tabs, sighting cards, and timeline stations are clickable `<div>`s with no `role`, `tabIndex`, or keyboard handlers.
  - *Expected:* Use flex `flex: 1; min-height: 0;` instead of hardcoded `65px` subtraction; collapsible panel on tablet/mobile; semantic `<button>` elements.
  - *Impact:* Map collapses or overflows on laptops (`1366x768`) and tablets; keyboard-only users cannot switch tabs or select detections.
  - *Fix:* Switch to flex-fill layout, add responsive drawer/tab toggle `< 1024px`, convert clickable `<div>`s to `<button>`.
  - *Verification:* Test at `1280x720` and `768x1024`; confirm no vertical clipping and full Tab/Enter navigation across panel controls.

### B.5 Video Testing (`frontend/src/pages/LiveVideoTestingPage.jsx`)

- **VID-01 · High · Confirmed · `LiveVideoTestingPage.jsx:42, 110, 178, 227`**
  - *Actual:* All `fetch`/`XMLHttpRequest` calls use hardcoded relative `/api/v1/video-testing/...`, bypassing `VITE_API_BASE_URL` (unlike `gisService.ts:127`).
  - *Expected:* Centralized API client using `VITE_API_BASE_URL`.
  - *Impact:* Page completely fails against any cross-origin backend deployment (e.g., Vercel frontend + remote API).
  - *Fix:* Move video testing calls into a shared service module using `API_BASE_URL`.
  - *Verification:* Set `VITE_API_BASE_URL` to backend origin; confirm Network tab sends upload/poll/video requests to that origin.

- **VID-02 · High · Confirmed · `LiveVideoTestingPage.jsx:178, 416-420`**
  - *Actual:* Hardcodes 3 job buttons (`JOB-CAM01-155508`, `JOB-CAM02-155602`, `JOB-CAM03-155532`) with hardcoded labels/badges (`'CAM_01 • Avinashi Rd'` — **wrong**: `configs/cameras.yaml:14` defines `CAM_01` as `METTUPALAYAM_ROAD_NORTH`, while `CAM-007` is Avinashi Rd!; `'221 Tracks • 7 Plates'` omits 17 tentative reads) and hardcodes `/jobs/test-smoke-001/video` as the sample clip. Because `runs/` is gitignored, none of these exist in a fresh deploy.
  - *Expected:* Dynamically populate recent jobs from `GET /api/v1/video-testing/jobs` (show empty state if none) and use camera metadata from DB.
  - *Impact:* Broken buttons and misleading camera-road labels in non-local builds.
  - *Fix:* Render `processedJobs` returned by backend; remove hardcoded job IDs and static badge strings.
  - *Verification:* Rename `runs/video_testing/JOB-CAM01-155508` in an isolated test copy; verify UI shows available jobs or a clean empty state rather than a broken button.

- **VID-03 · Medium · Confirmed · `LiveVideoTestingPage.jsx:33, 70-72, 100-101, 105-141, 226-281, 472, 554, 598, 860-871`**
  - *Actual:* `uploadProgress` is updated on XHR progress but **never rendered** in JSX. Polling `setInterval` never aborts on repeated 404/500 responses (no max-failure cap or error feedback). `XMLHttpRequest` is not aborted on unmount. Errors fetching cameras/jobs leave `"Loading verified cameras from database..."` stuck forever (L498-500). `<video>` has no `onError` handler. `selectedCamera.status?.toUpperCase() || 'ONLINE'` defaults unknown status to `ONLINE`. Drop zone is a `<div>` with no drag-and-drop handlers and no keyboard access. Fixed grid `minmax(340px, 420px) 1fr` (L472) overflows on narrow screens.
  - *Expected:* Visible upload progress bar, bounded polling backoff/stop on fatal HTTP errors, XHR cleanup on unmount, real camera load error state, `<video onError>`, accessible file drop zone, responsive grid.
  - *Impact:* Users stuck on infinite spinners/polling during failures; unreachable upload trigger for keyboard users; misleading `ONLINE` fallback.
  - *Fix:* Add progress UI, `useRef` XHR abort on unmount, polling error counter, `<video onError>`, drag-over/drop + `<button>`/`<label htmlFor>`.
  - *Verification:* Mock 500 on `/jobs/{id}` poll — confirm polling halts after 3 consecutive errors with retry button.

### B.6 Analytics Components

- **ANL-01 · High · Confirmed · `frontend/src/App.jsx:17-26`, `frontend/src/components/Sidebar.jsx:4-10`, `frontend/src/services/gisService.ts:375-403`**
  - *Actual:* **Zero analytics UI components or routes exist in the frontend.** `getTrafficAnalytics()` and `getOdMatrix()` in `gisService.ts` are unused dead code.
  - *Expected:* Analytics screen (per new Figma spec) wired to real DB-backed flow, class distribution, OD matrix, route densities, and heatmap data.
  - *Impact:* New Analytics screen must be built from scratch on top of repaired backend analytics endpoints (see Section E.4 and ANL-02).
  - *Fix:* First fix backend `analytics.py` priority/data-truthfulness (see BE-03), then build Analytics screen consuming canonical `/api/v1/analytics/*` contracts.
  - *Verification:* Confirm route `/analytics` renders charts matching live DB counts and labels simulated datasets explicitly if loaded.

### B.7 Opening Animation (`frontend/src/components/IntroScreen.jsx`, `IntroScreen.css`, `App.jsx`)

- **INT-01 · Medium · Confirmed · `App.jsx:89-98, 256-266`, `IntroScreen.jsx:12-36`, `IntroScreen.css:29, 169-173, 241`**
  - *Actual:* Full-screen `position: fixed; inset: 0; z-index: 99999` overlay blocks login and deep links on every new tab/visit (`sessionStorage` is per-tab only). JS unmounts at `2900ms`, cutting off CSS animations (`introBgReveal` `4.5s`, `introProgressFill` `4.2s`). `IntroScreen.css:169` (`drop-shadow`) is silently overwritten by `filter: blur(12px)` on line 172. No `Escape` key handler and no focus management/trap while overlay covers the page. (`prefers-reduced-motion` *is* respected.)
  - *Expected:* Non-blocking or `localStorage`/opt-in intro (skip on authenticated deep links), matching animation durations, Escape dismissal, focus moved to Skip button.
  - *Impact:* Friction on every new tab opening and keyboard users can tab behind the visual overlay.
  - *Fix:* Either remove from critical boot path in the new Figma design (preferred for ops dashboards) or gate via `localStorage` + `Escape` + focus trap.
  - *Verification:* Open a deep link `/tracking` in a new tab; confirm user lands immediately on Tracking without a blocking splash.

### B.8 Shared Navigation, Layout, Modals & Login

- **SH-01 · Critical · Confirmed · `frontend/src/pages/LoginPage.jsx:21-22, 39-54, 101-104, 154-164, 194, 220`, `App.jsx:73-86, 189-202`**
  - *Actual:* Authentication is **100% client-side**: hardcoded plaintext officer accounts and pre-filled login values are bundled in `LoginPage.jsx` *(credential values intentionally redacted from this report)*; Sign Up stores plaintext passwords in `localStorage['netra_registered_officers']`; zero requests go to the backend. `LoginPage.jsx:220` claims `"256-bit TLS Encrypted"`; `LoginPage.jsx:194`, `AppHeader.jsx:95-99`, `Sidebar.jsx:104`, `Footer.jsx:42` present the app as an `"Official Portal • MoRTH" / "Government of India"` deployment.
  - *Expected:* Server-side authentication backed by existing `bcrypt` + JWT helpers (`backend/app/core/security.py`), `users` table, `HttpOnly` cookie or bearer token, no hardcoded passwords in client JS, and accurate SIH 2026 prototype branding (unless officially authorized).
  - *Impact:* Anyone can bypass login by setting `sessionStorage.setItem('netra_officer_session', '{}')` or opening DevTools; credentials are exposed in built JS bundle.
  - *Fix:* Implement `/api/v1/auth/{login,me,logout}` + `users` table migration; attach auth dependencies to backend routers; remove hardcoded passwords and client-side Sign Up password storage.
  - *Verification:* Call `/api/v1/cameras` or `/api/v1/ingest` without token -> HTTP 401; inspect built `dist/assets/*.js` for hardcoded demo credentials -> 0 matches.

- **SH-02 · High · Confirmed · `AppHeader.jsx:29, 112, 118-126, 180, 199`, `Sidebar.jsx:13-16, 125-186`, `Footer.jsx:56-59`, `Modals.jsx:18-34, 395-453`**
  - *Actual:*
    - `AppHeader.jsx:29` appends `"IST"` to **browser local time** without specifying `timeZone: 'Asia/Kolkata'`; fallback `'19-Sep-2026 | 09:30:00 IST'` hardcoded.
    - `AppHeader.jsx:118-126` hardcodes green `"24x7 Control Room Active"`.
    - `AppHeader.jsx:180` language toggle (`हिंदी`/`English`) updates unused state — dead control; `highContrast` prop is accepted by `AppHeader` but never rendered.
    - `Sidebar.jsx:14` fixed `260px` width has no mobile collapse/drawer; active nav button lacks `aria-current="page"`.
    - `Footer.jsx:58` all 6 policy links call `e.preventDefault()` — dead links.
    - `Modals.jsx` is mounted in `App.jsx` but unreachable (`onOpenModal` ignored by `DashboardPage`), and contains **mocked** Advisory Broadcast, Emergency Signal Override (accepts any 4+ char PIN, fabricates `#NETRA-OV-xxxx` audit log), and Compliance PDF claiming `"99.2% (ISO/IEC 27001)"` / `"NIC-SHA256 Certified"` — plus wrong `CAM_01/02/03` road names (contradicts `configs/cameras.yaml`).
  - *Expected:* Real IST formatting via `Intl.DateTimeFormat(..., { timeZone: 'Asia/Kolkata' })`; remove or implement dead controls/links/modals; responsive collapsible sidebar; truthful backend health indicator.
  - *Impact:* Misleading operational status/compliance claims, dead buttons, broken tablet/mobile layout.
  - *Fix:* Exclude legacy `Modals.jsx` / `Header.jsx` / `LoginHeader.jsx` / `Navigation.jsx` when moving to the new Figma shell; implement real health polling & responsive drawer.
  - *Verification:* Change browser timezone to UTC — header clock still shows accurate IST; verify zero dead links or unreachable mocked compliance modals exist.

- **SH-03 · Low · Confirmed · `frontend/src/App.jsx:215-226`, `frontend/src/services/gisService.ts:127, 180-370, 408-414`**
  - *Actual:* `gisService.ts` swallows network/HTTP errors and returns `[]` or `null`, preventing pages from distinguishing offline/500 from empty data. `subscribeToRealTimeUpdates()` is an empty stub. `findGlobalVehicle()` (L280) returns `results[0]` even when neither exact nor partial match succeeded. `getTrafficEvents()` calls compat `/api/traffic/events` first instead of canonical `/api/v1/traffic/events`.
  - *Expected:* Typed result/error throwing so UI renders offline/error/retry states; strict match semantics in `findGlobalVehicle`; canonical `/api/v1/*` URLs only.
  - *Impact:* False "No records found" states during outages and silent wrong-vehicle selection.
  - *Fix:* Replace silent `catch` returns with typed errors (or `{ data, error, status }` wrapper) and use `/api/v1/*` consistently.
  - *Verification:* Stop backend and check every page displays an explicit API Error / Backend Offline state rather than an empty-table message.

### B.9 Data Truthfulness Audit (All 10 Required Questions)

| # | Question | Verdict | Verified Source & Evidence |
|---|---|---|---|
| 1 | Are `"live"` feeds actually recorded videos? | **Yes — recorded MP4s** | `CamerasPage.jsx:161-163, 211, 240` loops `JOB-CAM01-155508`, `JOB-CAM02-155602`, `JOB-CAM03-155532` MP4s (`<video autoPlay loop>`) under `"REC ● LIVE OPTICAL STREAM"`. No RTSP/WebRTC pipeline exists. |
| 2 | Are configured cameras incorrectly counted as online? | **Yes** | `camera_service.py:31, 50, 64, 78` hardcodes `status="online"` on YAML/default load; `ingest_service.py:59` creates unknown stub cameras as `"online"`; `CamerasPage.jsx:102` shows `camList.length` as `"Active Feeds"`; `DashboardPage.jsx:422` shows `filteredCameras.length` as `"active in view"`; `MapLibreTrackingMap.tsx:661` shows `cameras.length` as `"Active Sensor Node"`. |
| 3 | What do `"verified"` plates actually mean? | **Format/temporal vote only** | `traffic_service.py:240, 253` maps `plate_status == "stable"` to `"Verified"`. In AI code, `"stable"` = >=3 regex-valid OCR reads with mean conf >=0.70 (`plate_track_pipeline.py:133-216`, `unified_vehicle_pipeline.py:357-429`). Not human-reviewed, not registry-verified, and regex doesn't even enforce `INDIAN_STATE_CODES`. |
| 4 | Does claimed VAHAN connectivity exist? | **No** | Only appears as UI strings in `AnprPage.jsx:54, 90, 200`. Zero backend modules, env vars, or HTTP clients reference VAHAN. |
| 5 | Do UI model names match loaded models? | **Partially NO** | `CamerasPage.jsx:23` claims **`NETRA-YOLO-v11`**, but loaded weights are custom **YOLOv8n** (`vehicle_yolov8n_uvh26` & `vehicle_plate_yolov8n_50ep`). `README.md:30,92,110,176` claims **Qwen3-VL**, which has zero code refs (actual local VLM is unwired **Florence-2-base**). `PaddleOCR` and `OSNet-AIN` *do* match actual code/weights (`LiveVideoTestingPage.jsx:9-10`), though `CP10-D` report mislabels OSNet-AIN expansion as "Adversarial Information Network" instead of "Adaptive Instance Normalization". |
| 6 | Are confidence values consistently 0–1 or 0–100? | **No — severely mixed** | AI outputs `0–1`; `ai_contracts.py:22,25,175` allows `0–100` for plate/match conf while `detector_confidence`/`match_score` are `0–1`; `vehicles.py:104` fallback emits `98.5` while `timeline[].confidence` is `0.99`; `trajectory_service.py:167,183,214` emits `99.2`/`99.0`; `traffic_service.py:239,252` formats `f"{val:.1f}%"` raw; `MapLibreTrackingMap.tsx:567` multiplies by `100` -> **`9920.0%`**; `TrackingPage.jsx:427` uses raw value as CSS `%`. |
| 7 | Does `"last seen"` show a timestamp or a camera ID? | **Camera ID (incorrectly)** | `DashboardPage.jsx:1372, 1420-1422` renders `v.last_seen_cam` under `"Last Seen"`; lines `1513-1522` render `first_seen_cam`/`last_seen_cam` under `"First Seen"`/`"Last Seen"`. |
| 8 | Are `CAM_01` and `CAM-001` inconsistent/separate? | **Yes — inconsistent naming across repo** | `configs/cameras.yaml` mixes `CAM_01..03` with `CAM-002..012` (`CAM_02` != `CAM-002`, `CAM_03` != `CAM-003` — different coordinates!). `configs/default_config.yaml` uses lowercase `cam_01`/`cam_02`. `scripts/maintenance/merge_cam001.py` exists to merge duplicate `CAM-001` -> `CAM_01`. Only `trajectory_service.py:13-18` and `MapLibreTrackingMap.tsx:51-58` alias `CAM-001`->`CAM_01` (not `ingest_service.py` or `camera_service.py`). `CAM_04` is missing from `configs/cameras.yaml`. `CAM_03` latitude drifts (`11.0225` in YAML vs `11.0215` in `process_uploaded_videos.py:80`). |
| 9 | Do seeded/fallback test vehicles mix with real observations? | **Yes** | `backend/app/db/seed.py` seeds `GV-TN-38-AB1234`, `GV-DL-04-C8891`, `GV-HR-26-DK5092`, `GV-UP-16-F3301` into the same tables as real detections with **no `source`/`is_synthetic` column**. `traffic_service.py` auto-seeds Delhi-NCR alerts/incidents on GET! `vehicles.py:97-175` and `trajectory_service.py:66-146` return fake `GV_000001`/`TN07CY2784` & `GV_000002`/`TN38AB1234` on DB error (conflicting with fixture `GV_000001` = `bus`, `plate_text: null`, and CP10-D `GV_000001` = `motorcycle`). Test suites `test_ingestion.py`/`test_real_ai_integration.py` write uncleaned records to live DB. |
| 10 | Are simulated trajectories or speeds presented as measured results? | **Yes** | (a) `seed.py:20` comments `# Simulation artifact` — internally inconsistent math (`14.8km / 720s = 74.0 km/h`, not `52.4 km/h`; segment sum `713s != 720s`; `CAM_01`→`CAM-004` is ~1.2 km by GPS, not `5.5 km`). (b) `camera_service.py:37` stores `speed_limit_kmh` as `speed_avg`! (c) `runs/analytics/traffic_analytics_summary.json` (`simulated_multi_camera`, `44,595.4 vph`) is served by default as live analytics. (d) `runs/trajectory/trajectory_segments.json` (`399.11–3,593.63 km/h`, `0/14` feasible) comes from slicing 1 video. (e) `MapLibreTrackingMap.tsx:442-490` draws hardcoded `"NORTH ARTERY 45%"` / `"EAST HIGHWAY 35%"` straight lines. (f) `TrackingPage.jsx:647` prints `~4m (42 km/h)` on every connector. |

### B.10 Backend and Database Audit

- **BE-01 · Critical · Confirmed · `backend/app/api/v1/{cameras,detections,vehicles,plates,traffic,alerts,analytics,video_testing}.py`, `backend/app/core/security.py`**
  - *Actual:* **Zero authentication or authorization** on every endpoint (including `POST /ingest*`, `POST /cameras`, `POST /analytics/ingest`, `POST /video-testing/jobs`, `POST /alerts`, `POST /traffic/events/incidents`). `security.py` is unused.
  - *Expected:* Role-gated JWT/API-key auth: service token/API key for AI ingestion routes; authenticated officer JWT for reads/writes; admin role for camera registration.
  - *Impact:* Any network-reachable client can poison DB observations, overwrite cameras, replace analytics cache, or trigger heavy GPU subprocesses.
  - *Fix:* Implement auth dependency + service API-key dependency and attach across routers; also restrict `/api` compat bridge or remove mutating routes from it.
  - *Verification:* Send unauthenticated requests to `POST /api/v1/ingest/tracks` and `POST /api/v1/cameras` -> confirm HTTP 401.

- **BE-02 · Critical · Confirmed · `backend/app/api/v1/video_testing.py:315-384`**
  - *Actual:* `video_stem` (`outputs/{video_stem}/video`) and `job_id` (`jobs/{job_id}`, `jobs/{job_id}/video`) are joined directly onto `Path` (`PROJECT_ROOT / "data" / "outputs" / video_stem` and `RUNS_DIR / job_id`) **without format validation or `.resolve().is_relative_to(...)` boundary checks**. Also `ALLOWED_EXTENSIONS` checks filename suffix only (no magic-byte/ffprobe check), no per-user/global concurrency limit (DoS via parallel GPU jobs), raw `proc.stderr` returned to clients (L103), and **`timeout=300`** (L92) is shorter than observed `VID20261013155532.mp4` runtime (`436.57s`).
  - *Expected:* Strict regex allowlist (`^[A-Za-z0-9_-]+$`) + resolved path containment check; MIME/container check; job queue with max concurrency; sanitized error messages; configurable timeout / async worker (Celery/RQ or persistent job queue).
  - *Impact:* Path traversal risk (arbitrary `job_state.json` / `annotated_video.mp4` read if outside root), internal stack/path leakage, GPU exhaustion, guaranteed timeouts on >=2-min videos.
  - *Fix:* Add `_safe_child_path(base, segment)` validation, `ffprobe` validation, bounded semaphore/queue, and sanitized error responses.
  - *Verification:* Request `/api/v1/video-testing/jobs/..%2F..%2Fbackend` -> confirm HTTP 400/404; upload a 2-min clip -> confirm job completes or queues cleanly without silent 300s kill.

- **BE-03 · Critical · Confirmed · `backend/app/api/v1/analytics.py:28, 48-60, 134-140`, `runs/analytics/traffic_analytics_summary.json:2`**
  - *Actual:* `GET /analytics/summary`, `/heatmap`, `/od-matrix`, and `/routes` return **in-memory `_analytics_cache`** first (unvalidated `Dict[str, Any]` from unauthenticated `POST /analytics/ingest`), then **`runs/analytics/traffic_analytics_summary.json`** (`"dataset_type": "simulated_multi_camera"`, `44,595.4 vph`, synthetic `2026-01-01` timestamps), and only fall back to live DB aggregation if both are absent. Also DB fallback computes `traffic_intensity: min(1.0, obs_count / 50.0)` with arbitrary denominator `50.0`.
  - *Expected:* Default to real DB aggregation (or explicitly separated `?source=live|checkpoint` with `is_simulated` & `generated_at` metadata); validate `POST /analytics/ingest` with Pydantic and persist snapshots in DB (multi-worker safe).
  - *Impact:* Dashboard/Analytics silently displays simulated Jan-2026 burst flow numbers (44,595 vph) instead of actual database traffic.
  - *Fix:* Default `GET /analytics/*` to DB aggregation; gate disk checkpoints behind explicit dev flag with `is_simulated: true`; add Pydantic schema + DB persistence for snapshots.
  - *Verification:* With `runs/analytics/traffic_analytics_summary.json` present, `GET /api/v1/analytics/summary` returns `dataset_type: "database_aggregated"` matching DB row counts.

- **BE-04 · High · Confirmed · `backend/app/services/traffic_service.py:282, 311`**
  - *Actual:* `select(Alert.id).count()` and `select(TrafficEvent.id).count()` — SQLAlchemy 2.0 `Select` objects **have no `.count()` method**. Also uses naive `count + 901` / `count + 7801` ID generation (race condition / PK collision after deletes).
  - *Expected:* `select(func.count(Alert.id))` or UUID primary keys (`ALT-{uuid}`).
  - *Impact:* `POST /api/v1/alerts` and `POST /api/v1/traffic/events/incidents` crash with `AttributeError` (HTTP 500) whenever `id` is omitted.
  - *Fix:* Replace ID generation with `uuid.uuid4().hex` (or DB sequence).
  - *Verification:* `POST /api/v1/alerts` without `id` returns HTTP 201 twice concurrently with distinct IDs.

- **BE-05 · High · Confirmed · `backend/app/api/v1/vehicles.py:97-175`, `backend/app/services/trajectory_service.py:66-146`, `backend/app/services/camera_service.py:116-145`**
  - *Actual:* Broad `except Exception:` blocks silently swallow DB errors and return **HTTP 200 OK with hardcoded fake vehicles/cameras/trajectories** (`GV_000001`/`TN07CY2784`, `SIMULATED_ROAD_A/B/C`). Furthermore, `get_all_cameras()`, `get_traffic_events()`, and `get_active_alerts()` **mutate the database (auto-seed defaults)** during `GET` requests! And `get_traffic_events()` returns hardcoded Delhi-NCR `DEFAULT_TRAFFIC_ZONES` (`28.6139, 77.2090`) even though `cameras.yaml` is Coimbatore (`11.0168, 76.9558`).
  - *Expected:* Return HTTP 503 on DB outage; keep `GET` endpoints strictly read-only; seed only via explicit CLI script; align all seed/zone data to Coimbatore or DB table `traffic_zones`.
  - *Impact:* Outages are masked as live fake data; deleting all alerts/events causes them to magically reappear on next GET; Delhi zones sit ~2,000 km away from Coimbatore cameras!
  - *Fix:* Remove silent fallback fixtures and GET auto-seeding; return proper 503 with structured error JSON; remove Delhi-NCR defaults or move zones into DB.
  - *Verification:* Point to unreachable DB port -> endpoints return HTTP 503 (not fake 200 OK).

- **BE-06 · High · Confirmed · `backend/app/services/ingest_service.py:242-357, 421, 513-521, 634-635`, `backend/app/models/entities.py:72-99, 128`**
  - *Actual:*
    - **Track-ID overwrite / collision:** `ingest_tracks()` upserts by `(camera_id, track_id)`, but ByteTrack resets `track_id` to `1` on every video upload! Processing a second video for `CAM_01` overwrites historical `track_id=1` observations from video 1. Also `vehicle_observations` lacks a `UniqueConstraint` (only non-unique `ix_obs_camera_track`) and has no `source_job_id` or `observed_at` timestamp column.
    - **Transition count bug (L421):** `trans.transition_count = max(trans.transition_count, count)` neither increments across separate batches nor tracks unique matched pairs.
    - **Trajectory history loss (L513-521):** Re-ingesting a trajectory deletes all prior trajectories for that `global_vehicle_id`.
    - **Silent skip (L634-635):** `UnifiedAIIngestPayload` with `tracks` and missing `camera_id` silently returns `tracks: 0, success: True`.
    - **Type mismatch:** `ai_contracts.py:99` allows `class_match: Union[float, bool]` and `ai_backend_ingestion.py:58` sends `float` (incl. `0.5`), while `entities.py:128` stores `Boolean NOT NULL`.
    - **Unbounded memory/N+1:** `ingest_service.py:141,155`, `vehicles.py:34,41,58`, `trajectory_service.py:41,46,51` load full tables into Python memory for normalized matching; `vehicles.py:58` mixes `datetime` and `int` in sort key (`o.created_at or o.id`).
    - **Missing PostGIS DDL in Migration 1:** `1c0e9fb651b7` does not run `CREATE EXTENSION IF NOT EXISTS postgis`.
    - **Schema drift:** Migration 2 creates `ix_alerts_status`, omitted in `entities.py:232`; `server_default` defined in migrations but not models; `plate_text` stored raw in `vehicle_observations` vs normalized in `license_plates`.
    - **Silent `track_id = 1` fallback:** `ai_contracts.py:57-62, 110-121, 150-155` coerces unparseable `observation_id` suffixes to `track_id = 1`.
  - *Expected:* Key observations by `(source_job_id, camera_id, track_id)` with `UniqueConstraint` and `observed_at TIMESTAMPTZ`; store `class_match` as `Float` (nullable) or explicit `bool` + `class_score`; add `plate_text_norm` indexed column for SQL search (no full-table Python scans); validate `camera_id` required if `tracks` present; raise validation error instead of defaulting `track_id=1`; use proper `TIMESTAMPTZ` instead of `String(64)` for `trajectory_segments.{from,to}_timestamp`, `alerts.timestamp_text`, `cameras.last_detection`.
  - *Impact:* Historical data corruption across videos, broken heavy-vehicle class scores, crash/slowdown as data scales, failed clean-DB migration if PostGIS isn't pre-enabled.
  - *Fix:* Add Alembic migration adding `source_job_id`, `observed_at`, `plate_text_norm` (indexed), `is_synthetic`, `class_score`, proper `TIMESTAMPTZ`, unique constraints, and `CREATE EXTENSION IF NOT EXISTS postgis`.
  - *Verification:* Upload two videos to `CAM_01`; assert observations from both remain distinct in DB. Run `alembic upgrade head` on a fresh empty DB.

- **BE-07 · Medium · Confirmed · `backend/app/main.py:24-31`, `backend/app/api/v1/{detections.py,cameras.py,plates.py,router.py}`, `backend/app/schemas/frontend.py:6-24`**
  - *Actual:* `CORSMiddleware` combines `allow_credentials=True` with `allow_methods=["*"]` and `allow_headers=["*"]` (acceptable only if `CORS_ORIGINS` is strictly allowlisted — never `*`). `detections.py` catches broad `Exception` and returns HTTP 400 with raw `str(e)` (SQL/internal leakage). `CameraCreate` lacks lat/lon range validators (`-90..90`, `-180..180`), status enum, and positive `fps`/`speed_limit_kmh`. `router.py:35` still reports `"detections": "waiting_for_ai_json_contract"`. `plates.py:13` has no `le` bound on `limit`. `vehicles.py:27` lacks `total` count and explicit sorting param. `Camera.fps` defaults to `60` in model/schema vs `30` in `camera_service.py`. `config.py:22` defaults `SECRET_KEY` to a weak placeholder string (no startup failure if unchanged in prod). `session.py:11` sets `echo=settings.DEBUG` (logs SQL with parameters if `DEBUG=true`).
  - *Expected:* Explicit CORS methods/headers; fail-fast secret validation when `APP_ENV != "development"`; Pydantic `Field(ge=-90, le=90)` / `Literal["online","warning","offline"]`; generic error details (log full trace server-side); bounded pagination `{ items, total, skip, limit }`.
  - *Impact:* Weak production defaults, internal error leakage, invalid coords accepted into PostGIS.
  - *Fix:* Tighten schemas, CORS, error handler, and startup config guard.
  - *Verification:* Send `latitude: 999` to `POST /api/v1/cameras` -> HTTP 422; start with `APP_ENV=production` and default `SECRET_KEY` -> raises config error.

- **BE-08 · Medium · Confirmed · `backend/tests/test_*.py` (7 mutating files)**
  - *Actual:* Backend tests share the live `DATABASE_URL` with zero isolated test database fixture. `test_ingestion.py`, `test_real_ai_integration.py`, `test_video_testing.py` leave persistent synthetic records/jobs; `test_cp9_alignment.py` & `test_cp10_ingestion_integration.py` have partial cleanup only.
  - *Expected:* Isolated disposable test DB (e.g., `TEST_DATABASE_URL` or transactional rollback fixture) and mocked subprocess for video testing API tests.
  - *Impact:* Running `pytest` pollutes production/dev DB with fake plates/cameras/vehicles and triggers GPU jobs.
  - *Fix:* Add `conftest.py` guarding against non-test DB names and wrapping tests in rollbacks.
  - *Verification:* Run tests against empty `netra_test_db`; verify dev DB row counts unchanged.

### B.11 AI Pipeline Review

- **AI-01 · Critical · Confirmed · `tracking/cross_camera_reid.py:306-341, 444-453`, `tracking/cross_camera_matching.py:212-255, 332-343`, `runs/checkpoint10d/accepted_identity_links.json`**
  - *Actual:* `compute_fusion_score()` omits missing modalities from *both* numerator and denominator. When `reid_sim is None` and `plate_match is None`, `class_match=1.0` produces `match_score = 0.10 / 0.10 = 1.0`. Guard C (`if reid_sim is not None and reid_sim < self.min_reid_for_accept`) is bypassed when `reid_sim is None`. **Verified in `runs/checkpoint10d/`:** **63 / 312 (20.2%)** accepted matches have `available_evidence: ["class"]` only (all involving `CAM_02_T315`, missing its embedding), making **`GV_000001`** (`motorcycle`, `plate_text: null`, `match_confidence: 1.0`) the #1 exemplar in `cp10d_evaluation_summary.json:115-125`.
  - *Expected:* Never accept a cross-camera match on `class` evidence alone. Require either `reid_sim >= min_reid_for_accept` OR reliable `plate_match is True`.
  - *Impact:* Massive false-positive identity merging whenever an embedding fails to extract — silently corrupts downstream trajectories, OD matrices, and investigations.
  - *Fix:* Add hard guard before acceptance: `if reid_sim is None and plate_match is not True: return decision="REVIEW" (or "REJECT"), reason="insufficient_discriminative_evidence"`. Add a regression unit test specifically asserting class-only pairs are rejected (existing `test_06_missing_appearance_embeddings` did *not* catch this!).
  - *Verification:* Run unit test with `reid=None, plate=None, class_match=1.0` -> assert `matched=False`; re-run CP10-D evaluator -> confirm `0` class-only accepted links.

- **AI-02 · Critical · Confirmed · `tracking/cross_camera_reid.py:395-398, 400-462`, `runs/checkpoint10d/cp10d_evaluation_summary.json:57-70`, `scripts/evaluation/eval_cp10d_multicamera_reid.py:61-80`**
  - *Actual:* `cross_camera_reid.py` computes `time_delta_seconds` but **never enforces temporal ordering or minimum transit feasibility**. In `runs/checkpoint10d/accepted_identity_links.json`, **157 / 312 (50.3%)** accepted links have `time_delta_seconds < 0` (e.g., `GV_000001` jumps `1791906908 -> 1791907011 -> 1791906962`). Furthermore, `eval_cp10d_multicamera_reid.py` **swaps `CAM_02` and `CAM_03`** (`CAM_02` -> `JOB-CAM03-155532`, `CAM_03` -> `JOB-CAM02-155602`), parses start times from filenames instead of NTP metadata, and has `ground_truth_labels_available: false` (no precision/recall/IDF1 measured). Also `ambiguity_margin=0.05` is stored at `L235` and never used.
  - *Expected:* Enforce camera-topology & speed-feasibility bounds when calibrated timestamps exist (or flag `temporal_status: "unsynchronized"` rather than asserting confirmed transitions); fix camera/job mapping; create a small human-labeled ground-truth eval set before citing accuracy.
  - *Impact:* Physically impossible backwards-in-time vehicle matches are labeled `"confirmed"`.
  - *Fix:* Enforce `time_delta_seconds >= min_feasible_time` (when NTP-synced) and reject/flag infeasible links; remove swapped mapping in `eval_cp10d_multicamera_reid.py`.
  - *Verification:* Assert 0 accepted links have negative `time_delta_seconds` on synchronized cameras, and report real IDF1/HOTA/Rank-1 on a labeled multi-camera test subset.

- **AI-03 · High · Confirmed · `ocr/license_plate_ocr.py:42-47, 114-115, 199-200`, `tracking/unified_vehicle_pipeline.py:357-429`, `runs/video_testing/JOB-CAM03-155532/job_state.json:28-35`**
  - *Actual:* `BASELINE_INDIAN_PLATE_REGEX` (`^[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{4}$`) permits 0 series letters (e.g. `TN343822` accepted as `stable`), excludes BH/military/diplomatic plates, and **never enforces `INDIAN_STATE_CODES`** when initial regex matches (only `-0.5` penalty in disambiguation!) — so invalid state **`YN34E2928`** gets `valid_format=True`. Fallback voting promotes single non-regex reads `>=0.50` into `tentative` — allowing **`"ANO"`, `"FO"`, `"WN34"`, `"1121"`, `"ATHANOOR"`, `"434"`, `"382"`**. Plate duplication/bleed confirmed in CP10-D: **`TN34F6843`** split across **4 global entities** (`GV_000024` bus, `GV_000093` auto_rickshaw, `GV_000169` truck, `GV_000170` bus).
  - *Expected:* Enforce `INDIAN_STATE_CODES` (plus BH series pattern), reject non-alphanumeric/short fragments from `"tentative"` plate display (keep in raw debug field), and resolve cross-track plate bleed inside a single camera.
  - *Impact:* Garbage OCR tokens displayed to operators and stored in `license_plates`; legitimate vehicles split into duplicate entities.
  - *Fix:* Validate state prefix after regex match, separate `raw_ocr_text` from `candidate_plate_text`, add BH regex, tighten tentative gate (length + alpha+digit), evaluate OCR on a labeled crop set.
  - *Verification:* Unit-test `YN34E2928`, `ANO`, `434`, `22BH1234AA` — verify invalid state/fragments are rejected and BH format is handled cleanly.

- **AI-04 · High · Confirmed · `scripts/inference/run_video_testing_pipeline.py:229-234`, `backend/app/api/v1/video_testing.py:122-124`**
  - *Actual:* Both the subprocess runner script AND the FastAPI background worker call `ingest_tracks(..., commit=True)` on the exact same `unified_vehicle_tracks.json` for every uploaded job.
  - *Expected:* Single owner of DB persistence (the backend worker, after reading job output JSON).
  - *Impact:* Redundant DB writes, risk of partial state/race conditions, and subprocess runner needlessly depends on `backend/app` imports and DB credentials.
  - *Fix:* Remove DB ingestion from `run_video_testing_pipeline.py` (make it pure AI-to-JSON artifact writer); keep DB ingestion strictly in `video_testing.py`.
  - *Verification:* Upload a test video in isolated env and verify `ingest_tracks` executes exactly once per job.

- **AI-05 · High · Confirmed · `tracking/{cross_camera_matching,cross_camera_reid}.py`, `scripts/inference/{process_uploaded_videos,run_real_multicamera_test}.py`**
  - *Actual:* **Four divergent cross-camera matching implementations** exist with conflicting weights, thresholds, clustering, and plate-association logic (`run_real_multicamera_test.py` ignores its own fusion score and merges same-camera plates; `process_uploaded_videos.py` uses ad-hoc `0.50/0.50` / `0.65` with no clustering; `cross_camera_matching.py` is order-dependent greedy; `cross_camera_reid.py` has anti-poisoning cluster merge but class-only bug & no temporal gate). `run_real_multicamera_test.py` also processes `data/images/camera 1/ChatGPT Image Sep 22, 2026, 06_42_35 PM.png` (AI-generated still image, not CCTV).
  - *Expected:* One canonical `MultiCameraVehicleMatcher` reused by all scripts and backend integration.
  - *Impact:* Conflicting results and evaluation reports that don't reflect production code.
  - *Fix:* Consolidate onto repaired `tracking/cross_camera_reid.py` and deprecate/delete legacy ad-hoc matchers after review.
  - *Verification:* Verify all multi-camera runners import `MultiCameraVehicleMatcher` and produce deterministic identical outputs for the same input tracks.

- **AI-06 · Medium · Confirmed · `ai_engine/integration/ai_backend_ingestion.py:33-133, 147-242`, `backend_client.py:35-45, 114-124`**
  - *Actual:* `sanitize_track` drops `last_bbox` and `detector_confidence`; `sanitize_trajectory` drops segment `match_score`/`reid_similarity`/`available_evidence` and `observations` (all accepted by `ai_contracts.py`); `backend_client.py` sends no auth headers, no retries/backoff, no idempotency key; `ai_backend_ingestion.py` logs warnings on partial failures yet still returns `"success": True`. Only `matched=True` pairs are sent to `/ingest/matches` (review/rejected audit trail lost).
  - *Expected:* Forward full contract fields, attach service auth header + retry with backoff on 5xx, return `success: False` (or structured `partial_failure`) when any step fails.
  - *Impact:* Lost evidence fields and silent partial ingestion failures.
  - *Fix:* Expand sanitizers to preserve all schema fields, add auth/retry/idempotency headers, propagate failure counts.
  - *Verification:* Mock `/ingest/trajectories` returning HTTP 500 -> assert `ai_backend_ingestion.py` returns `success: False` and lists the failed step.

- **AI-07 · Medium · Confirmed · `configs/default_config.yaml:31-32, 54-55`, `configs/cameras.yaml`, `analytics/traffic_analytics.py:150-156, 566-594`, `README.md:30,92,110,176`, `reports/CP10-D_MULTICAMERA_REID_REPORT.md`**
  - *Actual:* Stale/divergent configs and docs:
    - `default_config.yaml` points to missing `models/yolov8n.pt`, `models/yolov8n-plate.pt`, `models/osnet_x0_25.pth` (actual code loads UVH-26/plate `best.pt` and `osnet_ain_x1_0_vehicle_reid.pt`).
    - `analytics/traffic_analytics.py:566-594` **hardcodes transition probability strings** (`"66.67% (6 / 9)"`, `"33.33% (3 / 9)"`, `"100.0% (5 / 5)"`) in generated HTML, ignoring the `transition_probs` argument! Also extrapolates 2.5s window to `44,595.4 vph`.
    - `CP10-D` report misstates OSNet-AIN expansion, preprocessing (`256x128` + ImageNet vs actual `208x208` + `[0,1]`), and crop area (`1600 px²` vs actual `20x20 = 400 px²`).
    - `README.md` cites **Qwen3-VL** (0 code refs; local unwired VLM is **Florence-2-base**).
    - `tracking/unified_vehicle_pipeline.py:456-478` omits `class_status`, `class_confidence`, `class_switches`, and per-frame bbox/centroid trajectories from exported JSON.
    - Root `pytest` fails collection on 3 unit test files without `PYTHONPATH=backend`.
  - *Expected:* Single source of truth for model paths, preprocessing specs, and camera metadata; dynamic HTML rendering; properly packaged Python imports (`pyproject.toml`).
  - *Impact:* Onboarding confusion, wrong model/benchmark claims, broken standalone `pytest`.
  - *Fix:* Update YAML defaults/docs to match actual code & weights; fix hardcoded HTML strings in `traffic_analytics.py`; add `pyproject.toml` or `conftest.py` for clean test imports.
  - *Verification:* Run `pytest` from repo root without manual `PYTHONPATH`; generate analytics HTML with modified probabilities and confirm HTML updates dynamically.

---

## C. End-to-End Integration Gaps

| # | Stage Connection | Producer → Consumer | Data Format / Schema | Key Files / Functions | Impl.? | Evidence Status | Missing / Incompatible Fields & Error Handling |
|---|---|---|---|---|---|---|---|
| 1 | Video input → Detection | OpenCV / Upload → UVH-26 YOLOv8n | BGR frame `(H,W,3)` → `[x1,y1,x2,y2,conf,cls]` | `video_testing.py` → `run_video_testing_pipeline.py` → `unified_vehicle_pipeline.py:498` | Yes | Real single-video runs (`4.43–8.42 FPS`) | No RTSP ingestion; `ffmpeg` required; 300s timeout < `436.57s` clip runtime; no magic-byte check. |
| 2 | Detection → Plate detection | Full frame → Plate YOLOv8n (`imgsz=1280`) | `[x1,y1,x2,y2,conf]` | `unified_vehicle_pipeline.py:506` | Yes | Real single-video runs | Hardcoded weights path (`runs/detect/runs/...`); no fallback detector. |
| 3 | Plate det → Plate-to-vehicle assoc | Vehicle tracks + plates → `PlateVehicleAssociator` | `UnifiedVehicleTrack` ↔ plate bbox | `plate_vehicle_associator.py`, `unified_vehicle_pipeline.py:701` | Yes | 18/18 unit tests + run artifact | `plate_track_pipeline.py` uses stateless mode; `run_real_multicamera_test.py` bypasses it entirely. |
| 4 | Plate crop → OCR + Voting | Crop `(H,W,3)` → `LicensePlateOCR` → track vote | `(text, conf[0..1], valid_format)` → `plate_status` | `ocr/license_plate_ocr.py`, `unified_vehicle_pipeline.py:357-429` | Yes | Real runs, **no ground-truth accuracy** | CPU-only (`use_gpu=False`); `INDIAN_STATE_CODES` unenforced; BH/military missing; non-plate fragments become `"tentative"`. |
| 5 | Detection → Local tracking | Detections → ByteTrack | Local `track_id: int` + `class` vote | `tracker_config.yaml`, `unified_vehicle_pipeline.py:977` | Yes | 12/12 unit tests + run artifact | IDs reset per video; `class_status`/`class_confidence`/per-frame trail dropped from JSON; inconsistent class logic across trackers. |
| 6 | Vehicle crop → Re-ID | Unannotated crop → `OSNetAIN` | `512-D float32` L2-norm (`208x208`, `[0,1]`) | `reid/vehicle_reid.py`, `unified_vehicle_pipeline.py:344` | Yes | Real extraction (`weights/` exists) | Mean embedding collapses multi-angle views; `reid_embedding` not persisted in DB (no vector column). |
| 7 | Re-ID + OCR + Class → Cross-camera matching | Track records → `MultiCameraVehicleMatcher` | `CrossCameraMatch` (`score[0..1]`, `decision`) | `tracking/cross_camera_reid.py` (+ 3 divergent copies) | Yes | 21/21 unit tests (**missed bug!**) | **Class-only `score=1.0` bypass** (`63/312` accepts); **no temporal ordering** (`157/312` negative); **no topology/speed gate**; `ambiguity_margin` unused. |
| 8 | Matches → Global vehicle IDs | Cluster merge → `GlobalVehicle` | `GV_xxxxxx` (per-run) vs `GV-{norm_plate}` (backend) | `cross_camera_reid.py:539`, `ingest_service.py:122-196` | Yes | Run artifact (**no ground truth**) | **ID scheme conflict**: AI emits sequential `GV_000001`; backend `ingest_tracks` emits `GV-TN34T2858`; duplicate entities (`TN34F6843` across 4 GVs). |
| 9 | AI outputs → Ingestion | `ai_backend_ingestion.py` → `POST /api/v1/ingest/*` | JSON matching `ai_contracts.py` | `backend_client.py`, `detections.py` | Yes | Schema tests exist; **live DB unverified** | No auth/retry/idempotency; drops `last_bbox`/`detector_confidence`/segment scores; partial failure returns `success: True`; **double ingestion** in video-testing. |
| 10 | Ingestion → Database | `ingest_service.py` → PostgreSQL + PostGIS | SQLAlchemy 11 tables | `ingest_service.py`, `models/entities.py` | Yes | Migrations inspected; **live DB unverified** | `(camera_id, track_id)` collides across videos; `class_match` float vs `Boolean`; `0–1` vs `0–100` conf; `String(64)` timestamps; `max()` transition count bug; trajectory overwrite deletes history. |
| 11 | Database → API | FastAPI routers/services → JSON | `schemas/frontend.py` | `cameras,vehicles,plates,traffic,alerts,analytics,video_testing.py` | Yes | Only `/health`, `/status`, `/docs` tested | Zero auth; path traversal in `video_testing.py`; `.count()` crash on alert/incident POST; silent fake fallback on DB error; GET auto-seeds; Delhi vs Coimbatore mismatch; `analytics.py` serves simulated JSON file. |
| 12 | API → Frontend | `gisService.ts` / raw `fetch` → React pages | TypeScript interfaces (unvalidated at runtime) | `gisService.ts`, `pages/*.jsx`, `MapLibreTrackingMap.tsx` | Partial | Static audit only (**no browser test**) | Errors swallowed as `[]`; `VITE_API_BASE_URL` ignored in video/camera pages; `9920.0%` popup bug; `last_seen_cam` shown as timestamp; dead heatmap/trajectory wiring on Dashboard; fake VAHAN & live claims; **zero Analytics UI**. |

---

## D. Map Preservation and Reuse Plan

### D.1 Exact Files to Preserve vs Retire

**Preserve (active MapLibre stack):**
- `frontend/src/components/gis/MapLibreTrackingMap.tsx` (691 lines) — **primary reusable component**.
- `frontend/src/components/gis/MapLibreTrackingMap.css` (456 lines) — restyle CSS variables/surfaces for brown/white/black Figma palette without altering positioning/layout rules.
- `frontend/src/components/gis/mapcn/Map.tsx` (261 lines)
- `frontend/src/components/gis/mapcn/MapContext.tsx` (64 lines)
- `frontend/src/components/gis/mapcn/MapControls.tsx` (234 lines)
- `frontend/src/components/gis/mapcn/MapMarker.tsx` (166 lines)
- `frontend/src/components/gis/mapcn/MapPopup.tsx` (87 lines)
- `frontend/src/components/gis/mapcn/MapRoute.tsx` (261 lines)
- `frontend/src/components/gis/mapcn/mapcn.css` (269 lines)
- `frontend/src/components/gis/mapcn/index.ts`
- `frontend/src/lib/utils.ts` (for `cn()` helper)
- `frontend/public/maplibre-gl-worker.mjs` (**mandatory**: `Map.tsx:20` registers `/maplibre-gl-worker.mjs`; keep byte-matched to installed `maplibre-gl` version — current installed `6.14.0` dist worker is `508,314` bytes vs `508,323` bytes in `public/`, a 9-byte diff likely CRLF).
- **Required package:** `maplibre-gl` (`6.14.0`).

**Retire / Do NOT carry into new frontend (unused legacy Leaflet & Cesium):**
- `components/gis/TrafficMap.tsx` (silently drops 5 props: `tileLayerType`, `showResetButton`, `minZoom`, `maxZoom`, `children`).
- `components/gis/{CameraMarker,IncidentMarker,VehicleMarker,TrajectoryLine,MapLegend}.tsx` (React-Leaflet).
- `components/gis/GodsEyeGlobe.tsx` and `frontend/src/godeye/*` (Cesium).
- `leaflet`, `react-leaflet`, `@types/leaflet`, `cesium`, `vite-plugin-cesium` (and remove `leaflet/dist/leaflet.css` from `main.jsx` and `cesium()` from `vite.config.js` — significantly reduces bundle size and build complexity, and avoids carrying `THIRD_PARTY_LICENSES_GODS_EYE.txt` NC-licensed assets).
- `frontend/src/services/routingService.ts` (unused, calls public OSRM with hardcoded 45/35/20% corridors).

### D.2 Verified Map Architecture & Contracts

- **Initialization & Cleanup (`Map.tsx:142-224`):** Single `useEffect(..., [])` creates `new maplibregl.Map(...)` once per mount, attaches `ResizeObserver` to `containerRef.current` calling `map.resize()` whenever sidebars/panels change, and cleanly disconnects observer, detaches `style.load`/`load`/`move`/`click` listeners, and calls `map.remove()` on unmount. (Handles React 18 StrictMode double-mount cleanly.)
- **Basemap Provider & Styles (`Map.tsx:30-34`, `MapLibreTrackingMap.tsx:36-49`):** OpenFreeMap vector tiles — `liberty` (`https://tiles.openfreemap.org/styles/liberty`), `bright` (`.../bright`), `positron` (`.../positron`). Switcher buttons: `LIB` / `BRT` / `POS`.
- **Projection & Controls (`MapControls.tsx`):** Starts in `{ type: 'globe' }`; controls include Zoom In/Out, 3D Compass (rotates with bearing/pitch, click calls `resetNorthPitch`), 3D/2D Projection toggle (`globe` ↔ `mercator`), Locate Me (`navigator.geolocation`), Fullscreen toggle, Style switcher, and Predicted Routes toggle (only shown when `trajectory` is truthy). **Attribution:** `attributionControl: { compact: true }` (`Map.tsx:156-158`), styled cleanly and visible (`mapcn.css:252-269`).
- **Default Center, Bounds & Reset:** `MapLibreTrackingMap` defaults to `[11.0220, 76.9650]`, zoom `13.0` (`[lat, lng]`!). `Map.tsx` defaults to `[76.9580, 11.0183]`, zoom `13` (`[lng, lat]`!). `autoFitCoords` (`[lat, lng][]`) fits bounds with `padding: 80, maxZoom: 15.5, duration: 900`. **No built-in Reset View button** inside `MapLibreTrackingMap`.
- **Markers, Labels, Popups & Layers:** Camera pins (`MapMarker` + `MarkerContent` + `MarkerTooltip`, sequence badge, status dot), Trajectory polyline (`MapRoute` `#00C8FF`, width `4`), Detection sighting pins (`#1..#N`, latest in `#ea580c`), `MapPopup` for camera and detection, floating route legend, bottom telemetry HUD bar, center reticle overlay. **No heatmap layer, traffic zone polygon layer, incident marker layer, or draft-pin marker currently exists in MapLibre.**
- **Selection Events:** `onSelectCamera`, `onSelectDetection`, `onTogglePredictedRoutes`, `onMapClick` — synced to popups and `flyTo({ zoom: 15.5, duration: 900 })`.

### D.3 Map Bugs to Fix *During* Integration (Small Surgical Fixes, No Rewrite)

1. **CRITICAL — Style Switching Drops Route Layers (`Map.tsx:227-234`, `MapRoute.tsx:88-136`):**
   - `useEffect([mapInstance, resolvedStyle])` runs immediately on mount, calling `setStyle()` a second time redundantly!
   - Switching `LIB`/`BRT`/`POS` calls `setStyle()` *without* resetting `isStyleLoaded` to `false`. `MapRoute`'s `useEffect([isLoaded, map])` never re-runs after the new style loads, **erasing trajectory and predicted route lines**.
   - *Fix:* Guard initial mount with a `prevStyleRef`, reset `isStyleLoaded(false)` before `setStyle()`, and re-add layers on `style.load`.
2. **CRITICAL — Popup Confidence Bug (`MapLibreTrackingMap.tsx:567`):** `(popupDetection.confidence * 100).toFixed(1)%` renders `9920.0%` for `99.2` values. Use canonical `0–1` backend scale + safe formatter.
3. **HIGH — Hardcoded Fake Predicted Routes (`MapLibreTrackingMap.tsx:442-490`):** Straight lines `"NORTH ARTERY 45%"` and `"EAST HIGHWAY 35%"` (sums to 80%, ignores backend `RoutePrediction`). Gate behind real backend `routePredictions` prop; hide when `prediction_available === false`.
4. **HIGH — Duplicate-Instance Trigger in Caller (`DashboardPage.jsx:1019`):** Remove `key={`${selectedCity}-${mapResetKey}`}` and expose imperative `resetView()` / `flyToCamera()` via ref.
5. **MEDIUM — Coordinate-Order Inconsistency:** `MapLibreTrackingMap` props (`center`, `autoFitCoords`) take `[lat, lng]`, whereas `Map.tsx`, `MapMarker`, `MapPopup`, and `MapRoute` take `[lng, lat]`. Document strictly (or standardize props on `{ lat, lng }` objects in the wrapper type) while keeping `MapLibre` internals `[lng, lat]`.
6. **MEDIUM — Popup Sync & Camera Dedup/Offset:**
   - Closing popup (`onClose`) doesn't clear parent `selectedCamera`/`selectedDetection`, preventing re-opening by re-clicking the same list item.
   - `normalizeCamId` only aliases `CAM-001` variants; `CAM_02` and `CAM-002` stay distinct (good — they have different coords in YAML!), **but** duplicate-coordinate fanning (`L164-171`) silently shifts markers by ~180m with no visual indicator.
   - `cameraSequenceMap` overwrites earlier visit index on revisited cameras.
   - `MapControls.tsx:98-107` lacks a `fullscreenchange` event listener (icon goes stale after pressing `Esc`).
   - Legend/HUD show `cameras.length` as `"Active Sensor Node"` instead of online vs total count.
   - `Map.tsx` does not handle MapLibre `error` events (e.g., offline OpenFreeMap tiles leave spinner/blank map with no message).

### D.4 Step-by-Step Reuse Plan for the New Brown/White/Black Frontend

1. Copy `components/gis/MapLibreTrackingMap.{tsx,css}`, `components/gis/mapcn/*`, `lib/utils.ts`, and `public/maplibre-gl-worker.mjs` verbatim (plus `maplibre-gl` dependency) into the new app.
2. Wrap `<MapLibreTrackingMap />` in a single theme-token adapter stylesheet overriding ONLY surface/border/accent/text tokens (`--map-surface`, `--map-border`, `--map-accent`, `--map-text` mapped to brown/white/black palette), leaving marker anchors, `ResizeObserver`, worker setup, controls, attribution, and GeoJSON layers intact.
3. Add the surgical fixes from D.3 (`prevStyleRef` + `isStyleLoaded(false)`, `formatConfidence`, optional `routePredictions`, `draftPin`, `heatmapPoints`, `incidents`, `onPopupClose`, `fullscreenchange`, `error` fallback, `resetView` ref).
4. Note for the **new light/white theme**: OpenFreeMap `positron` (light) and `liberty` (street) fit brown/white/black very well; preserve all 3 styles (`liberty`, `bright`, `positron`) and verify popup/control contrast on both light and dark surfaces.
5. Keep `<MapLibreTrackingMap />` inside a flex/grid slot with `min-height: 0; min-width: 0; height: 100%;` — the existing `ResizeObserver` will handle collapsible sidebars/drawers automatically (never remount via React `key`!).

---

## E. New Frontend API Readiness

Existing endpoints are listed by canonical `/api/v1/*` path. **All proposed endpoints are explicitly marked `[PROPOSED]` and do not exist today.**

### E.1 Overview (replaces Dashboard)
- **Existing APIs & Exact Fields:**
  - `GET /health` -> `{ status: "ok" }` *(does NOT verify DB connectivity!)*
  - `GET /api/v1/cameras` -> `CameraResponse[]`: `id, name, latitude, longitude, status, lastDetection, vehicleCount, locationName, speedAvg, speedLimitKmh, speed_limit_kmh, roadName, road_name, fps, city, state`.
  - `GET /api/v1/vehicles?search&skip&limit` -> `dict[]`: `global_vehicle_id, vehicle_class, plate_text, match_confidence, camera_observations, first_seen_cam, last_seen_cam, camera_count, timeline[{camera_id,camera_name,road_name,timestamp,first_seen_frame,last_seen_frame,status,confidence}], created_at`.
  - `GET /api/v1/plates/captures?limit` -> `PlateCaptureResponse[]`: `id, plate, type, camId, timestamp, confidence (string!), status`.
  - `GET /api/v1/alerts` -> `AlertResponse[]`: `id, type, plate, location, severity, time, status`.
  - `GET /api/v1/traffic/events` -> `{ zones: TrafficZone[], incidents: TrafficIncident[] }`.
- **Missing / Proposed:**
  - `[PROPOSED]` `GET /api/v1/overview/summary` returning true DB `COUNT(*)` KPIs (`cameras_total`, `cameras_online`, `cameras_offline`, `global_vehicles_total`, `anpr_captures_total`, `anpr_stable_total`, `alerts_pending_total`, `db_connected`, `last_ingested_at`, `contains_synthetic_data`).
  - Missing fields on existing APIs: `first_seen_at`, `last_seen_at` (ISO timestamps) on `/vehicles`; `total` pagination envelope; `is_simulated` flag; real DB health in `/health/ready` (`[PROPOSED]`).
- **Reusable:** `MapLibreTrackingMap.tsx`, `gisService.ts` (after removing error swallowing & adding auth header).
- **UI-only vs Backend:** *Backend* required for true counts, readiness, timestamps, removing GET auto-seeding/offline fakes, and Coimbatore zones. *UI-only* for layout, KPI copy, heatmap toggle wiring, draft camera pin.
- **Map Requirements:** Persistent instance (no `key` remount), `cameras`, optional `trajectory`, optional `heatmapPoints`, `draftPin`, `onMapClick`, `resetView` ref.

### E.2 Monitor (replaces Live Cameras)
- **Existing APIs:** `GET /api/v1/cameras`, `GET /api/v1/cameras/{camera_id}`, `GET /api/v1/video-testing/jobs`, `GET /api/v1/video-testing/jobs/{job_id}/video` (FileResponse).
- **Missing / Proposed:**
  - `[PROPOSED]` `GET /api/v1/cameras/{camera_id}/feed` returning `{ feed_type: "recorded_replay"|"rtsp_live"|"none", stream_url, job_id, model_name, last_heartbeat_at, recorded_at, measured_fps }`.
  - `[PROPOSED]` `WS /api/v1/ws/live` for real-time telemetry (currently `subscribeToRealTimeUpdates` is a no-op).
  - Missing fields on `Camera`: `model_name`, `last_heartbeat_at`, `stream_source_type`, real measured `avg_speed_kmh` (not `speed_limit_kmh`!).
- **Reusable:** Camera selector logic from `CamerasPage.jsx`; `getCameras()` from `gisService.ts`.
- **UI-only vs Backend:** *Backend* required for camera-to-job/stream binding, heartbeat status, and path-traversal fix. *UI-only* for `"RECORDED REPLAY"` badge, online-only counter, `<video onError>`, removing external Google fallback image & hardcoded `NETRA-YOLO-v11`.
- **Map Requirements:** Optional mini-map showing selected camera via `MapLibreTrackingMap` with `selectedCamera` + `onSelectCamera`.

### E.3 Investigate (replaces Vehicle Tracking + ANPR Detection + Alerts)
- **Existing APIs:**
  - `GET /api/v1/vehicles?search&skip&limit`
  - `GET /api/v1/vehicles/{plate}/trajectory` -> `VehicleTrajectoryResponse`: `plate, status, totalDistanceKm, avgSpeedKmH, detections[{cameraId,cameraName,latitude,longitude,timestamp,plate,vehicleType,confidence,direction,speed}]`.
  - `GET /api/v1/plates/captures?limit`
  - `GET /api/v1/alerts`, `POST /api/v1/alerts` *(currently broken without `id`!)*
- **Missing / Proposed:**
  - `[PROPOSED]` `GET /api/v1/vehicles/{id_or_plate}/predictions` (reads `route_predictions` table — currently **write-only**!).
  - `[PROPOSED]` `GET /api/v1/vehicles/{id_or_plate}/matches` (reads `cross_camera_matches` evidence: `reid_similarity`, `plate_match`, `class_match`, `available_evidence`, `match_score`, `threshold`).
  - `[PROPOSED]` `PATCH /api/v1/alerts/{alert_id}` (status workflow: review/dismiss/verify — none exists today).
  - Missing fields on `VehicleTrajectoryResponse`: `global_vehicle_id`, `is_simulated`, per-segment `distance_meters`, `travel_time_seconds`, `average_speed_kmh`, `travel_time_feasible`, `match_score`, `reid_similarity`, `available_evidence`, `observed_at` (ISO `TIMESTAMPTZ`).
  - Missing filters/pagination on `/plates/captures`: `search`, `status`, `camera_id`, `from`, `to`, `offset`, `total`.
  - Missing fields on `PlateCaptureResponse`: numeric `confidence (0..1)`, `raw_plate_status`, `format_valid`, `registry_status: "not_connected"`, `observed_at`, `source_job_id`, `global_vehicle_id`.
- **Reusable:** `MapLibreTrackingMap.tsx`, `normalizePlate()` in `gisService.ts`, polling structure (refactored with `AbortController`).
- **UI-only vs Backend:** *Backend* required for predictions/matches read APIs, numeric 0–1 confidence, real segment metrics, server-side ANPR search, alert PATCH, fixing `POST /alerts` crash, removing VAHAN/fake fallback data. *UI-only* for timeline cards, embossed plate display, accessibility, `ERROR` UI state.
- **Map Requirements:** Full interactive `MapLibreTrackingMap` with `cameras`, `trajectory`, `selectedDetection`, `selectedCamera`, `routePredictions` (real only!), `onPopupClose`, `autoFitCoords`, `style` switching fix.

### E.4 Analytics (NEW screen — does not exist today)
- **Existing APIs:**
  - `GET /api/v1/analytics/summary` *(currently serves simulated JSON file first!)*
  - `GET /api/v1/analytics/heatmap` -> `{ heatmap_points: [...] }`
  - `GET /api/v1/analytics/od-matrix` -> `{ cameras, matrix, origin_counts, destination_counts, total_trips }`
  - `GET /api/v1/analytics/routes` -> `{ route_densities: [{from_camera,to_camera,vehicle_count}], total_transitions }`
- **Missing / Proposed:**
  - `[PROPOSED]` Query parameters `?from=&to=&camera_id=&include_simulated=false` across all `/analytics/*` endpoints.
  - Missing in DB fallback of `/analytics/summary`: `vehicle_class_statistics`, `time_series_statistics` (bucketed by hour/day), `route_prediction_statistics`, `generated_at`, `is_simulated`, `observation_window_seconds` (so burst-rate caveats are transparent).
- **Reusable:** Dead stubs `getTrafficAnalytics()` and `getOdMatrix()` in `gisService.ts` (update to `/api/v1/analytics/*`).
- **UI-only vs Backend:** *Backend* required to default to DB aggregation, add class/time-series breakdowns, and enforce `is_simulated` labeling. *UI-only* for chart components (no charting library is currently installed in `package.json` — choose one during new frontend setup).
- **Map Requirements:** `MapLibreTrackingMap` extended with a GeoJSON `heatmap` layer and/or weighted corridor line layer from `/analytics/routes`.

### E.5 Video Lab (replaces Live Video Testing)
- **Existing APIs:**
  - `POST /api/v1/video-testing/jobs` (multipart `camera_id`, `file`)
  - `GET /api/v1/video-testing/jobs`
  - `GET /api/v1/video-testing/jobs/{job_id}`
  - `GET /api/v1/video-testing/jobs/{job_id}/video`
  - `GET /api/v1/video-testing/outputs/{video_stem}/video`
- **Missing / Proposed:**
  - `[PROPOSED]` `DELETE /api/v1/video-testing/jobs/{job_id}` (cleanup/retry failed jobs) and `GET /api/v1/video-testing/jobs/{job_id}/telemetry` (full `unified_vehicle_tracks.json` with bboxes & confidences).
  - `[PROPOSED]` `POST /api/v1/video-testing/sample` (if sample clip is retained, serve from a configured asset path instead of hardcoded `test-smoke-001`).
  - Missing on job state: `pipeline_version`, `models_used` (`yolov8n_uvh26`, `yolov8n_plate`, `paddleocr`, `osnet_ain_x1_0`), `upload_size_bytes`, `video_duration_sec`, `video_resolution`, `warnings` (e.g., if `db_ingest_error` occurred).
- **Reusable:** `STAGES` progression concept, XHR upload logic (refactored into a service using `VITE_API_BASE_URL` with abort + rendered progress bar).
- **UI-only vs Backend:** *Backend* required for path-traversal validation, single DB ingestion, auth, job queue/timeout fix, magic-byte validation, `models_used` metadata, and unique `(source_job_id, camera_id, track_id)` persistence. *UI-only* for drag-drop zone, progress bar, dynamic job list, `<video onError>`.
- **Map Requirements:** Optional camera location preview pin for selected camera node.

---

## F. Prioritized Repair Sequence

1. **Phase 0 — Blockers & Safety (Before Any Integration)**
   1. Fix class-only cross-camera match inflation (`AI-01`) + add negative unit test.
   2. Enforce authentication/API-key protection (`BE-01`) + fix path traversal & upload hardening (`BE-02`) + isolate test DB (`BE-08`).
   3. Fix `POST /api/v1/alerts` and `/traffic/events/incidents` `.count()` crash (`BE-04`).
   4. Stop double DB ingestion in video testing (`AI-04`) and raise/decouple the 300s worker timeout (`BE-02`).

2. **Phase 1 — Data Truthfulness & Canonical Contracts**
   5. Standardize confidence scale to `0.0–1.0` across AI, schemas, DB, API, and UI (`TRK-01`, `ANPR-02`).
   6. Remove silent fake fallbacks on DB error, remove GET auto-seeding, remove Delhi-NCR defaults, and stop `analytics.py` serving `simulated_multi_camera` JSON by default (`BE-03`, `BE-05`).
   7. Key observations by `(source_job_id, camera_id, track_id)`, add `observed_at TIMESTAMPTZ`, `is_synthetic`, `plate_text_norm`, fix `class_match` type, add `CREATE EXTENSION IF NOT EXISTS postgis` to Migration 1 (`BE-06`), and resolve camera ID drift (`CAM_01..03` vs `CAM-001..012`, `CAM_03` coords, `CAM_04`).
   8. Add missing read endpoints (`overview/summary`, `vehicles/{id}/predictions`, `vehicles/{id}/matches`, `cameras/{id}/feed`, server-side ANPR search, DB-aggregated analytics with class/time-series) and remove VAHAN / `"LIVE"` / `"NETRA-YOLO-v11"` / `"Qwen3-VL"` / fake-compliance claims (`ANPR-01`, `CAM-01`, `CAM-02`, `SH-01`, `SH-02`, `AI-07`).

3. **Phase 2 — AI Pipeline Accuracy & Validation**
   9. Enforce temporal ordering & topology constraints in `cross_camera_reid.py`; fix swapped `CAM_02`/`CAM_03` in `eval_cp10d_multicamera_reid.py`; consolidate the 4 divergent matchers (`AI-02`, `AI-05`).
   10. Enforce `INDIAN_STATE_CODES`, support BH format, stop non-plate fragments entering `"tentative"`, resolve single-camera plate bleed (`AI-03`).
   11. Build a small human-labeled multi-camera ground-truth benchmark to measure real detection mAP, OCR exact-match accuracy, and Re-ID IDF1/Rank-1 (replacing hardcoded `"PASS"` scripts).

4. **Phase 3 — Map Surgical Fixes & New Frontend Integration**
   12. Fix `Map.tsx` style-switch layer drop & redundant `setStyle`, `MapLibreTrackingMap.tsx` popup confidence, hardcoded predicted routes, popup close sync, `fullscreenchange`, `draftPin`, `heatmap` layer, and `resetView` ref (`D.3`).
   13. Build the new brown/white/black screens (Overview, Monitor, Investigate, Analytics, Video Lab) against the repaired `/api/v1/*` contracts, using a single API client (`VITE_API_BASE_URL`, auth token, typed error propagation) and dropping legacy Leaflet/Cesium/unused components.
   14. Add real backend-driven login flow (retiring client-side `localStorage` auth) and make the app responsive and keyboard-accessible (`SH-01`, `TRK-04`, `VID-03`, `INT-01`).

---

## G. Checks Executed and Remaining Unknowns

### G.1 Safe Targeted Checks Executed

| # | Command Executed | Result |
|---|---|---|
| 1 | `cd backend; .\.venv\Scripts\python.exe -m pytest tests\test_security.py tests\test_health.py -v --tb=short` | **EXIT 0 — 6 passed, 2 warnings in 2.63s.** Confirmed `/health`, `/api/v1/status` (still reports `"waiting_for_ai_json_contract"`), `/docs`, bcrypt & JWT helpers. Zero DB queries. |
| 2 | `.\venv\Scripts\python.exe -m pytest tests\test_environment.py tests\test_class_stability.py tests\test_cross_camera_reid.py tests\test_plate_association.py tests\test_plate_cropping.py tests\test_vehicle_cropping.py -v --tb=short` | **EXIT 2 — 3 collection errors in 15.31s.** `tests/test_class_stability.py:26`, `tests/test_cross_camera_reid.py:43`, and `tests/test_plate_association.py:46` fail with `ModuleNotFoundError: No module named 'app'` when run from repo root without `PYTHONPATH=backend`. |
| 3 | `$env:PYTHONPATH = 'backend'; .\venv\Scripts\python.exe -m pytest tests\test_environment.py tests\test_class_stability.py tests\test_cross_camera_reid.py tests\test_plate_association.py tests\test_plate_cropping.py tests\test_vehicle_cropping.py -v --tb=short` | **EXIT 0 — 82 passed in 3.21s.** Pure unit tests (mocks + `tmp_path`). Note: `test_cross_camera_reid.py::test_06_missing_appearance_embeddings` passes despite the class-only `match_score=1.0` defect. |
| 4 | `cd frontend; npx --no-install tsc --noEmit` | **EXIT 0 — no errors emitted.** Caveat: `tsconfig.json` has `"strict": false` and `"allowJs": true`, so `.jsx` pages and strict null/type mismatches (such as `confidence` `0–1` vs `0–100`) are not caught. |
| 5 | Read-only filesystem/git/hash checks (PowerShell) | Confirmed `node v24.14.0`, `npm 11.9.0`, Python `3.11.5` in both `venv` and `backend\.venv`; confirmed `maplibre-gl 6.14.0`; confirmed `runs/`, `weights/*`, `backend/.env`, `frontend/.env.production` are gitignored; confirmed `scripts/run_video_testing_pipeline.py` is a wrapper shim to `scripts/inference/run_video_testing_pipeline.py`; verified exact `runs/checkpoint10d/` and `runs/analytics/` JSON contents. |

### G.2 Checks NOT Executed (and Blockers)

- **PostgreSQL/PostGIS live queries, migrations, and DB-dependent tests** (`test_db_and_postgis.py`, `test_frontend_apis.py`, `test_ingestion.py`, `test_real_ai_integration.py`, `test_cp9_alignment.py`, `test_cp10_ingestion_integration.py`, `test_vehicle_plate_linking.py`, `test_video_testing.py`, `test_ai_backend_integration.py`): **Skipped** — no verified read-only DB connection authorized, and 7 of 11 backend tests mutate the live DB (`test_video_testing.py` also spawns a GPU job).
- **Frontend production build (`npm run build`)**: **Skipped** — writes artifacts to `frontend/dist/`; audit scope prohibits modifying build/app artifacts.
- **Browser / visual / MapLibre WebGL / responsive / accessibility runtime tests**: **Skipped** — requires running backend/DB/frontend servers and live network tile/font access.
- **AI model inference tests** (`ocr/test_license_plate_ocr.py`, `reid/test_vehicle_reid.py`, `test_incident_detector.py::test_12`, `test_vlm_analyzer.py::test_16`, `scripts/evaluation/eval_*`): **Skipped** — audit scope prohibits expensive inference, model downloads, or writing `runs/` outputs.
- **Live proxy / stack test** (`test_frontend_live_proxy.py`, `verify_cp12_frontend_integration.py`): **Skipped** — requires live running services.

### G.3 Remaining Unknowns

1. Actual row counts, contents, synthetic-vs-real mix, PostgreSQL/PostGIS versions, and current Alembic revision in the live `netra_db` (contradictory versions across prior `verify_cp9/10/11/12` reports: PG `16.10` vs `18.6`, PostGIS `3.5.2` vs `3.6`).
2. Whether `ffmpeg` is installed on the host `PATH` and what exact H.264 transcode settings `scripts/inference/run_video_testing_pipeline.py` succeeds with on this machine.
3. True accuracy metrics (mAP, MOTA/IDF1, OCR exact-match CER/WER, Re-ID Rank-1) — **no human-labeled multi-camera ground truth exists in the repository**.
4. Whether the production deployment target (`frontend/.env.production` -> remote backend) hosts the large gitignored `runs/video_testing/` MP4s (~103–151 MB each) anywhere, or whether those videos exist only locally.
5. Runtime MapLibre GL `6.14.0` behavior with `public/maplibre-gl-worker.mjs` (9-byte size diff vs `node_modules`) and OpenFreeMap tiles in a live browser, plus actual Vite production bundle size after removing unused Cesium/Leaflet packages.
6. Whether any `THIRD_PARTY_LICENSES_GODS_EYE.txt` non-commercial assets still reside in `frontend/src/godeye/` or `frontend/public/` (only license text was audited; `src/godeye/` contains JS/CSS utility code).

---

## Five Highest-Priority Issues

1. **AI-01 (Critical) — Class-only cross-camera match inflation (`match_score = 1.0`):** `63 / 312` (20.2%) accepted matches in `runs/checkpoint10d/` have `available_evidence: ["class"]` only, bypassing `min_reid_for_accept` (`tracking/cross_camera_reid.py:306-341, 444-453`).
2. **BE-01 / SH-01 (Critical) — Zero backend authentication + client-side hardcoded login:** Every read, write, ingest, and GPU-job endpoint is completely open; login validates plaintext credentials in client JS (`LoginPage.jsx:21-22, 39-54`).
3. **TRK-01 (Critical) — Confidence scale mismatch (`9920.0%` popup & broken bar):** `MapLibreTrackingMap.tsx:567` multiplies `99.2` by `100`, `TrackingPage.jsx:427` uses `0–1` as CSS width `%`, and `traffic_service.py` formats raw values as `%`.
4. **BE-02 (Critical) — Path traversal, unvalidated uploads, and 300s timeout < 436.57s job runtime in `video_testing.py`:** Also double-ingests tracks (`AI-04`) and lacks `VITE_API_BASE_URL` on the frontend (`VID-01`).
5. **ANPR-01 / CAM-01 / BE-03 / BE-05 (Critical/High) — Systemic data truthfulness defects:** Fake `"VAHAN 4.0 Synced"`, `"LIVE OPTICAL STREAM"` on looping recorded MP4s, `analytics.py` serving `simulated_multi_camera` JSON (`44,595.4 vph`) before live DB queries, and offline/GET auto-seeded fake Delhi-NCR/Coimbatore records.

## Recommended First Repair Task

**Remediate `AI-01` (class-only match bypass) in `tracking/cross_camera_reid.py` and `tracking/cross_camera_matching.py`**, and add a regression unit test in `tests/test_cross_camera_reid.py` asserting that `reid=None, plate=None, class_match=1.0` returns `matched=False` (plus rejecting negative `time_delta_seconds` when timestamps are synchronized). It is isolated, requires zero DB or frontend changes, directly prevents poisoned global vehicle identities from flowing into the new frontend, and can be verified immediately in <5 seconds via the existing pure unit test suite (`PYTHONPATH=backend pytest`). (Follow immediately with `BE-04`, `BE-01`/`BE-02`, and `AI-04` before backend/frontend integration.)

*(No fixes have been implemented. Awaiting your review of these findings before editing any files.)*
