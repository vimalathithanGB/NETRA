# NETRA Phase 06B — Local Application Database Activation Report

## 1. Verified Database Identity (Secrets Excluded)
- **Target:** `postgresql` at `127.0.0.1:5432`
- **Database Name:** `Netra` (`current_database() == 'Netra'`)
- **PostgreSQL Service:** `postgresql-x64-18` (Running; binaries under `D:\posterSQL\bin\`)
- **Pre-migration workers:** Confirmed no running `python.exe` backend/worker processes before backup or migration.

---

## 2. Backup Location and Restore Verification
- **Backup file:** `C:\Users\Vimalathithan\.gemini\antigravity\brain\981efcf1-bb30-458b-ad3f-73f52349de62\scratch\backups\netra_pre_phase06b_20261219_073136Z.dump`
- **Size:** `74,832` bytes (`pg_dump -F c -b`)
- **Archive readability (`pg_restore --list`):** Verified `102` TOC entries.
- **Disposable restore + migration verification (`netra_phase06b_restore_test`, dropped after check):**
  - Restored full `Netra` backup via `pg_restore --no-owner --no-privileges`.
  - Pre-upgrade state on restored copy: `2a4b6c8d1e3f`, `vehicle_observations = 442`.
  - Applied `alembic upgrade 3b7c9d1e4f2a`: succeeded; all 9 table counts matched pre-upgrade counts; `0` non-null `job_id` rows; `uq_obs_job_camera_track` confirmed present and blocked duplicate non-null `(job_id, camera_id, track_id)` via `IntegrityError`.

---

## 3. Migration Before / After Revisions
- **Before:** `2a4b6c8d1e3f` (`cp9_schema_alignment_and_alerts`)
- **After:** `3b7c9d1e4f2a` (`add_job_id_to_vehicle_observations`, `(head)`)
- **Verified Schema Objects on `Netra`:**
  - Column: `vehicle_observations.job_id` (`character varying(64)`, `is_nullable = 'YES'`)
  - Index: `ix_vehicle_observations_job_id` (`btree (job_id)`)
  - Partial Unique Index: `uq_obs_job_camera_track` (`UNIQUE (job_id, camera_id, track_id) WHERE (job_id IS NOT NULL)`)

---

## 4. Data-Preservation Checks
All table row counts on `Netra` matched identically before migration, after migration, and after all read-only `GET` API checks:
- `cameras`: `12`
- `global_vehicles`: `65`
- `vehicle_observations`: `442` (`442` with `job_id IS NULL`; `0` altered/deleted/backfilled)
- `license_plates`: `36`
- `cross_camera_matches`: `829`
- `vehicle_trajectories`: `63`
- `trajectory_segments`: `24`
- `alerts`: `5`
- `traffic_events`: `2`

---

## 5. Local Backend Read API Results (`127.0.0.1:8000`, temporarily started & stopped)
- `GET /health` → `200` (`{'status': 'ok'}`)
- `GET /api/v1/cameras` → `200` (`count=12`, sample `CAM-001`)
- `GET /api/v1/vehicles?limit=50` → `200` (`count=50`, `match_confidence_scale='unverified'`)
- `GET /api/v1/plates/captures?limit=20` → `200` (`count=20`, `status='Review'`, `confidence_scale='unverified'`, `ocr_confidence=None`)
- `GET /api/v1/alerts` → `200` (`count=5`)
- `GET /api/v1/traffic/events` → `200` (`zones=0`, `incidents=2`)
- `GET /api/v1/analytics/summary` → `200` (`provenance='database'`, `is_simulated=False`, `total_obs=442`, `total_gv=65`)
- `GET /api/v1/vehicles/DL 04 C 8891/trajectory` → `200` (`detections=4`, `provenance='database'`)
- `GET /api/v1/vehicles/DOES_NOT_EXIST_9999/trajectory` → `404` (`{'detail': 'No trajectory found for vehicle DOES_NOT_EXIST_9999'}`)
- `ZERO_DB_WRITES_ON_GET=True` (confirmed no rows inserted during read requests).

---

## 6. Manual Browser Verification Checklist
Browser automation (`chrome_devtools` MCP) is unavailable in this session (`DevToolsActivePort` missing). Run the backend and frontend locally and verify in a browser:
1. Start backend (`cd backend; .\.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8000`) and frontend (`cd frontend; npm run dev`).
2. **Overview (`#/overview`):** Confirm intro reveal plays/skips cleanly, activity panel sits on the **left** with no excessive blank space beneath the MapLibre map, 12 cameras appear on the map, and `Traffic summary` shows `database_aggregated` provenance (not simulated JSON).
3. **Monitor (`#/monitor`):** Select cameras (`CAM-001`, `CAM_01`, `CAM_02`); confirm cameras without completed jobs honestly show configured / no live feed (not live), and Map view switches cleanly.
4. **Investigate (`#/investigate`):** Search `DL 04 C 8891` or `TN38AB1234`, open trajectory map + timeline, verify unverified legacy confidence flags (`scale unverified`), no fabricated speeds, and Plate Observations tab shows `Tentative` / `Review` (no VAHAN claim).
5. **Analytics (`#/analytics`):** Confirm real database provenance (`database_aggregated`), real class mix (`vehicle_class_statistics`), and honest unavailable state for time-series if `< 2` buckets exist.
6. **Video Lab (`#/lab`):** Confirm previous jobs load cleanly (optional: test upload only when ready to write to `Netra`).

---

## 7. Remaining Limitations & Recovery Instructions
- **Latency note:** `GET /api/v1/vehicles?limit=50` initially timed out at 8s (succeeded with 25s timeout) due to N+1 lazy-loading of `observations` and `camera` across 50 vehicles (`442` observations); eager loading (`selectinload`) can optimize this later.
- **Legacy data:** Historical `442` observations retain `job_id = NULL`, mixed unverified confidence scales, and legacy `63 / 312` class-only links in `runs/checkpoint10d/`.
- **Recovery instructions (if rollback is ever required):**
  ```powershell
  # Restore pre-Phase-06B backup into Netra (after stopping backend/workers):
  D:\posterSQL\bin\pg_restore.exe -h 127.0.0.1 -p 5432 -U postgres --clean --if-exists -d Netra "C:\Users\Vimalathithan\.gemini\antigravity\brain\981efcf1-bb30-458b-ad3f-73f52349de62\scratch\backups\netra_pre_phase06b_20261219_073136Z.dump"
  ```

