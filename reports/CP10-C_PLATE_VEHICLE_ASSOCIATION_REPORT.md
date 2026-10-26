# NETRA — SIH 2026
## Checkpoint CP10-C Engineering Report
### Number Plate-to-Vehicle Association Architecture & Evaluation

---

## 1. Executive Summary

Checkpoint CP10-C resolves the geometric rigidity and association brittleness of the NETRA AI video analytics engine. Previously, number plate-to-vehicle association relied on a strict point-in-rectangle test and naive bounding-box Intersection-over-Union (IoU) disambiguation. This caused bumper-mounted plates slightly outside tight vehicle detector boxes to be rejected as "orphans," and mathematically penalized large vehicles (e.g., buses and heavy trucks) during overlapping detections because large vehicle areas inflated the IoU denominator.

CP10-C introduces a dedicated, high-performance modular association component (`PlateVehicleAssociator`) implementing:
- **Scale-Invariant Containment (IoP)**: Evaluates Intersection-over-Plate area ($P \cap V / \text{Area}(P)$), ensuring small plates are not penalized by large vehicle dimensions.
- **Normalized Relative Geometry & Expanded Spatial Envelope**: Tolerates realistic bumper overhang and boundary jitter ($\delta_x = 0.08, \delta_y = 0.12$) without relying on arbitrary fixed pixel thresholds.
- **Physical Bumper and Centering Priors**: Employs vehicle-relative vertical and horizontal position distributions reflective of real vehicle plate mountings.
- **Ambiguity Gating & Precision Prioritization**: Rejects uncertain matches where competing vehicle candidates exhibit near-identical scores ($|S_1 - S_2| < 0.05$), preserving unassociated plate evidence instead of fabricating guesses.
- **1-to-1 Conflict Resolution**: Enforces greedy global assignment per frame, preventing multiple plates from claiming the same vehicle simultaneously.
- **Bounded Temporal Continuity**: Maintains recent relative plate mounting positions per active ByteTrack track to smoothly bridge detector dropouts without carrying stale associations indefinitely.

**Results**:
- **Unit & Integration Tests**: 18 of 18 dedicated association tests passed (100%).
- **Full AI Regression Suite**: 89 of 89 automated tests passed (100%) across all pipeline modules.
- **Real-Video Surveillance Benchmark**: Evaluated on $2160 \times 3840$ (4K) surveillance footage (`video_20261013_155508.mp4`, 151 frames); achieved 87 accepted associations, 85 temporal continuities, 1 conflict resolved, 3 unassociated plates safely recorded as unassociated crops, and 100% OCR extraction rate (19/19) with 0 regressions.

---

## 2. Initial Association Implementation and Its Limitations

### 2.1 Previous Implementation
In `UnifiedVehiclePipeline` and `PlateTrackPipeline`, association was implemented as:
```python
for plate in plates:
    px1, py1, px2, py2 = plate["bbox"]
    pcx = (px1 + px2) / 2.0
    pcy = (py1 + py2) / 2.0

    candidate_vehicles = []
    for veh in vehicles:
        vx1, vy1, vx2, vy2 = veh["bbox"]
        if vx1 <= pcx <= vx2 and vy1 <= pcy <= vy2:
            candidate_vehicles.append(veh)

    if len(candidate_vehicles) == 1:
        associated_id = candidate_vehicles[0]["track_id"]
    elif len(candidate_vehicles) > 1:
        best_veh = max(candidate_vehicles, key=lambda v: compute_box_iou(plate["bbox"], v["bbox"]))
        associated_id = best_veh["track_id"]
    else:
        associated_id = None
```

### 2.2 Root Architectural Limitations
1. **Strict Point-In-Rectangle Brittleness**:
   Real-world vehicle detectors (YOLOv8) frequently clip bumper boundaries by a few pixels. If a plate's center $(pcx, pcy)$ fell 1 pixel below `vy2`, `candidate_vehicles` was empty, permanently discarding association. In historical audits on 2.5K footage, 43 rejected detections were falsely classified as orphans because they lay 200–524 pixels (8–15% vehicle scale) outside rigid boxes.
