# Phase 08 — Historical Data Correction Plan (`Netra`)

**Status:** **PENDING USER APPROVAL — NO CORRECTIONS EXECUTED**  
**Target Database:** `Netra` (`127.0.0.1:5432`, Alembic `3b7c9d1e4f2a`)

---

## 1. Backup & Rollback Procedure (Mandatory Before Execution)

1. **Pre-correction backup:**
   ```powershell
   pg_dump -h 127.0.0.1 -p 5432 -U postgres -Fc -d Netra -f "backups/netra_pre_phase08_cleanup_$(Get-Date -Format 'yyyyMMdd_HHmmss').dump"
   ```
2. **Verify backup readability:**
   ```powershell
   pg_restore --list "backups/netra_pre_phase08_cleanup_<timestamp>.dump" | Select-Object -First 20
   ```
3. **Transactional execution:** Run each approved correction inside `BEGIN; ... -- verify row counts ... COMMIT;` (or `ROLLBACK;` if affected row count differs from the dry-run estimate).
4. **Full rollback:** Restore from the timestamped `.dump` via `pg_restore --clean --if-exists -d Netra <backup.dump>`.

---

## 2. Proposed Corrections

### C1 — Quarantine / Merge Duplicate Test Vehicle (`TN38AB1234`)
- **Issue:** `global_vehicles` contains two records for normalized plate `TN38AB1234`: `GV-TEST-001` and `GV-TN-38-AB1234`.
- **Evidence:** Read-only audit confirmed 2 `global_vehicles` rows sharing normalized `TN38AB1234`.
- **Affected Tables & Count:** `global_vehicles` (`2` rows), plus any referencing `vehicle_observations` / `vehicle_trajectories` / `route_predictions`.
- **Proposed Correction:** Reassign child references from `GV-TN-38-AB1234` to `GV-TEST-001` (or quarantine both as synthetic test fixtures) after inspecting child references.
- **Risk Level:** Medium (foreign-key cascade / trajectory merge).
- **Read-Only Dry-Run SQL Preview:**
  ```sql
  SELECT global_vehicle_id, plate_text, vehicle_class, created_at
  FROM global_vehicles
  WHERE UPPER(REPLACE(REPLACE(COALESCE(plate_text, ''), ' ', ''), '-', '')) = 'TN38AB1234';
  ```

### C2 — Remove Non-Plate Sticker Text (`ONDUTY`) from Plate Fields
- **Issue:** `ONDUTY` is stored as `plate_text` on `GV_000042` and `GV_000047` (and any matching `vehicle_observations` / `license_plates`).
- **Affected Tables & Count:** `global_vehicles` (`2` rows), `vehicle_observations` / `license_plates` (exact count verified by preview).
- **Proposed Correction:** Set `plate_text = NULL` on those rows (and `plate_status = 'unknown'` on matching observations) rather than deleting the vehicle records.
- **Risk Level:** Low.
- **Read-Only Dry-Run SQL Preview:**
  ```sql
  SELECT global_vehicle_id, plate_text FROM global_vehicles WHERE UPPER(REPLACE(COALESCE(plate_text, ''), ' ', '')) = 'ONDUTY';
  SELECT id, camera_id, track_id, plate_text FROM vehicle_observations WHERE UPPER(REPLACE(COALESCE(plate_text, ''), ' ', '')) = 'ONDUTY';
  ```

### C3 — Normalize Vehicle Class Labels
- **Issue:** Mixed casing and non-canonical labels (`Car`, `Sedan`, `Commercial SUV`, `Heavy Truck`) alongside canonical lowercase classes (`car`, `bus`, `truck`, `van`, `motorcycle`, `auto_rickshaw`).
- **Affected Tables & Count:** `global_vehicles` (`4` non-canonical rows), `vehicle_observations` (`6` non-canonical rows).
- **Proposed Correction:** Map `Car`/`Sedan` → `car`, `Commercial SUV` → `car` (or `suv`), `Heavy Truck` → `truck` via explicit `CASE` update.
- **Risk Level:** Low.
- **Read-Only Dry-Run SQL Preview:**
  ```sql
  SELECT vehicle_class, COUNT(*) FROM global_vehicles GROUP BY vehicle_class ORDER BY COUNT(*) DESC;
  SELECT vehicle_class, COUNT(*) FROM vehicle_observations GROUP BY vehicle_class ORDER BY COUNT(*) DESC;
  ```

### C4 — Backfill `cross_camera_matches.global_vehicle_id` Where Unambiguous
- **Issue:** All `829` rows in `cross_camera_matches` have `global_vehicle_id IS NULL`.
- **Affected Tables & Count:** `cross_camera_matches` (up to `829` rows; only accepted matches where both `(camera_a, track_a)` and `(camera_b, track_b)` resolve to the same non-null `global_vehicle_id` should be backfilled).
- **Proposed Correction:** Deterministic `UPDATE` joining `vehicle_observations` only when `matched = true` and both sides share one non-null `global_vehicle_id`.
- **Risk Level:** Medium (must not link conflicting vehicle IDs).
- **Read-Only Dry-Run SQL Preview:**
  ```sql
  SELECT COUNT(*) AS backfill_candidates
  FROM cross_camera_matches m
  JOIN vehicle_observations oa ON oa.camera_id = m.camera_a AND oa.track_id = m.track_a
  JOIN vehicle_observations ob ON ob.camera_id = m.camera_b AND ob.track_id = m.track_b
  WHERE m.global_vehicle_id IS NULL
    AND m.matched = TRUE
    AND oa.global_vehicle_id IS NOT NULL
    AND oa.global_vehicle_id = ob.global_vehicle_id;
  ```

### C5 — Review & Flag `CAM-001` / `CAM_01` Duplicate Coordinates and `13` Infeasible Trajectory Segments
- **Issue:** `CAM-001` and `CAM_01` share `(11.0168, 76.9558)`; `13 / 24` `trajectory_segments` have `travel_time_feasible = false`.
- **Proposed Correction:** Manual operator review of `configs/cameras.yaml` vs `cameras` table before deleting/merging `CAM_01`, and preserve `travel_time_feasible = false` flags (do not alter historical timestamps).
- **Risk Level:** High if automated (cascade deletes on `cameras` affect `vehicle_observations`, `cross_camera_matches`, and `camera_transitions`). Manual confirmation required.

---

## 3. Approval Requirements

Execution of C1–C5 requires explicit user authorization and a verified pre-execution `pg_dump` backup.

