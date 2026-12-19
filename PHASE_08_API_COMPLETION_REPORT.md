# Phase 08 — API Completion & Stage 2 Report

**Database Verified:** `Netra` (`127.0.0.1:5432`, Alembic `3b7c9d1e4f2a`)  
**Stage 2 Status:** Completed (pending explicit approval for historical data cleanup or Stage 3).

---

## 1. API Coverage Matrix

| Screen | Required Functionality | Endpoint | Phase 08 Status |
|---|---|---|---|
| **Overview** | Totals, vehicle/plate lists, map cameras | `/api/v1/vehicles`, `/api/v1/plates/captures`, `/api/v1/cameras`, `/api/v1/analytics/summary` | Connected (Stage 1 + Phase 08 totals) |
| **Monitor** | Camera grid & recorded/unavailable feed states | `/api/v1/cameras`, `/api/v1/video-testing/jobs` | Connected (RTSP out of scope until Stage 3+) |
| **Investigate — Vehicles** | Server-side pagination `total`, SQL `search`, `camera_id`, `vehicle_class`, `date_from`, `date_to` | `GET /api/v1/vehicles?include_meta=true` + `X-Total-Count` | **Completed & Connected** |
| **Investigate — Plates** | Server-side pagination `total`, SQL `search`, `camera_id`, `vehicle_class`, `status`, `date_from`, `date_to` | `GET /api/v1/plates/captures?include_meta=true` + `X-Total-Count` | **Completed & Connected** |
| **Investigate — Matches** | Stored cross-camera Re-ID match evidence (including legacy `global_vehicle_id IS NULL` rows via `(camera_id, track_id)`) | `GET /api/v1/vehicles/{id_or_plate}/matches` | **Completed & Connected** |
| **Investigate — Predictions** | Stored route predictions without fabricating missing predictions | `GET /api/v1/vehicles/{id_or_plate}/predictions` | **Completed & Connected** |
| **Analytics** | DB-backed `time_series_statistics` (`total_observations` vs `unique_global_vehicles` separated) + `camera_id`, `date_from`, `date_to` SQL filters | `GET /api/v1/analytics/summary` | **Completed & Connected** |
| **Video Lab** | Upload, job status polling, video playback | `/api/v1/video-testing/jobs` | Connected (Phase 05) |

---

## 2. Backend & Frontend Changes

### Backend
- **`backend/app/api/v1/vehicles.py`**:
  - Added `camera_id`, `vehicle_class`, `date_from`, `date_to`, `include_meta`, and `X-Total-Count` header to `GET /api/v1/vehicles`, using `func.count(...).over()` window function so SQL query count remains `<= 3` per request (preserving Phase 07 N+1 fix).
  - Added `GET /api/v1/vehicles/{id_or_plate}/matches` resolving matches by `global_vehicle_id` or `(camera_id, track_id)` pairs.
  - Added `GET /api/v1/vehicles/{id_or_plate}/predictions` returning stored `RoutePrediction` records without fabrication.
- **`backend/app/api/v1/plates.py` & `backend/app/services/traffic_service.py`**:
  - Updated `get_recent_plate_captures` and `GET /api/v1/plates/captures` to support SQL-side `search`, `camera_id`, `vehicle_class`, `status`, `date_from`, `date_to`, `skip`, `limit`, `include_meta`, and `X-Total-Count`, without falling back to unfiltered `LicensePlate` rows when filtered `VehicleObservation` queries return `0` rows.
- **`backend/app/api/v1/analytics.py`**:
  - Added `date_from`, `date_to`, and `camera_id` SQL filters and DB-backed `time_series_statistics` (`date_trunc` on PostgreSQL, `strftime` on SQLite) keeping `total_observations` and `unique_global_vehicles` distinct.

### Frontend
- **`frontend/src/api/types.ts`**, **`frontend/src/api/client.ts`**, **`frontend/src/api/adapters.ts`**:
  - Added `PaginatedResponse<T>`, `RawVehicleMatchesResponse`, `RawVehiclePredictionsResponse`, `vehiclesPage`, `plateCapturesPage`, `vehicleMatches`, `vehiclePredictions`, and filtered `analyticsSummary`.
  - Updated `adaptAnalyticsSummary` to adapt DB `time_series_statistics` buckets (`bucket_start` / `timestamp`) alongside checkpoint format.
- **`frontend/src/screens/Investigate.tsx`**:
  - Wired SQL filters (`dateFrom`, `dateTo`, `camera`, `cls`) and server-side pagination (`total`) for Vehicle Journeys and Plate Observations.
  - Wired `Workspace` Cross-camera matches and Route predictions panels to the new read endpoints with honest empty/unavailable states.
- **`frontend/src/screens/Analytics.tsx`**:
  - Wired `camera_id`, `date_from`, and `date_to` controls to `netraApi.analyticsSummary`.

---

## 3. Targeted Test & Read-Only Live Verification Results

| Check | Result | Details |
|---|---|---|
| `.\backend\.venv\Scripts\python.exe -m pytest backend/tests/test_phase06_data_consistency.py backend/tests/test_phase07_performance_provenance.py backend/tests/test_phase08_apis.py -v` | **PASS** | `11 passed, 2 warnings in 1.35s` (Phase 06 + Phase 07 N+1 `<= 3` query check + Phase 08) |
| `cd frontend; npx --no-install tsc --noEmit; npm run build` | **PASS** | `0` TypeScript errors; Vite production build succeeded in `457ms` |
| Read-only live `TestClient(app)` check against `Netra` (`127.0.0.1:5432`) | **PASS** | `GET /api/v1/vehicles?include_meta=true&limit=25` -> `200` (`94.5ms`, `total=65`); `GET /api/v1/vehicles?camera_id=CAM-001&include_meta=true` -> `200` (`15.6ms`, `total=2`); `GET /api/v1/plates/captures?include_meta=true&limit=10` -> `200` (`13.8ms`, `total=41`); `GET /api/v1/vehicles/GV-TEST-001/matches` -> `200` (`10.1ms`, `2` matches); `GET /api/v1/vehicles/GV-TEST-001/predictions` -> `200` (`6.9ms`, `prediction_available=True`); `GET /api/v1/analytics/summary` -> `200` (`29.7ms`, `3` TS buckets); `GET /api/v1/analytics/summary?camera_id=CAM-001` -> `200` (`14.7ms`, `1` TS bucket) |
| `Netra` DB integrity check (before vs. after) | **PASS** | Exact match across all 11 tables (`cameras=12`, `global_vehicles=65`, `vehicle_observations=442`, `license_plates=36`, `cross_camera_matches=829`, `vehicle_trajectories=63`, `trajectory_segments=24`, `route_predictions=2`, `camera_transitions=4`, `alerts=5`, `traffic_events=2`) |
| Interactive browser walkthrough | **NOT APPLICABLE (Deferred)** | Deferred to Stage 4 per Phase 08 instructions |

---

## 4. Remaining Limitations & Stage 2 Assessment

- Historical records in `Netra` remain untouched pending user approval of `PHASE_08_DATA_CORRECTION_PLAN.md`.
- Single-bucket filtered analytics (e.g. `camera_id=CAM-001` returning `1` minute bucket) still intentionally display the honest `< 2 buckets` unavailable state in `Analytics.tsx` rather than fabricating a trend line.
- **Stage 2 Assessment:** Complete. All missing Stage 2 read APIs, SQL pagination/filtering, and frontend integrations are implemented and verified.