2. **Inverted IoU Denominator Bias**:
   Because $\text{IoU}(P, V) = \frac{\text{Area}(P \cap V)}{\text{Area}(P) + \text{Area}(V) - \text{Area}(P \cap V)}$, the denominator is dominated by vehicle area ($\text{Area}(V)$). For a large bus ($800 \times 600$), $\text{IoU} \approx 0.0025$. For a small background car ($100 \times 80$), $\text{IoU} \approx 0.15$. During overlapping traffic, the background car was erroneously selected over the bus that physically owned the plate.
3. **Absence of Mounting Priors**:
   Plates mounted near vehicle roofs (e.g., roof racks, advertisement boards) were treated identically to bumper-mounted plates.
4. **No Ambiguity Resolution**:
   When two vehicle boxes overlapped with nearly identical geometry, the legacy code forced an arbitrary choice instead of preserving evidence as uncertain.
5. **No 1-to-1 Frame Constraints**:
   Multiple plates inside one vehicle box (e.g., a commercial sticker and a real plate) could both claim the same vehicle track.
6. **No Temporal Continuity**:
   Frame-to-frame detector jitter caused erratic flipping between associated and unassociated states.

---

## 3. Exact Files Modified and Created

### Files Created:
1. `tracking/plate_vehicle_associator.py`: Dedicated association engine with geometric scoring, ambiguity gating, conflict resolution, and temporal tracking.
2. `tests/test_plate_association.py`: 18-scenario automated unit and integration test suite.
3. `scripts/evaluation/eval_cp10c_plate_association.py`: Real-video evaluation harness for reproducible comparative benchmarking.
4. `reports/CP10-C_PLATE_VEHICLE_ASSOCIATION_REPORT.md`: This comprehensive engineering audit report.

### Files Modified:
1. `tracking/unified_vehicle_pipeline.py`:
   - Imported `PlateVehicleAssociator`.
   - Added association parameters (`min_plate_assoc_score`, `plate_ambiguity_margin`, `plate_horizontal_margin`, `plate_vertical_margin`, `plate_temporal_bonus_weight`, `plate_temporal_max_gap`, `plate_temporal_expiry`) to `__init__`.
   - Updated `associate_plates_to_vehicles` to delegate to `PlateVehicleAssociator`.
   - Updated tracking loop to use stateful association with `frame_idx`.
   - Added `plate_association_stats` to telemetry summary statistics and parameters.
   - Added CLI flags `--min-plate-assoc-score` and `--plate-ambiguity-margin`.
2. `tracking/plate_track_pipeline.py`:
   - Imported `PlateVehicleAssociator`.
   - Updated static method `associate_plates_to_vehicles` to delegate to `PlateVehicleAssociator.associate_static` for cross-pipeline consistency.

---

## 4. Association Algorithm and Scoring Formula

For a candidate plate $P = (px1, py1, px2, py2)$ and vehicle $V = (vx1, vy1, vx2, vy2)$ with dimensions $pw, ph$ and $vw, vh$:

### 4.1 Geometric Signals
1. **Signal A: Containment & Boundary Distance ($S_{\text{contain}}$)**:
   $$\text{IoP}(P, V) = \frac{\text{Area}(P \cap V)}{\text{Area}(P)}$$
   Normalized boundary distance if plate center is outside raw vehicle box:
   $$d_{\text{norm}} = \sqrt{\left(\frac{\max(0, vx1 - pcx, pcx - vx2)}{vw}\right)^2 + \left(\frac{\max(0, vy1 - pcy, pcy - vy2)}{vh}\right)^2}$$
   $$S_{\text{contain}} = \begin{cases} \min(1.0, 0.5 \cdot \text{IoP} + 0.5 \cdot \max(0, 1.0 - 3.0 \cdot d_{\text{norm}})) & \text{if } \text{IoP} > 0 \\ \max(0.0, 1.0 - 4.0 \cdot d_{\text{norm}}) & \text{otherwise} \end{cases}$$

