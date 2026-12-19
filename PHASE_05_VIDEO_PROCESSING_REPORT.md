# NETRA Phase 05 — Video-Processing Reliability & Write Endpoints Report

## 1. Root Causes and Fixes

### 1.1 Duplicate Ingestion & Cross-Job Track ID Collisions
- **Root cause:** Both `scripts/inference/run_video_testing_pipeline.py` and `backend/app/api/v1/video_testing.py` invoked `ingest_tracks(...)` on the same job output (`unified_vehicle_tracks.json`). Furthermore, `ingest_tracks` looked up existing `VehicleObservation` rows solely by `(camera_id, track_id)`, so two separate video jobs on the same camera with ByteTrack `track_id=1` overwrote/merged each other's observations.
- **Fix:**
  - Removed DB ingestion from `scripts/inference/run_video_testing_pipeline.py`; `backend/app/api/v1/video_testing.py` (`_process_video_background_task` / `_ingest_job_tracks`) is now the **single owner** of DB ingestion.
  - Added retry-idempotent `ingest_receipt.json` per job directory so retrying ingestion for the same `job_id` returns the persisted count without inserting duplicates.
  - Added `job_id: Optional[str] = None` parameter to `ingest_tracks(...)` in `backend/app/services/ingest_service.py`: when `job_id` is supplied (Video Testing jobs), observations are inserted per job without merging/overwriting another job's rows on `(camera_id, track_id)` collision, and `commit=True` rolls back atomically on error. (Legacy `POST /api/v1/ingest/tracks` without `job_id` retains its existing upsert behavior.)

### 1.2 Processing Timeout & Orphan Worker Risk
- **Root cause:** `video_testing.py` used a hardcoded `subprocess.run(..., timeout=300)` (below the `436.57s` observed for real multi-minute videos), and on Windows `subprocess.run` did not explicitly kill spawned child processes (such as FFmpeg).
- **Fix:**
  - Added `VIDEO_PROCESSING_TIMEOUT_SECONDS: int = 900` (configurable via env, validated `>= 30`) and `VIDEO_MAX_FILE_SIZE_MB: int = 150` (validated `>= 1`) to `Settings` in `backend/app/core/config.py`.
  - Switched worker execution in `video_testing.py` to `subprocess.Popen` (new process group / session) + `proc.communicate(timeout=timeout_seconds)` and `_terminate_process_tree(proc)` (`taskkill /PID ... /T /F` on Windows, `os.killpg` on POSIX) so timeouts cleanly reap the worker tree and mark `status="FAILED"`.

### 1.3 Honest Job Status & Minimal Frontend Alignment
- **Root cause:** `run_video_testing_pipeline.py` wrote `status="COMPLETED"` even when DB ingestion failed (hiding the error inside `metrics.db_ingest_error`), and `video_testing.py` did not distinguish processing, output video generation, and DB ingestion outcomes.
- **Fix:**
  - Separated outcome fields in `job_state.json`: `processing_status`, `output_status` (`GENERATED` | `MISSING` | `FAILED`), `ingestion_status` (`SUCCEEDED` | `SKIPPED_EMPTY` | `FAILED` | `NOT_RUN`), `ingestion_error`, and `warning`.
  - Terminal `status` is `"COMPLETED"` only when AI processing, output video generation, and DB ingestion all succeed (or 0 tracks exist); if AI succeeds but DB ingestion fails or output video is missing, terminal status is `"PARTIAL_SUCCESS"` (preserving valid video/metrics and exposing explicit warnings).
  - Updated `frontend/src/api/types.ts`, `frontend/src/api/adapters.ts`, `frontend/src/data.ts`, and `frontend/src/screens/VideoLab.tsx` minimally so polling stops on `"PARTIAL_SUCCESS"` and displays `warning` / `ingestion_error`.

