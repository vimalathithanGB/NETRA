# NETRA Phase 06 — Database Consistency & Data Truthfulness Report

> **Important Status Note:** Live application database integration is **NOT** complete yet because migration `3b7c9d1e4f2a_add_job_id_to_vehicle_observations.py` has been verified on an **isolated disposable PostgreSQL/PostGIS database (`netra_phase06_test`)** and **remains pending** on the existing application database (`netra_db`).

---

## 1. Changes and Evidence

### 1.1 Durable DB Ingestion Idempotency & Cross-Job Isolation
- **Observation row granularity:** Confirmed from `VehicleObservation` (`backend/app/models/entities.py`) and `ingest_service.py` that each row represents a **per-camera track summary** (`first_seen_frame`, `last_seen_frame`, `observation_count`, `valid_observation_count`, `best_ocr_confidence`, `last_bbox`).
- **Schema / ORM / Migration alignment:**
  - Updated [entities.py](file:///d:/apps/coding/hackathon%20projects/SIH%202026/SIH2026-AI-ENGINE/backend/app/models/entities.py) (`VehicleObservation.job_id` nullable `String(64)` + partial unique index `uq_obs_job_camera_track` on `(job_id, camera_id, track_id) WHERE job_id IS NOT NULL`).
  - Updated [3b7c9d1e4f2a_add_job_id_to_vehicle_observations.py](file:///d:/apps/coding/hackathon%20projects/SIH%202026/SIH2026-AI-ENGINE/backend/alembic/versions/3b7c9d1e4f2a_add_job_id_to_vehicle_observations.py) with `ix_vehicle_observations_job_id` and `uq_obs_job_camera_track`.
  - Updated [ai_contracts.py](file:///d:/apps/coding/hackathon%20projects/SIH%202026/SIH2026-AI-ENGINE/backend/app/schemas/ai_contracts.py) (`CameraTracksIngest.job_id`) and [detections.py](file:///d:/apps/coding/hackathon%20projects/SIH%202026/SIH2026-AI-ENGINE/backend/app/api/v1/detections.py).
  - Updated [ingest_service.py](file:///d:/apps/coding/hackathon%20projects/SIH%202026/SIH2026-AI-ENGINE/backend/app/services/ingest_service.py) (`ingest_tracks` + `_apply_track_update`) to query/upsert by `(job_id, camera_id, track_id)` and handle concurrent insert races via `db.begin_nested()` savepoint catching `IntegrityError`.
  - Removed receipt-file gating in [video_testing.py](file:///d:/apps/coding/hackathon%20projects/SIH%202026/SIH2026-AI-ENGINE/backend/app/api/v1/video_testing.py) (`_ingest_job_tracks`) so DB uniqueness—not `ingest_receipt.json`—guarantees idempotency even if a crash occurs after DB commit and before receipt write. Legacy `job_id IS NULL` rows are preserved untouched.

### 1.2 Removed `GET` Auto-Seeding & Fake Fallbacks
- [camera_service.py](file:///d:/apps/coding/hackathon%20projects/SIH%202026/SIH2026-AI-ENGINE/backend/app/services/camera_service.py): Removed `seed_default_cameras(db)` from `get_all_cameras`; DB errors now raise HTTP `503` instead of returning `DEFAULT_CAMERAS`; removed fake `"14:30:00"` and `"40 km/h"` defaults.
- [traffic_service.py](file:///d:/apps/coding/hackathon%20projects/SIH%202026/SIH2026-AI-ENGINE/backend/app/services/traffic_service.py): Removed `seed_default_traffic_events` and `seed_default_alerts` from `GET /traffic/events` and `GET /alerts`; DB errors now raise HTTP `503`; removed fake `DEFAULT_TRAFFIC_ZONES` / `DEFAULT_INCIDENTS` fallbacks.
- [vehicles.py](file:///d:/apps/coding/hackathon%20projects/SIH%202026/SIH2026-AI-ENGINE/backend/app/api/v1/vehicles.py) & [trajectory_service.py](file:///d:/apps/coding/hackathon%20projects/SIH%202026/SIH2026-AI-ENGINE/backend/app/services/trajectory_service.py): Removed hardcoded `GV_000001`/`TN07CY2784` and `GV_000002`/`TN38AB1234` fallbacks; DB errors now raise HTTP `503`.

### 1.3 Standardized Confidence Contracts & Honest Provenance
- [frontend.py](file:///d:/apps/coding/hackathon%20projects/SIH%202026/SIH2026-AI-ENGINE/backend/app/schemas/frontend.py), [traffic_service.py](file:///d:/apps/coding/hackathon%20projects/SIH%202026/SIH2026-AI-ENGINE/backend/app/services/traffic_service.py), [vehicles.py](file:///d:/apps/coding/hackathon%20projects/SIH%202026/SIH2026-AI-ENGINE/backend/app/api/v1/vehicles.py), and [trajectory_service.py](file:///d:/apps/coding/hackathon%20projects/SIH%202026/SIH2026-AI-ENGINE/backend/app/services/trajectory_service.py):
  - Removed fabricated `"98.5%"` / `"98.0%"` / `0.95` / `99.2` / `99.0` confidences and fake `"14:22:00"` / `"45 km/h"` / `"50 km/h"` / `"48 km/h"` defaults.
  - Kept OCR confidence and cross-camera `match_confidence` distinct.
  - Ambiguous legacy DB floats return `ocr_confidence=None`, `raw_confidence=<val>`, and `confidence_scale="unverified"` (never inferring scale from individual values or dividing `> 1` by `100`).
  - Replaced `"Verified"` plate status with `"Tentative"` (no VAHAN/registry claim).
- [analytics.py](file:///d:/apps/coding/hackathon%20projects/SIH%202026/SIH2026-AI-ENGINE/backend/app/api/v1/analytics.py): Queries real DB records **first** (`provenance: "database"`, `is_simulated: False`, with `vehicle_class_statistics`), raises `503` on DB failure, and only returns `runs/analytics/traffic_analytics_summary.json` when DB is empty with explicit `provenance: "simulated"`, `is_simulated: True`.
- [frontend/src/api/types.ts](file:///d:/apps/coding/hackathon%20projects/SIH%202026/SIH2026-AI-ENGINE/frontend/src/api/types.ts), [adapters.ts](file:///d:/apps/coding/hackathon%20projects/SIH%202026/SIH2026-AI-ENGINE/frontend/src/api/adapters.ts), [data.ts](file:///d:/apps/coding/hackathon%20projects/SIH%202026/SIH2026-AI-ENGINE/frontend/src/data.ts), [MapLibreTrackingMap.tsx](file:///d:/apps/coding/hackathon%20projects/SIH%202026/SIH2026-AI-ENGINE/frontend/src/components/gis/MapLibreTrackingMap.tsx): Aligned canonical `0–1` range validation, explicit unverified-scale display, and `speed_is_estimated` omission.

---

## 2. Tests Run and Actual Results

| Check | Command | Actual Result |
| --- | --- | --- |
| Disposable PostgreSQL/PostGIS migration test | `verify_pg_migration.py` (ephemeral `netra_phase06_test`, PostGIS enabled, dropped after test) | **PASS** — `alembic upgrade head` (`1c0e9fb651b7 -> 2a4b6c8d1e3f -> 3b7c9d1e4f2a`), `NULL`-job legacy inserts allowed, distinct jobs allowed, duplicate `(job_id, camera_id, track_id)` blocked by `IntegrityError`, `downgrade` + re-`upgrade` succeeded (`DISPOSABLE_PG_MIGRATION_VERIFIED=True`). |
| Isolated backend Phase 06 + Phase 05 + security + health pytest | `.\backend\.venv\Scripts\python.exe -m pytest backend\tests\test_phase06_data_consistency.py backend\tests\test_video_processing_reliability.py backend\tests\test_security.py backend\tests\test_health.py -v --tb=short` | **PASS** — **16 passed in 4.09s** (isolated `:memory:` SQLite DB + mocked DB errors). |
| Frontend strict TypeScript + build | `Set-Location 'frontend'; npx --no-install tsc --noEmit; npm run build` | **PASS** — `tsc` exit `0`, `vite build` exit `0` in `4.26s`. |
| Frontend adapter & client unit checks | Bundled `scratch/verify_adapters.mjs` via `rolldown` + `node` | **PASS** — **8/8 passed** (including invalid `0–1` range flagging). |

---

## 3. Existing Database Migration Still Pending

Before running the updated backend against the existing application database (`netra_db`), back up `netra_db` and apply the pending migration:

```powershell
# 1. Backup existing database first (example using pg_dump):
pg_dump -h 127.0.0.1 -U postgres -d netra_db -F c -f netra_db_pre_phase06.dump

# 2. Apply pending Alembic migration (from backend/):
cd backend
.\.venv\Scripts\alembic.exe upgrade head
```

---

## 4. Legacy Data Requiring Later Review
- Historical `vehicle_observations` rows have `job_id = NULL` (no synthetic job IDs were invented).
- Historical `vehicle_observations` / `license_plates` / `global_vehicles` rows contain mixed `0–1` and `0–100` confidence floats (`confidence_scale = "unverified"`).
- Any previously auto-seeded rows in `cameras`, `alerts`, `traffic_events` (from earlier `GET` calls) or historical `63 / 312` class-only matches remain untouched in `netra_db` / `runs/` for manual review.

## 5. Remaining Blockers
- Live application database (`netra_db`) has not yet been migrated with `3b7c9d1e4f2a_add_job_id_to_vehicle_observations.py`.
- Authentication/RBAC remains deferred.
- Browser UI runtime checks remain blocked without Chrome remote debugging (`DevToolsActivePort`).