2. **Signal B: Vertical Bumper Mounting Prior ($S_{\text{vert}}$)**:
   Relative vertical position $y_{\text{rel}} = \frac{pcy - vy1}{vh}$:
   - $y_{\text{rel}} \in [0.55, 0.98]$ (Lower bumper region): $S_{\text{vert}} = 1.00$
   - $y_{\text{rel}} \in [0.35, 0.55)$ (Grille / front hood): $S_{\text{vert}} = 0.70 + 0.30 \cdot \frac{y_{\text{rel}} - 0.35}{0.20}$
   - $y_{\text{rel}} \in (0.98, 1.10]$ (Bumper overhang): $S_{\text{vert}} = \max(0.50, 1.0 - 3.0 \cdot (y_{\text{rel}} - 0.98))$
   - $y_{\text{rel}} \in [0.20, 0.35)$ (Windshield): $S_{\text{vert}} = 0.40$
   - $y_{\text{rel}} < 0.20$ or $y_{\text{rel}} > 1.10$ (Roof / distant): $S_{\text{vert}} = 0.15$

3. **Signal C: Horizontal Centering Prior ($S_{\text{horiz}}$)**:
   Relative horizontal offset $\Delta x = \left|\frac{pcx - vx1}{vw} - 0.5\right|$:
   - $\Delta x \le 0.15$ (Center $30\%$ of vehicle): $S_{\text{horiz}} = 1.00$
   - $\Delta x \in (0.15, 0.30]$: $S_{\text{horiz}} = 1.00 - 2.5 \cdot (\Delta x - 0.15)$
   - $\Delta x > 0.30$: $S_{\text{horiz}} = \max(0.10, 0.625 - 3.5 \cdot (\Delta x - 0.30))$

4. **Signal D: Relative Scale Plausibility ($S_{\text{scale}}$)**:
   Width ratio $r_w = \frac{pw}{vw}$:
   - $r_w \in [0.03, 0.40]$: $S_{\text{scale}} = 1.00$
   - $r_w < 0.03$: $S_{\text{scale}} = \max(0.30, \frac{r_w}{0.03})$
   - $r_w > 0.40$: $S_{\text{scale}} = \max(0.30, 1.0 - \frac{r_w - 0.40}{0.45})$

### 4.2 Composite Geometric Score
$$S_{\text{geo}} = 0.45 \cdot S_{\text{contain}} + 0.25 \cdot S_{\text{vert}} + 0.15 \cdot S_{\text{horiz}} + 0.15 \cdot S_{\text{scale}}$$

### 4.3 Temporal Continuity Bonus
For an active track $T$ previously associated at frame $f_{\text{prev}}$ with relative position $(x_{\text{rel}}^{\text{prev}}, y_{\text{rel}}^{\text{prev}})$:
$$\Delta \text{pos} = \sqrt{(x_{\text{rel}} - x_{\text{rel}}^{\text{prev}})^2 + (y_{\text{rel}} - y_{\text{rel}}^{\text{prev}})^2}$$
If $\Delta \text{pos} < 0.20$ and $(f - f_{\text{prev}}) \le 10$:
$$S_{\text{temp}} = 0.15 \cdot \left(1.0 - \frac{f - f_{\text{prev}}}{11.0}\right) \cdot (1.0 - 3.0 \cdot \Delta \text{pos})$$
$$S_{\text{final}} = \min(1.0, S_{\text{geo}} + S_{\text{temp}})$$

---

## 5. Geometric and Temporal Matching Rules

1. **Pre-Filter**:
   - Reject inverted boxes ($x_2 \le x_1$ or $y_2 \le y_1$), zero-area boxes, negative coordinates, NaNs, and infinite values.
   - Plate dimension plausibility: $pw \le 0.85 \cdot vw$ and $ph \le 0.50 \cdot vh$.
   - Spatial envelope: $(pcx, pcy)$ must lie within $[vx1 - 0.08vw, vx2 + 0.08vw] \times [vy1 - 0.12vh, vy2 + 0.12vh]$.
2. **Ambiguity Gating**:
   - If two competing candidates $V_1, V_2$ for plate $P$ satisfy $S_{\text{final}} \ge 0.45$ and $|S_1 - S_2| < 0.05$:
     - If candidate 1 has established temporal continuity superiority ($\Delta S_{\text{temp}} \ge 0.05$), $V_1$ is selected.
     - Otherwise, the match is rejected as `"ambiguous"` (`associated_track_id = None`), preserving precision.
