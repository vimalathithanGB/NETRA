# NETRA Phase 07 — API Performance, Provenance & Analytics Accuracy Report

## 1. Confirmed Causes and Fixes

### 1.1 Slow `GET /api/v1/vehicles` Queries (N+1 & Full-Table Python Scan)
- **Confirmed cause:**
  1. `list_global_vehicles` in `backend/app/api/v1/vehicles.py` lazy-loaded `v.observations` for each returned `GlobalVehicle` and `o.camera` for each `VehicleObservation` (`1 + N_vehicles + N_cameras` queries — **57 SQL statements** for `limit=50`).
  2. When `search` was supplied, it loaded **all** `VehicleObservation` and `GlobalVehicle` rows into Python memory to normalize plate strings.
- **Fix:**
  - Added `selectinload(GlobalVehicle.observations).selectinload(VehicleObservation.camera)` so `GlobalVehicle`, `VehicleObservation`, and `Camera` load in **3 constant queries** regardless of `limit`.
  - Replaced Python full-table search with SQL `func.upper(func.replace(...))` + `exists(...)` correlated subquery on `VehicleObservation`.
  - Preserved pagination (`skip`, `limit`), ordering (`GlobalVehicle.global_vehicle_id`), and all response fields.

### 1.2 Separated Storage Source from Data Origin Provenance
- **Confirmed cause:** Phase 06 `analytics.py` and `trajectory_service.py` inferred `is_simulated = False` solely from rows residing in PostgreSQL. On `Netra`, stored rows include known seeded simulation records (`SIMULATED_ROAD_*`, `GV-TN-38-AB1234`, `GV-DL-04-C8891`, `GV-HR-26-DK5092`, `GV-UP-16-F3301`) alongside unlabelled historical/test observations.
- **Fix:**
  - Separated `storage_source` (`"database"` | `"memory_cache"` | `"checkpoint_file"`) from `data_origin` (`"real"` | `"simulated"` | `"mixed"` | `"unknown"`) and `is_simulated` (`True` when `"simulated"`, `None` when `"mixed"` or `"unknown"`, never `False` without verified real-world origin).
  - `job_id` presence alone is never treated as proof of `"real"` origin, and historical records were not modified or deleted.
  - Updated [types.ts](file:///d:/apps/coding/hackathon%20projects/SIH%202026/SIH2026-AI-ENGINE/frontend/src/api/types.ts), [adapters.ts](file:///d:/apps/coding/hackathon%20projects/SIH%202026/SIH2026-AI-ENGINE/frontend/src/api/adapters.ts), [Analytics.tsx](file:///d:/apps/coding/hackathon%20projects/SIH%202026/SIH2026-AI-ENGINE/frontend/src/screens/Analytics.tsx), and [Overview.tsx](file:///d:/apps/coding/hackathon%20projects/SIH%202026/SIH2026-AI-ENGINE/frontend/src/screens/Overview.tsx) to preserve and display `storageSource` vs `dataOrigin`, warning on both `'simulated'` and `'mixed'` origins.

### 1.3 Small Supported Screen & Analytics Connections Completed
- `backend/app/api/v1/analytics.py` DB aggregation now computes `unique_global_vehicles` per camera and `multi_camera_vehicles` (`13` on `Netra`) using SQL `GROUP BY` / `HAVING COUNT(DISTINCT camera_id) >= 2`, plus `vehicle_class_statistics` in one pass.
- `frontend/src/screens/Analytics.tsx` now displays both **Distinct global vehicles** (`65`) and **Total camera observations** (`442`) when `All cameras` is selected.

---

## 2. Before / After Query Counts and Latency (Local `Netra`, Read-Only)

| Operation (`Netra`: `65` vehicles, `442` observations, `12` cameras) | Before | After |
| --- | --- | --- |
| `list_global_vehicles(limit=50)` | **57 queries**, `135.1 ms` (warm; `>8s` cold timeout seen in Phase 06B) | **3 queries**, `108.8 ms` (cold process, $O(1)$ constant) |
| `list_global_vehicles(search="TN38", limit=50)` | **8 queries** + full-table Python scan, `14.4 ms` | **3 queries** (SQL-side filter, no full-table load), `13.0 ms` |
| `get_analytics_summary()` | Did not compute `multi_camera_vehicles` or `data_origin` | **11 queries**, `22.7 ms`, `storage_source="database"`, `data_origin="mixed"`, `is_simulated=None`, `multi_camera_vehicles=13` |

---

## 3. Tests Executed and Actual Results
- **Isolated pytest suite** (`test_phase07_performance_provenance.py`, `test_phase06_data_consistency.py`, `test_video_processing_reliability.py`, `test_security.py`, `test_health.py`): **18 passed in 2.16s** (proves constant `<= 3` queries for `limit=2` vs `limit=25` and `search`, plus `simulated` / `mixed` / `unknown` origin classification).
- **Frontend `tsc --noEmit` + `vite build`**: **PASS** — `tsc` exit `0`, `vite build` exit `0` in `466ms`.
- **Frontend adapter unit suite (`rolldown` + `node`)**: **8/8 passed**.

---

## 4. Remaining Gaps (Documented, Not Fabricated)
- Backend `GET /api/v1/vehicles` and `/plates/captures` still lack server-side `total` count and date-range/camera/class query params (UI states loaded caps & client-side filters honestly).
- Live RTSP streams, VAHAN/registry checks, review `PATCH` persistence, plate/vehicle crop URLs, `cross_camera_matches` / `route_predictions` read endpoints, and multi-bucket DB `time_series_statistics` remain unimplemented.
- Browser UI verification remains pending manual walkthrough.
