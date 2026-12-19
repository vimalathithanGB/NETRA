# Phase 08 — Historical Data Audit (`Netra`)

**Database:** Local PostgreSQL `Netra` (`127.0.0.1:5432`)  
**Alembic Revision:** `3b7c9d1e4f2a`  
**Audit Mode:** Strictly read-only (zero rows inserted, updated, deleted, or truncated).

---

## 1. Database Inventory

| Table | Verified Count | Legacy `job_id IS NULL` / Notes |
|---|---:|---|
| `cameras` | 12 | Includes `CAM-001..007`, `CAM-012`, `CAM_01..03`, and lowercase `cam_5` |
| `global_vehicles` | 65 | 2 duplicate normalized-plate pairs; mixed `match_confidence` scales & class casing |
| `vehicle_observations` | 442 | `363` have `global_vehicle_id IS NULL`; `0` invalid camera refs; `0` bad frame ranges |
| `license_plates` | 36 | `0` duplicate normalized plates; mixed `confidence` scales (`5` rows `> 1.0`) |
| `cross_camera_matches` | 829 | All `829` rows have `global_vehicle_id IS NULL`; `639` have `matched = true` |
| `vehicle_trajectories` | 63 | `0` duplicate `global_vehicle_id` trajectories; `47` have `total_distance_meters = 0` |
| `trajectory_segments` | 24 | `0` duplicates; `13` have `travel_time_feasible = false` |
| `route_predictions` | 2 | Both `prediction_available = true` (`GV-TEST-001`, `GV_000002`) |
| `camera_transitions` | 4 | Aggregated camera-pair transition counts |
| `alerts` | 5 | Stored alerts |
| `traffic_events` | 2 | Stored traffic events |

---

## 2. Data Provenance Findings

| Classification | Evidence in `Netra` |
|---|---|
| **Simulated / Test-Seeded** | `GV-TEST-001` (`TN38AB1234`, linked to route prediction ID 1) and `GV-TN-38-AB1234` (`TN-38-AB-1234`), plus `vehicle_observations` / `global_vehicles` with `0–100` legacy confidence floats (`match_confidence > 1`: `1` row; `best_ocr_confidence > 1`: `5` rows; `license_plates.confidence > 1`: `5` rows). |
| **Unknown Origin** | All historical `vehicle_observations` inspected in the audit have `job_id IS NULL` (`3` distinct hour buckets: `2026-10-14 09:00` = 104 rows, `2026-10-14 10:00` = 277 rows, `2026-10-21 17:00` = 61 rows), lacking source-job provenance metadata. |
| **Mixed** | Database-level provenance for `Netra` is classified as `mixed` (`is_simulated: null`), because known seeded/test entities coexist with unlabelled historical observations without verified real-world provenance. |
| **Verified Real** | `0` rows could be independently verified as real-world live traffic captures during this read-only audit. |

---

## 3. Duplicate & Inconsistency Findings

### Confirmed Defects
1. **Duplicate global vehicle records for normalized plate (`global_vehicles`):**
   - `TN38AB1234` appears on both `GV-TEST-001` and `GV-TN-38-AB1234` (`2` records for 1 normalized plate).
   - Non-plate sticker text `ONDUTY` appears as `plate_text` on both `GV_000042` and `GV_000047`.
2. **Duplicate camera coordinates / naming inconsistency (`cameras`):**
   - `CAM-001` (`road_name = NULL`, `11.0168, 76.9558`) and `CAM_01` (`11.0168, 76.9558`) share identical coordinates.
   - Lowercase `cam_5` coexists alongside `CAM-001..012` and `CAM_01..03`.
3. **Unlinked `cross_camera_matches` (`829 / 829` rows):**
   - Every row (`829` of `829`) has `global_vehicle_id IS NULL`, preventing direct FK lookup by `global_vehicle_id` unless `(camera_id, track_id)` pairs are also queried.
4. **Infeasible trajectory segments (`trajectory_segments`):**
   - `13` of `24` segments have `travel_time_feasible = false` (recorded travel time below minimum feasible travel time between cameras).
5. **Ambiguous legacy confidence scales:**
   - `global_vehicles.match_confidence`: `1` `NULL`, `63` `<= 1.0`, `1` `> 1.0`.
   - `vehicle_observations.best_ocr_confidence`: `15` `NULL`, `422` `<= 1.0`, `5` `> 1.0`.
   - `license_plates.confidence`: `3` `NULL`, `28` `<= 1.0`, `5` `> 1.0`.

### Suspected Inconsistencies
1. **Unlinked observations (`363 / 442`):** `363` `vehicle_observations` rows have `global_vehicle_id IS NULL`. These may represent single-camera/unmatched detections rather than broken links, so they require review before linking.
2. **Repeated `(camera_id, track_id)` groups in legacy observations (`18` groups):** Because legacy rows have `job_id IS NULL`, repeated `(camera_id, track_id)` pairs likely stem from multiple legacy runs sharing track counter `1, 2, ...` rather than duplicate ingestion of the same run.
3. **Inconsistent vehicle class labels:** Mixed casing and granularity (`car: 14`, `Car: 2`, `Sedan: 1`, `Commercial SUV: 1`, `Heavy Truck: 1`, `bus: 13`, `truck: 7`, `van: 1`, `motorcycle: 5`, `auto_rickshaw: 20` on `global_vehicles`; `car: 27`, `Car: 3`, `Commercial SUV: 2`, `Sedan: 1` on `vehicle_observations`).
4. **Zero-distance trajectories (`47 / 63`):** `47` `vehicle_trajectories` rows have `total_distance_meters = 0.0` (single-camera or zero-displacement trajectories).

---

## 4. Cross-Camera Match Audit (`829` rows)

| Metric | Count | Finding |
|---|---:|---|
| Total rows | 829 | — |
| Accepted (`matched = true`) | 639 | `190` rejected (`matched = false`) |
| Unique unordered camera/track pairs | 829 | `0` exact duplicate groups; `0` repeated pair keys |
| Same-camera matches (`camera_a = camera_b`) | 0 | Clean |
| Class-only accepted matches | 0 | Clean in stored `available_evidence` |
| Invalid `reid_similarity` (`NULL` / `NaN` / `<0` / `>1`) | 0 | Clean |
| Zero `reid_similarity` (`0.0`) | 0 | Clean |
| Missing `global_vehicle_id` (`IS NULL`) | 829 | **Confirmed gap:** `100%` lack `global_vehicle_id` linkage |

---

## 5. Number Plate & Trajectory Audit

- **`license_plates` (`36` rows):** `0` duplicate normalized plate texts. `0` `global_vehicles` had multiple distinct plates in `vehicle_observations` (`GVS_WITH_MULTIPLE_DISTINCT_PLATES_IN_OBS = 0`).
- **False-plate text:** `ONDUTY` was captured as a plate string on `GV_000042` and `GV_000047`.
- **Trajectories (`63` rows) & segments (`24` rows):**
  - `0` duplicate `global_vehicle_id` trajectories; `0` duplicate segments; `0` zero-time segments.
  - `13 / 24` segments flagged `travel_time_feasible = false`.
  - `47 / 63` trajectories have `total_distance_meters = 0.0`.
- **Route predictions (`2` rows):**
  - ID `1`: `GV-TEST-001` at `CAM-004` (`Car`, `prediction_available = true`, `CAM-007: 0.74`, `CAM-012: 0.26`).
  - ID `2`: `GV_000002` at `CAM_01` (`bus`, `prediction_available = true`, `CAM_02: 0.6667`, `CAM_03: 0.3333`).