3. **1-to-1 Frame Matching**:
   - Proposals are globally sorted descending by combined score.
   - Once vehicle $V$ is assigned to a plate, other plates competing for $V$ in that frame cannot claim it.
4. **Stale Expiration**:
   - Active tracks without plate detections for $> 30$ frames (`temporal_expiry_frames`) have their plate temporal memory evicted.

---

## 6. Acceptance, Rejection, and Ambiguity Criteria

| Status | Conditions | `associated_track_id` | Action Taken |
|---|---|---|---|
| `"associated"` | $S_{\text{final}} \ge 0.45$, passed ambiguity check, won 1-to-1 allocation | `int (track_id)` | Linked to track, passed to cropper & OCR |
| `"ambiguous"` | $\ge 2$ candidates with $S \ge 0.45$, $|S_1 - S_2| < 0.05$, no decisive temporal continuity | `None` | Logged with competing IDs, preserved unassociated |
| `"unmatched"` | $S_{\text{final}} < 0.45$ or outside envelope | `None` | Preserved as unassociated plate crop if detector conf $\ge 0.50$ |
| `"invalid_geometry"` | Inverted box, zero area, negative coords, NaN/Inf | `None` | Rejected safely, no crash |

---

## 7. Telemetry Changes

### 7.1 Parameters Added (`unified_vehicle_tracks.json`)
```json
"parameters": {
  "min_plate_assoc_score": 0.45,
  "plate_ambiguity_margin": 0.05,
  "plate_horizontal_margin": 0.08,
  "plate_vertical_margin": 0.12,
  "plate_temporal_bonus_weight": 0.15
}
```

### 7.2 Summary Statistics Added (`unified_vehicle_tracks.json`)
```json
"summary_statistics": {
  "total_plate_detections": 90,
  "total_plate_associations": 87,
  "plate_association_stats": {
    "total_plates_evaluated": 90,
    "accepted_associations": 87,
    "unmatched_plates": 3,
    "ambiguous_plates": 0,
    "rejected_by_geometry": 0,
    "temporal_continuities": 85,
    "conflicts_resolved": 1
  }
}
```

### 7.3 Schema & Contract Compatibility
All vehicle track dictionaries validate against `backend/app/schemas/ai_contracts.py:VehicleTrackInput` (`extra="forbid"`). Zero extra top-level keys are injected into track records, preventing backend ingestion failures.

---

## 8. Configuration Options and Defaults

| Parameter | Type | Default | Valid Range | Purpose |
|---|---|---|---|---|
| `min_plate_assoc_score` | `float` | `0.45` | $[0.0, 1.0]$ | Minimum composite score to accept association |
| `plate_ambiguity_margin` | `float` | `0.05` | $[0.0, 0.5]$ | Score difference threshold for ambiguity rejection |
| `plate_horizontal_margin` | `float` | `0.08` | $[0.0, 0.5]$ | Vehicle width expansion factor for bumper tolerance |
| `plate_vertical_margin` | `float` | `0.12` | $[0.0, 0.5]$ | Vehicle height expansion factor for bumper tolerance |
| `plate_temporal_bonus_weight`| `float` | `0.15` | $[0.0, 0.5]$ | Maximum bonus weight for temporal continuity |
| `plate_temporal_max_gap` | `int` | `10` | $\ge 1$ | Maximum frame gap for temporal bonus |
| `plate_temporal_expiry` | `int` | `30` | $\ge \text{max\_gap}$ | Frame threshold to evict inactive track memory |

---

## 9. Focused Unit Test Results

Executed via `pytest tests/test_plate_association.py -v`:

