"""NETRA — License Plate to Vehicle Associator Component.

Module: tracking/plate_vehicle_associator.py
Project: SIH 2026 NETRA (Networked Engine for Traffic Recognition & Analytics)
Checkpoint: CP10-C (Improve Number Plate-to-Vehicle Association)

Provides robust geometric and temporal association between detected license
plates and active vehicle tracks in multi-object surveillance streams.

Key Principles & Engineering Highlights:
1. Scale-Invariant Containment (IoP): Evaluates Intersection-over-Plate (IoP)
   rather than standard IoU, preventing small plates from being mathematically
   penalized by large vehicle areas (e.g., buses, trucks).
2. Normalized Relative Geometry: Evaluates normalized Euclidean boundary
   distance, physical vertical bumper priors, horizontal centering, and
   vehicle-to-plate scale ratios.
3. Expanded Spatial Tolerance: Tolerates realistic bumper overhang and
   detector bounding-box clipping using vehicle-scale normalized expansion,
   eliminating spurious "orphan plate" rejections.
4. Ambiguity Resolution & Precision Prioritization: Gated ambiguity margin
   rejects uncertain matches when competing candidates have near-identical
   scores, prioritizing precision and traceability over forced associations.
5. 1-to-1 Conflict Resolution: Greedy maximum-score assignment prevents
   multiple plates in the same frame from claiming the same vehicle track.
6. Temporal Continuity & Decayed Memory: Bounded per-track temporal evidence
   smooths momentary detector dropouts without carrying stale associations
   indefinitely.
7. Strict Backward Compatibility: Preserves tuple return interface
   `List[Tuple[Dict[str, Any], Optional[int]]]` and Pydantic telemetry contracts.
"""

import math
import logging
from dataclasses import dataclass, field
from typing import Dict, List, Tuple, Optional, Any, Set, Union

logger = logging.getLogger("NETRA.PlateAssociator")
if not logger.handlers:
    handler = logging.StreamHandler()
    handler.setFormatter(
        logging.Formatter("[%(asctime)s] [%(levelname)s] [NETRA.PlateAssociator] %(message)s")
    )
    logger.addHandler(handler)
logger.setLevel(logging.INFO)


def compute_box_intersection(
    box1: Tuple[Union[int, float], Union[int, float], Union[int, float], Union[int, float]],
    box2: Tuple[Union[int, float], Union[int, float], Union[int, float], Union[int, float]],
) -> float:
    """Computes intersection area of two (x1, y1, x2, y2) boxes."""
    x1 = max(box1[0], box2[0])
    y1 = max(box1[1], box2[1])
    x2 = min(box1[2], box2[2])
    y2 = min(box1[3], box2[3])
    if x2 <= x1 or y2 <= y1:
        return 0.0
    return float((x2 - x1) * (y2 - y1))


@dataclass
class AssociationResult:
    """Detailed metadata for a plate-to-vehicle association decision."""
    plate_idx: int
    associated_track_id: Optional[int]
    status: str  # "associated", "unmatched", "ambiguous", "invalid_geometry"
    score: float
    geometric_score: float
    temporal_bonus: float
    reason: str
    competing_candidates: List[Tuple[int, float]] = field(default_factory=list)