### 1.4 Broken Write Endpoints (`POST /alerts`, `POST /traffic/events/incidents`)
- **Root cause:** `create_alert` and `create_traffic_incident` in `backend/app/services/traffic_service.py` called invalid SQLAlchemy 2.0 `select(...).count()` (throwing `AttributeError`) and relied on collision-prone count-based IDs.
- **Fix:** Replaced `.count()` ID generation with collision-free UUID IDs (`ALT-<10 hex>` / `INC-<10 hex>`) matching `video_testing.py`, and return HTTP `409 Conflict` if an explicit duplicate `id` is supplied.

### 1.5 Basic File Handling & Path Safety
- **Fix:** Added `_safe_child_dir` in `video_testing.py` enforcing `^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$` and `.resolve().is_relative_to(...)` on `POST /jobs`, `GET /jobs/{job_id}`, `GET /jobs/{job_id}/video`, and `GET /outputs/{video_stem}/video`. Rejected empty (0-byte) uploads (`400`), unsupported extensions (`400`), and oversized uploads (`413` with cleanup).

---

## 2. Files Changed
- `backend/app/core/config.py`
- `backend/app/services/ingest_service.py`
- `backend/app/services/traffic_service.py`
- `backend/app/api/v1/video_testing.py`
- `scripts/inference/run_video_testing_pipeline.py`
- `backend/alembic/versions/3b7c9d1e4f2a_add_job_id_to_vehicle_observations.py` *(prepared only, not applied)*
- `backend/tests/test_video_processing_reliability.py` *(isolated test suite)*
- `frontend/src/api/types.ts`, `frontend/src/api/adapters.ts`, `frontend/src/data.ts`, `frontend/src/screens/VideoLab.tsx` *(minimal `PARTIAL_SUCCESS` status/polling alignment)*

---

## 3. Tests Executed and Results
1. **Isolated Backend Reliability + Security + Health Suite** (in-memory SQLite DB, temp dirs, mocked `subprocess.Popen`, zero PostgreSQL writes, zero GPU inference):
   ```powershell
   .\backend\.venv\Scripts\python.exe -m pytest backend\tests\test_video_processing_reliability.py backend\tests\test_security.py backend\tests\test_health.py -v --tb=short
   ```
   - Result: **11 passed in 2.39s** (`5/5` in `test_video_processing_reliability.py`, `3/3` in `test_security.py`, `3/3` in `test_health.py`).
2. **Frontend Type Check & Production Build** (from `frontend/`):
   ```powershell
   Set-Location 'frontend'; npx --no-install tsc --noEmit; npm run build
   ```
   - Result: **PASS** — `tsc --noEmit` exit `0`, `vite build` exit `0` in `813ms`.

---

## 4. Prepared (Unapplied) Schema Changes
- Created [3b7c9d1e4f2a_add_job_id_to_vehicle_observations.py](file:///d:/apps/coding/hackathon%20projects/SIH%202026/SIH2026-AI-ENGINE/backend/alembic/versions/3b7c9d1e4f2a_add_job_id_to_vehicle_observations.py) (`down_revision = '2a4b6c8d1e3f'`).
- **Why prepared but not applied:** Per Phase 05 boundaries, no migrations may be run against the existing database. Adding `job_id` directly to `VehicleObservation` in `entities.py` before running `alembic upgrade` would break `SELECT` queries against the un-migrated database (`UndefinedColumn`). Until the migration is applied, job-level isolation is enforced by `ingest_tracks(..., job_id=...)` inserting per-job rows and `ingest_receipt.json` ensuring retry idempotency.

---

## 5. Remaining Blockers
- **Historical DB rows & `job_id` column:** Existing `vehicle_observations` rows lack `job_id` until `3b7c9d1e4f2a` is reviewed and applied during a DB migration phase.
- **Auto-seeding on `GET` (`cameras`, `alerts`, `traffic/events`) & zero auth:** Deferred outside Phase 05 scope.
- **Live GPU video-testing E2E run:** Intentionally skipped in this phase (mocked worker subprocesses used instead).