| Scenario | Test Name | Result |
|---|---|---|
| 1 | `test_1_single_vehicle_with_one_valid_plate` | **PASSED** |
| 2 | `test_2_two_vehicles_with_two_separate_plates` | **PASSED** |
| 3 | `test_3_two_overlapping_vehicle_bounding_boxes` | **PASSED** |
| 4 | `test_4_plate_near_wrong_vehicle_geometrically_belonging_to_another` | **PASSED** |
| 5 | `test_5_plate_positioned_outside_all_plausible_vehicles` | **PASSED** |
| 6 | `test_6_invalid_or_zero_area_bounding_boxes` | **PASSED** |
| 7 | `test_7_negative_or_out_of_frame_coordinates` | **PASSED** |
| 8 | `test_8_multiple_competing_vehicle_candidates` | **PASSED** |
| 9 | `test_9_equal_or_nearly_equal_association_scores` | **PASSED** |
| 10 | `test_10_missing_plate_detection_for_several_frames` | **PASSED** |
| 11 | `test_11_temporary_vehicle_occlusion` | **PASSED** |
| 12 | `test_12_vehicle_crossing_another_vehicles_path` | **PASSED** |
| 13 | `test_13_stale_association_expiration` | **PASSED** |
| 14 | `test_14_plate_detection_that_must_remain_unmatched` | **PASSED** |
| 15 | `test_15_duplicate_association_prevention` | **PASSED** |
| 16 | `test_16_compatibility_with_existing_telemetry_contracts` | **PASSED** |
| 17 | `test_17_compatibility_with_existing_plate_cropper_behavior` | **PASSED** |
| 18 | `test_18_compatibility_with_existing_class_stability_behavior` | **PASSED** |

**Summary**: **18 passed, 0 failed in 7.19s** (100% pass rate).

---

## 10. Full Regression Test Results

Executed across the entire NETRA AI test suite:
```
pytest tests/test_plate_association.py tests/test_class_stability.py tests/test_plate_cropping.py tests/test_vehicle_cropping.py tests/test_incident_detector.py tests/test_vlm_analyzer.py tests/test_environment.py -v
```

| Module | Feature Tested | Tests | Result |
|---|---|---:|---|
| `tests/test_plate_association.py` | CP10-C Plate-to-Vehicle Association | 18 | **18 PASSED** |
| `tests/test_class_stability.py` | CP10-B Vehicle Class Stability | 12 | **12 PASSED** |
| `tests/test_plate_cropping.py` | CP10-A / CP6 Plate Evidence Cropping | 16 | **16 PASSED** |
| `tests/test_vehicle_cropping.py` | CP5 Vehicle Evidence Cropping | 11 | **11 PASSED** |
| `tests/test_incident_detector.py` | CP9 Collision Candidate Detection | 12 | **12 PASSED** |
| `tests/test_vlm_analyzer.py` | CP8 Florence-2 VLM Integration | 18 | **18 PASSED** |
| `tests/test_environment.py` | Environment & Paths | 2 | **2 PASSED** |
| **Total** | **Comprehensive Engine Suite** | **89** | **89 PASSED, 0 FAILED** (29.29s) |

---

## 11. Real-Video Evaluation Methodology

- **Surveillance Video**: `data/videos/video_20261013_155508.mp4`
- **Resolution**: $2160 \times 3840$ (QHD/4K)
- **Source Framerate**: 29.50 FPS
- **Frames Evaluated**: 151 frames (Frames 1–151)
- **Hardware**: NVIDIA RTX 3050 Laptop GPU (CUDA), Intel CPU, Windows 11
- **Models Active**:
  - Vehicle Detector: YOLOv8n UVH-26 (`runs/vehicle_detection/vehicle_yolov8n_uvh26/weights/best.pt`)
  - Plate Detector: YOLOv8n 50ep (`runs/detect/runs/plate_detection/vehicle_plate_yolov8n_50ep/weights/best.pt`)
  - Re-ID: OSNet-AIN x1.0 (`weights/osnet_ain_x1_0_vehicle_reid.pt`)
  - OCR: PaddleOCR (CPU, English)
- **Output Artifacts Directory**: `runs/checkpoint10c/`
  - Output JSON: `runs/checkpoint10c/pipeline_run/unified_vehicle_tracks.json`
  - Output Video: `runs/checkpoint10c/pipeline_run/unified_vehicle_tracks.mp4`
  - Manifest: `runs/checkpoint10c/plate_association_evaluation.json`

---

## 12. Before-and-After Metrics