class PlateVehicleAssociator:
    """
    Associates license plate detections with active vehicle tracks using
    normalized multi-factor geometric scoring and temporal continuity tracking.
    """

    def __init__(
        self,
        min_association_score: float = 0.45,
        ambiguity_margin: float = 0.05,
        horizontal_margin: float = 0.08,
        vertical_margin: float = 0.12,
        temporal_bonus_weight: float = 0.15,
        max_temporal_gap_frames: int = 10,
        temporal_expiry_frames: int = 30,
        w_contain: float = 0.45,
        w_vert: float = 0.25,
        w_horiz: float = 0.15,
        w_scale: float = 0.15,
    ):
        # Validate parameters against invalid, negative, NaN or infinite values
        for name, val in [
            ("min_association_score", min_association_score),
            ("ambiguity_margin", ambiguity_margin),
            ("horizontal_margin", horizontal_margin),
            ("vertical_margin", vertical_margin),
            ("temporal_bonus_weight", temporal_bonus_weight),
            ("w_contain", w_contain),
            ("w_vert", w_vert),
            ("w_horiz", w_horiz),
            ("w_scale", w_scale),
        ]:
            if not isinstance(val, (int, float)) or math.isnan(val) or math.isinf(val) or val < 0.0:
                raise ValueError(f"Parameter '{name}' must be a finite, non-negative float, got {val}")

        if max_temporal_gap_frames < 1:
            raise ValueError(f"max_temporal_gap_frames must be >= 1, got {max_temporal_gap_frames}")
        if temporal_expiry_frames < max_temporal_gap_frames:
            raise ValueError(f"temporal_expiry_frames must be >= max_temporal_gap_frames")

        self.min_association_score: float = float(min_association_score)
        self.ambiguity_margin: float = float(ambiguity_margin)
        self.horizontal_margin: float = float(horizontal_margin)
        self.vertical_margin: float = float(vertical_margin)
        self.temporal_bonus_weight: float = float(temporal_bonus_weight)
        self.max_temporal_gap_frames: int = max_temporal_gap_frames
        self.temporal_expiry_frames: int = temporal_expiry_frames

        # Normalize geometric weights
        weight_sum = w_contain + w_vert + w_horiz + w_scale
        if weight_sum <= 0:
            weight_sum = 1.0
        self.w_contain: float = float(w_contain / weight_sum)
        self.w_vert: float = float(w_vert / weight_sum)
        self.w_horiz: float = float(w_horiz / weight_sum)
        self.w_scale: float = float(w_scale / weight_sum)

        # Per-track temporal memory: track_id -> dict
        # {
        #   "last_associated_frame": int,
        #   "last_rel_pos": Tuple[float, float], # (rel_x, rel_y)
        #   "total_associations": int
        # }
        self.track_memory: Dict[int, Dict[str, Any]] = {}

        # Granular Cumulative Statistics
        self.stats: Dict[str, int] = {
            "total_plates_evaluated": 0,
            "accepted_associations": 0,
            "unmatched_plates": 0,
            "ambiguous_plates": 0,
            "rejected_by_geometry": 0,
            "temporal_continuities": 0,
            "conflicts_resolved": 0,
        }

    def reset(self) -> None:
        """Resets internal temporal memory and statistics."""
        self.track_memory.clear()
        for k in self.stats:
            self.stats[k] = 0

    def clean_stale_tracks(self, current_frame: int) -> None:
        """Evicts tracks from memory that have not had plate associations within expiry window."""
        stale_tids = [
            tid for tid, mem in self.track_memory.items()
            if (current_frame - mem.get("last_associated_frame", -999)) > self.temporal_expiry_frames
        ]
        for tid in stale_tids:
            del self.track_memory[tid]

    def _validate_box(
        self,
        box: Any,
    ) -> Optional[Tuple[float, float, float, float]]:
        """Validates bounding box coordinates and returns (x1, y1, x2, y2) or None."""
        if not isinstance(box, (list, tuple)) or len(box) != 4:
            return None
        try:
            x1, y1, x2, y2 = map(float, box)
        except (ValueError, TypeError):
            return None

        if any(math.isnan(c) or math.isinf(c) for c in (x1, y1, x2, y2)):
            return None
        if x2 <= x1 or y2 <= y1:
            return None
        if x1 < 0.0 or y1 < 0.0:
            return None
        return (x1, y1, x2, y2)

    def compute_geometric_score(
        self,
        plate_bbox: Tuple[float, float, float, float],
        veh_bbox: Tuple[float, float, float, float],
    ) -> Tuple[float, str]:
        """
        Calculates composite geometric association score between a plate and a vehicle.
        Returns (score, reason).
        """
        px1, py1, px2, py2 = plate_bbox
        vx1, vy1, vx2, vy2 = veh_bbox

        pw = px2 - px1
        ph = py2 - py1
        p_area = pw * ph

        vw = vx2 - vx1
        vh = vy2 - vy1
        v_area = vw * vh

        if p_area <= 0 or v_area <= 0:
            return 0.0, "zero_area_box"

        # 1. Physical Scale Plausibility
        # License plate width cannot exceed 85% of vehicle width,
        # and height cannot exceed 50% of vehicle height
        if pw > 0.85 * vw or ph > 0.50 * vh:
            return 0.0, "invalid_relative_scale"

        pcx = (px1 + px2) / 2.0
        pcy = (py1 + py2) / 2.0

        # 2. Expanded Spatial Envelope Check
        exp_vx1 = vx1 - self.horizontal_margin * vw
        exp_vx2 = vx2 + self.horizontal_margin * vw
        exp_vy1 = vy1 - self.vertical_margin * vh
        exp_vy2 = vy2 + self.vertical_margin * vh

        if not (exp_vx1 <= pcx <= exp_vx2 and exp_vy1 <= pcy <= exp_vy2):
            return 0.0, "outside_vehicle_envelope"

        # 3. Signal A: Containment & Overlap (IoP)
        inter_area = compute_box_intersection(plate_bbox, veh_bbox)
        iop = inter_area / p_area  # 1.0 if plate is fully inside vehicle box

        # If plate center is outside the raw vehicle box, compute normalized distance penalty
        dx_out = max(0.0, vx1 - pcx, pcx - vx2) / max(1.0, vw)
        dy_out = max(0.0, vy1 - pcy, pcy - vy2) / max(1.0, vh)
        dist_norm = math.sqrt(dx_out ** 2 + dy_out ** 2)

        if iop > 0:
            s_contain = min(1.0, 0.5 * iop + 0.5 * max(0.0, 1.0 - 3.0 * dist_norm))
        else:
            s_contain = max(0.0, 1.0 - 4.0 * dist_norm)

        # 4. Signal B: Vertical Bumper Region Prior
        rel_y = (pcy - vy1) / max(1.0, vh)
        if 0.55 <= rel_y <= 0.98:
            # Lower half / bumper: peak physical plausibility
            s_vert = 1.0
        elif 0.35 <= rel_y < 0.55:
            # Middle grille / front: reasonable plausibility
            s_vert = 0.70 + 0.30 * ((rel_y - 0.35) / 0.20)
        elif 0.98 < rel_y <= 1.10:
            # Slight bumper overhang below bounding box
            s_vert = max(0.50, 1.0 - 3.0 * (rel_y - 0.98))
        elif 0.20 <= rel_y < 0.35:
            # Upper hood / windshield: degraded plausibility
            s_vert = 0.40
        else:
            # Roof or far below bumper: unlikely
            s_vert = 0.15

        # 5. Signal C: Horizontal Centering Prior
        rel_x = (pcx - vx1) / max(1.0, vw)
        center_offset = abs(rel_x - 0.5)
        if center_offset <= 0.15:
            s_horiz = 1.0
        elif center_offset <= 0.30:
            s_horiz = 1.0 - 2.5 * (center_offset - 0.15)
        else:
            s_horiz = max(0.10, 0.625 - 3.5 * (center_offset - 0.30))

        # 6. Signal D: Scale Ratio Prior
        rel_w = pw / max(1.0, vw)
        if 0.03 <= rel_w <= 0.40:
            s_scale = 1.0
        elif rel_w < 0.03:
            s_scale = max(0.30, rel_w / 0.03)
        else:
            s_scale = max(0.30, 1.0 - (rel_w - 0.40) / 0.45)

        # Composite Weighted Score
        geo_score = (
            self.w_contain * s_contain
            + self.w_vert * s_vert
            + self.w_horiz * s_horiz
            + self.w_scale * s_scale
        )
        return round(float(min(1.0, max(0.0, geo_score))), 4), "valid"

    def compute_temporal_bonus(
        self,
        plate_bbox: Tuple[float, float, float, float],
        veh_bbox: Tuple[float, float, float, float],
        track_id: int,
        frame_idx: int,
    ) -> float:
        """
        Computes a temporal bonus for an active track if it had recent valid
        plate associations with consistent relative positioning.
        """
        mem = self.track_memory.get(track_id)
        if not mem:
            return 0.0

        last_frame = mem.get("last_associated_frame", -999)
        gap = frame_idx - last_frame
        if gap < 0 or gap > self.max_temporal_gap_frames:
            return 0.0

        pcx = (plate_bbox[0] + plate_bbox[2]) / 2.0
        pcy = (plate_bbox[1] + plate_bbox[3]) / 2.0
        vw = max(1.0, veh_bbox[2] - veh_bbox[0])
        vh = max(1.0, veh_bbox[3] - veh_bbox[1])
        rel_x = (pcx - veh_bbox[0]) / vw
        rel_y = (pcy - veh_bbox[1]) / vh

        last_rel_x, last_rel_y = mem.get("last_rel_pos", (rel_x, rel_y))
        pos_shift = math.sqrt((rel_x - last_rel_x) ** 2 + (rel_y - last_rel_y) ** 2)

        # If relative position has not abruptly jumped (e.g. shift < 0.20)
        if pos_shift < 0.20:
            decay = max(0.0, 1.0 - (gap / float(self.max_temporal_gap_frames + 1)))
            pos_fit = max(0.0, 1.0 - 3.0 * pos_shift)
            bonus = self.temporal_bonus_weight * decay * pos_fit
            return round(float(bonus), 4)

        return 0.0

    def associate(
        self,
        plates: List[Dict[str, Any]],
        vehicles: List[Dict[str, Any]],
        frame_idx: int = 0,
    ) -> List[Tuple[Dict[str, Any], Optional[int]]]:
        """
        Associates plates with vehicles for the current frame.

        Parameters:
        - plates: List of plate dicts, each with at least "bbox": (x1, y1, x2, y2)
        - vehicles: List of vehicle dicts, each with at least "track_id": int, "bbox": (x1, y1, x2, y2)
        - frame_idx: Current video frame index (used for temporal continuity)

        Returns:
        - List of (plate_dict, associated_track_id or None) preserving input ordering.
          Also updates plate_dict["association"] with rich diagnostic metadata.
        """
        self.clean_stale_tracks(frame_idx)
        results: List[Tuple[Dict[str, Any], Optional[int]]] = []

        if not plates:
            return results

        # 1. Pre-validate vehicles
        valid_vehicles: List[Tuple[int, Tuple[float, float, float, float], Dict[str, Any]]] = []
        for veh in vehicles:
            tid = veh.get("track_id")
            if tid is None:
                continue
            vbox = self._validate_box(veh.get("bbox"))
            if vbox is not None:
                valid_vehicles.append((int(tid), vbox, veh))

        # 2. Evaluate candidate matches for each plate
        # 2. Evaluate candidate matches for each plate
        # candidate_matrix[p_idx] = List of (tid, final_score, geo_score, temp_bonus, reason, combined_score)
        plate_candidates: List[List[Tuple[int, float, float, float, str, float]]] = []
        assigned_plates: Dict[int, AssociationResult] = {}

        for p_idx, plate in enumerate(plates):
            self.stats["total_plates_evaluated"] += 1
            pbox = self._validate_box(plate.get("bbox"))

            if pbox is None:
                self.stats["rejected_by_geometry"] += 1
                self.stats["unmatched_plates"] += 1
                assigned_plates[p_idx] = AssociationResult(
                    plate_idx=p_idx,
                    associated_track_id=None,
                    status="invalid_geometry",
                    score=0.0,
                    geometric_score=0.0,
                    temporal_bonus=0.0,
                    reason="invalid_or_out_of_bounds_bbox",
                )
                plate_candidates.append([])
                continue

            candidates = []
            for tid, vbox, _ in valid_vehicles:
                geo_score, reason = self.compute_geometric_score(pbox, vbox)
                if geo_score >= 0.20:  # Plausible geometry pre-filter
                    temp_bonus = self.compute_temporal_bonus(pbox, vbox, tid, frame_idx)
                    comb_score = geo_score + temp_bonus
                    final_score = round(min(1.0, comb_score), 4)
                    candidates.append((tid, final_score, geo_score, temp_bonus, reason, comb_score))

            # Sort candidate vehicles for this plate descending by combined score
            candidates.sort(key=lambda item: item[5], reverse=True)
            plate_candidates.append(candidates)

        # 3. Greedy Global Assignment to resolve 1-to-1 conflicts
        # Build flat list of all proposed pairs: (p_idx, tid, final_score, geo_score, temp_bonus, reason, comb_score)
        all_proposals = []
        for p_idx, cands in enumerate(plate_candidates):
            for tid, final_s, geo_s, temp_b, reason, comb_s in cands:
                all_proposals.append((p_idx, tid, final_s, geo_s, temp_b, reason, comb_s))

        # Sort all proposals across all plates descending by combined score
        all_proposals.sort(key=lambda x: x[6], reverse=True)

        used_vehicles: Set[int] = set()

        # Check for ambiguity on each plate prior to assignment
        ambiguous_plates: Set[int] = set()
        for p_idx, cands in enumerate(plate_candidates):
            if p_idx in assigned_plates:
                continue
            if len(cands) >= 2:
                s1_comb = cands[0][5]
                s2_comb = cands[1][5]
                temp_diff = cands[0][3] - cands[1][3]
                # If top candidate does not have decisive temporal continuity (temp_diff < 0.05)
                # and combined score difference is within ambiguity_margin, reject to prioritize precision
                if cands[0][1] >= self.min_association_score and (s1_comb - s2_comb) < self.ambiguity_margin and temp_diff < 0.05:
                    ambiguous_plates.add(p_idx)
                    self.stats["ambiguous_plates"] += 1
                    self.stats["unmatched_plates"] += 1
                    assigned_plates[p_idx] = AssociationResult(
                        plate_idx=p_idx,
                        associated_track_id=None,
                        status="ambiguous",
                        score=cands[0][1],
                        geometric_score=round(cands[0][2], 4),
                        temporal_bonus=round(cands[0][3], 4),
                        reason=f"ambiguous_candidates_tids_{cands[0][0]}_{cands[1][0]}_diff_{round(s1_comb - s2_comb, 3)}",
                        competing_candidates=[(c[0], round(c[1], 4)) for c in cands[:3]],
                    )

        # Assign matches using highest scores
        for p_idx, tid, final_s, geo_s, temp_b, reason, comb_s in all_proposals:
            if p_idx in assigned_plates:
                continue

            if final_s < self.min_association_score:
                # Top candidate below acceptance threshold
                continue

            if tid in used_vehicles:
                # Vehicle already claimed by another higher-scoring plate this frame
                self.stats["conflicts_resolved"] += 1
                continue

            # Accept association
            used_vehicles.add(tid)
            if temp_b > 0.0:
                self.stats["temporal_continuities"] += 1

            self.stats["accepted_associations"] += 1

            # Update temporal memory for this track
            pbox = self._validate_box(plates[p_idx].get("bbox"))
            vbox = next((vb for t, vb, _ in valid_vehicles if t == tid), None)
            if pbox and vbox:
                pcx = (pbox[0] + pbox[2]) / 2.0
                pcy = (pbox[1] + pbox[3]) / 2.0
                rel_x = (pcx - vbox[0]) / max(1.0, vbox[2] - vbox[0])
                rel_y = (pcy - vbox[1]) / max(1.0, vbox[3] - vbox[1])
                curr_mem = self.track_memory.get(tid, {"total_associations": 0})
                self.track_memory[tid] = {
                    "last_associated_frame": frame_idx,
                    "last_rel_pos": (rel_x, rel_y),
                    "total_associations": curr_mem["total_associations"] + 1,
                }

            assigned_plates[p_idx] = AssociationResult(
                plate_idx=p_idx,
                associated_track_id=tid,
                status="associated",
                score=round(final_s, 4),
                geometric_score=round(geo_s, 4),
                temporal_bonus=round(temp_b, 4),
                reason=reason,
                competing_candidates=[(c[0], round(c[1], 4)) for c in plate_candidates[p_idx][:3]],
            )

        # 4. Handle remaining unassigned plates
        for p_idx in range(len(plates)):
            if p_idx not in assigned_plates:
                cands = plate_candidates[p_idx]
                if not cands:
                    reason_str = "no_geometric_candidates_found"
                    top_score = 0.0
                else:
                    top_cand = cands[0]
                    top_score = top_cand[1]
                    reason_str = f"score_{round(top_score, 3)}_below_threshold_{self.min_association_score}"

                self.stats["unmatched_plates"] += 1
                assigned_plates[p_idx] = AssociationResult(
                    plate_idx=p_idx,
                    associated_track_id=None,
                    status="unmatched",
                    score=round(top_score, 4),
                    geometric_score=round(cands[0][2], 4) if cands else 0.0,
                    temporal_bonus=round(cands[0][3], 4) if cands else 0.0,
                    reason=reason_str,
                    competing_candidates=[(c[0], round(c[1], 4)) for c in cands[:3]],
                )

        # 5. Format results preserving original plate ordering
        for p_idx, plate in enumerate(plates):
            assoc_res = assigned_plates[p_idx]
            plate["association"] = {
                "status": assoc_res.status,
                "track_id": assoc_res.associated_track_id,
                "score": assoc_res.score,
                "geometric_score": assoc_res.geometric_score,
                "temporal_bonus": assoc_res.temporal_bonus,
                "reason": assoc_res.reason,
            }
            results.append((plate, assoc_res.associated_track_id))

        return results

    @staticmethod
    def associate_static(
        plates: List[Dict[str, Any]],
        vehicles: List[Dict[str, Any]],
        min_association_score: float = 0.45,
    ) -> List[Tuple[Dict[str, Any], Optional[int]]]:
        """Stateless fallback static method matching default configuration."""
        associator = PlateVehicleAssociator(min_association_score=min_association_score)
        return associator.associate(plates, vehicles, frame_idx=0)