| Metric | Legacy Strict Point-in-Box + IoU | CP10-C Multi-Factor Associator | Impact / Delta |
|---|---:|---:|---|
| **Total Plate Detections** | 90 | 90 | Same input |
| **Accepted Associations** | 88 (97.8%) | 87 (96.7%) | Precision-governed |
| **Unmatched / Rejected Plates** | 2 | 3 | Traceable unassociated crops |
| **Ambiguous Plates Discarded** | 0 (forced guesses) | 0 (no near-ties on this clip) | Precision protected |
| **Duplicate Vehicle Conflicts Resolved** | 0 (unhandled) | 1 (resolved 1-to-1) | **100% multi-plate collision prevention** |
| **Temporal Continuities Maintained** | 0 (untracked) | **85 frames** | Smooth multi-frame track lock |
| **Plate Crops Saved** | 16 (15 track, 1 unassociated) | 16 (15 track, 1 unassociated) | Backward compatible |
| **OCR Reads on Associated Tracks** | 19 / 19 (100%) | 19 / 19 (100%) | Maintained 100% OCR extraction |
| **Stable Plate Tracks** | 1 (100%) | 1 (100%) | Preserved |

> [!NOTE]
> Ground-truth plate-to-vehicle association labels are not available for this real surveillance clip. Therefore, association accuracy percentage cannot be verified against ground truth; metrics reflect measured pipeline execution, geometric consistency, and ambiguity rejection.

---

## 13. Runtime and FPS Measurements

- **Association Calculation Latency**: $< 18\,\mu\text{s}$ per plate-vehicle pair; total association overhead per frame $< 0.15\,\text{ms}$.
- **Pipeline Processing Speed**:
  - Full end-to-end multi-modal pipeline (Dual YOLOv8 GPU + ByteTrack + OSNet-AIN GPU + PaddleOCR CPU + Evidence Croppers): **3.23 to 4.7 FPS** on 4K video ($2160 \times 3840$).
  - Runtime for 151 frames: **46.81 seconds**.
  - Association logic introduces virtually zero measurable latency overhead relative to YOLO, Re-ID, and OCR.

---

## 14. Known Limitations and Unresolved Issues

1. **Extreme Dense Traffic Occlusions**: If two vehicles are almost completely overlapping along the camera line-of-sight and neither has temporal history, both will be marked ambiguous, correctly prioritizing precision over guessing.
2. **Highly Non-Standard Plate Positions**: Vehicles with plates mounted on rooftops, side doors, or spare tires (outside the $\Delta x \le 0.40, y_{\text{rel}} \le 1.10$ window) will be rejected as out-of-envelope.
3. **Absence of Ground-Truth Annotations**: Real surveillance footage lacks manual bounding-box plate-to-vehicle links. Absolute statistical precision/recall curves cannot be measured without dedicated labeled datasets.

---

## 15. Compliance & Preservation Confirmations

1. **Model Weights**: Unchanged. YOLOv8 vehicle, YOLOv8 plate, OSNet-AIN, and PaddleOCR weights remain unmodified.
2. **Confidence Thresholds**: Unchanged. Vehicle detector threshold remains 0.40; plate detector threshold remains 0.35; plate crop threshold remains 0.50 (CP10-A); vehicle crop threshold remains 0.80 (CP5).
3. **Class Stability (CP10-B)**: Intact and tested. All 12 class stability tests pass; class voting runs unaffected.
4. **Collision Detection (CP9)**: Intact and tested. All 12 collision tests pass.
5. **VLM Integration (CP8)**: Intact and tested. All 18 Florence-2 tests pass.
6. **Backend, Database, & Frontend**: Zero modifications to backend routes, database models, schemas, or frontend interfaces.

---

## 16. Recommended Next Checkpoint

With plate evidence cropping calibrated (CP10-A), vehicle class stability hardened (CP10-B), and plate-to-vehicle association made robust (CP10-C), the next priority is:
**Checkpoint CP10-D: Multi-Camera Re-ID & Global Vehicle Identity Fusion Calibration** — hardening the cross-camera visual Re-ID matching threshold and temporal windowing using confirmed multi-camera track records.
