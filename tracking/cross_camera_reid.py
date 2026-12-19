"""NETRA — Multi-Camera Vehicle Re-Identification & Global Identity Fusion Engine.

Module: tracking/cross_camera_reid.py
Project: SIH 2026 NETRA (Networked Engine for Traffic Recognition & Analytics)
Checkpoint: CP10-D (Multi-Camera Vehicle Re-ID and Global Vehicle Identity Fusion)

Core Capabilities:
1. Camera-Local Track Normalization: Standardizes ByteTrack local tracks across
   distinct camera feeds into normalized CameraVehicleObservation records.
2. Visual Re-ID Matching: Computes cosine similarity between 512-D L2-normalized
   OSNet-AIN appearance embeddings. Validates vector dimensions, rejects NaNs/Infs.
3. Number-Plate Evidence Fusion: Integrates cleaned plate strings with OCR confidence
   gating. Exact matches provide strong identity support; reliable conflicting plates
   enforce hard rejection.
4. Semantic Class Compatibility: Validates vehicle class compatibility between tracks.
5. Dynamic Modality Normalization: Evaluates only available signals without penalizing
   missing modalities as zero.
6. Tiered Decision Framework: Categorizes candidate links as ACCEPT, REJECT, or REVIEW.
7. Global Identity Clustering: Groups multi-camera observations into canonical Global
   Vehicle Entities (GV_xxxxxx) while enforcing Camera Exclusivity and Anti-Poisoning
   transitivity rules.
8. Strict Backward Compatibility: Conforms to backend Pydantic contracts
   (CrossCameraMatchInput and GlobalVehicleInput with extra="forbid").
"""

import math
import logging
from dataclasses import dataclass, field, asdict
from typing import Dict, List, Tuple, Optional, Any, Set, Union
from datetime import datetime

import numpy as np

logger = logging.getLogger("NETRA.CrossCameraReID")
if not logger.handlers:
    handler = logging.StreamHandler()
    handler.setFormatter(
        logging.Formatter("[%(asctime)s] [%(levelname)s] [NETRA.CrossCameraReID] %(message)s")
    )
    logger.addHandler(handler)
logger.setLevel(logging.INFO)

# Default Fusion Weights
DEFAULT_WEIGHT_REID = 0.60
DEFAULT_WEIGHT_PLATE = 0.30
DEFAULT_WEIGHT_CLASS = 0.10

# Decision Thresholds
DEFAULT_ACCEPT_THRESHOLD = 0.75
DEFAULT_REVIEW_THRESHOLD = 0.65
DEFAULT_AMBIGUITY_MARGIN = 0.05
EMBEDDING_DIM = 512


def clean_plate_text(text: Optional[str]) -> str:
    """Conservatively normalizes license plate text for comparison."""
    if not text:
        return ""
    # Strip whitespace, convert to uppercase, keep only alphanumeric
    cleaned = "".join(c for c in str(text).upper() if c.isalnum())
    return cleaned


def _finite_timestamp(ts: Any) -> Optional[float]:
    """Returns finite float timestamp or None if missing/non-numeric/non-finite."""
    if ts is None or isinstance(ts, bool) or not isinstance(ts, (int, float)):
        return None
    val = float(ts)
    return val if math.isfinite(val) else None


def evaluate_temporal_order(
    obs_a: "CameraVehicleObservation",
    obs_b: "CameraVehicleObservation",
    directed: bool = False,
) -> Tuple[Optional[float], Optional[str]]:
    """
    Computes directional time_delta_seconds (obs_b.first - obs_a.last) when comparable
    timestamps exist, and checks temporal impossibility ONLY when source->target
    direction is established (directed=True) and comparable timestamps are finite.
    Unordered candidate pairs (directed=False) are never rejected solely for a
    negative delta.
    """
    last_a = _finite_timestamp(obs_a.last_seen_timestamp)
    first_b = _finite_timestamp(obs_b.first_seen_timestamp)
    time_delta = round(first_b - last_a, 2) if (last_a is not None and first_b is not None) else None

    if not directed:
        return time_delta, None

    if last_a is not None and first_b is not None and first_b < last_a:
        return time_delta, f"impossible_temporal_order_delta_{time_delta}s"

    first_a = _finite_timestamp(obs_a.first_seen_timestamp)
    last_b = _finite_timestamp(obs_b.last_seen_timestamp)
    if first_a is not None and last_b is not None and last_b < first_a:
        return time_delta, "impossible_temporal_order_reversed"

    return time_delta, None


def compute_reid_cosine_similarity(
    vecA: Optional[Union[List[float], np.ndarray]],
    vecB: Optional[Union[List[float], np.ndarray]],
) -> Optional[float]:
    """
    Computes cosine similarity between two 512-D L2-normalized vectors.
    Returns float in [-1.0, 1.0] if both vectors are valid and finite, else None.
    """
    if vecA is None or vecB is None:
        return None

    try:
        arrA = np.asarray(vecA, dtype=np.float32)
        arrB = np.asarray(vecB, dtype=np.float32)
    except (ValueError, TypeError):
        return None

    if arrA.shape != (EMBEDDING_DIM,) or arrB.shape != (EMBEDDING_DIM,):
        return None

    if not np.all(np.isfinite(arrA)) or not np.all(np.isfinite(arrB)):
        return None

    normA = float(np.linalg.norm(arrA))
    normB = float(np.linalg.norm(arrB))

    if normA < 1e-6 or normB < 1e-6:
        return None

    # Re-normalize if slight numerical drift
    if abs(normA - 1.0) > 1e-3:
        arrA = arrA / normA
    if abs(normB - 1.0) > 1e-3:
        arrB = arrB / normB

    dot_val = float(np.dot(arrA, arrB))
    return round(float(max(-1.0, min(1.0, dot_val))), 4)


@dataclass
class CameraVehicleObservation:
    """Normalized observation record from a specific camera node."""
    camera_id: str
    track_id: int
    vehicle_class: str
    first_seen_frame: int
    last_seen_frame: int
    representative_embedding: Optional[List[float]]
    first_seen_timestamp: Optional[float] = None
    last_seen_timestamp: Optional[float] = None
    plate_text: Optional[str] = None
    plate_status: str = "unknown"  # "stable" | "tentative" | "unknown"
    plate_confidence: Optional[float] = None
    best_ocr_confidence: Optional[float] = None
    detector_confidence: Optional[float] = None
    last_bbox: Optional[List[int]] = None
    crop_path: Optional[str] = None
    observation_count: int = 1
    valid_observation_count: int = 0
    stable_vehicle_class: Optional[str] = None

    @property
    def compound_id(self) -> str:
        return f"{self.camera_id}_T{self.track_id}"

    def to_dict(self) -> Dict[str, Any]:
        d = asdict(self)
        d["compound_id"] = self.compound_id
        return d


@dataclass
class CrossCameraMatch:
    """Pairwise cross-camera matching assessment and explanation."""
    camera_a: str
    track_a: int
    camera_b: str
    track_b: int
    compound_a: str
    compound_b: str
    reid_similarity: Optional[float]
    plate_match: Optional[bool]
    class_match: Optional[float]
    available_evidence: List[str]
    match_score: float
    threshold: float
    matched: bool
    decision: str  # "ACCEPT", "REJECT", "REVIEW"
    rejection_reason: Optional[str] = None
    time_delta_seconds: Optional[float] = None

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)

    def to_contract_dict(self) -> Dict[str, Any]:
        """Formats into strict backend CrossCameraMatchInput schema."""
        return {
            "camera_a": self.camera_a,
            "track_a": self.track_a,
            "camera_b": self.camera_b,
            "track_b": self.track_b,
            "reid_similarity": self.reid_similarity,
            "plate_match": self.plate_match,
            "class_match": self.class_match,
            "available_evidence": self.available_evidence,
            "match_score": self.match_score,
            "threshold": self.threshold,
            "matched": self.matched,
        }


@dataclass
class GlobalVehicleEntity:
    """Canonical multi-camera identity entity."""
    global_vehicle_id: str
    vehicle_class: str
    observations: List[Dict[str, Any]]
    plate_text: Optional[str] = None
    match_confidence: float = 1.0
    status: str = "single_camera"  # "single_camera", "confirmed", "provisional"
    evidence_summary: Dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)

    def to_contract_dict(self) -> Dict[str, Any]:
        """Formats into strict backend GlobalVehicleInput schema."""
        return {
            "global_vehicle_id": self.global_vehicle_id,
            "vehicle_class": self.vehicle_class,
            "observations": [
                {"camera_id": o["camera_id"], "track_id": o["track_id"]}
                for o in self.observations
            ],
            "plate_text": self.plate_text,
            "match_confidence": round(self.match_confidence, 4),
        }


class MultiCameraVehicleMatcher:
    """
    Multi-camera vehicle re-identification and identity fusion component.
    """

    def __init__(
        self,
        accept_threshold: float = DEFAULT_ACCEPT_THRESHOLD,
        review_threshold: float = DEFAULT_REVIEW_THRESHOLD,
        ambiguity_margin: float = DEFAULT_AMBIGUITY_MARGIN,
        weight_reid: float = DEFAULT_WEIGHT_REID,
        weight_plate: float = DEFAULT_WEIGHT_PLATE,
        weight_class: float = DEFAULT_WEIGHT_CLASS,
        min_reid_for_accept: float = 0.65,
    ):
        for name, val in [
            ("accept_threshold", accept_threshold),
            ("review_threshold", review_threshold),
            ("ambiguity_margin", ambiguity_margin),
            ("weight_reid", weight_reid),
            ("weight_plate", weight_plate),
            ("weight_class", weight_class),
            ("min_reid_for_accept", min_reid_for_accept),
        ]:
            if not isinstance(val, (int, float)) or math.isnan(val) or math.isinf(val) or val < 0.0:
                raise ValueError(f"Parameter '{name}' must be a finite, non-negative float, got {val}")

        if review_threshold > accept_threshold:
            raise ValueError(f"review_threshold ({review_threshold}) cannot exceed accept_threshold ({accept_threshold})")

        self.accept_threshold: float = float(accept_threshold)
        self.review_threshold: float = float(review_threshold)
        self.ambiguity_margin: float = float(ambiguity_margin)
        self.weight_reid: float = float(weight_reid)
        self.weight_plate: float = float(weight_plate)
        self.weight_class: float = float(weight_class)
        self.min_reid_for_accept: float = float(min_reid_for_accept)

    def compute_plate_agreement(
        self,
        plate_a: Optional[str],
        status_a: str,
        conf_a: Optional[float],
        plate_b: Optional[str],
        status_b: str,
        conf_b: Optional[float],
    ) -> Tuple[Optional[bool], Optional[str]]:
        """
        Compares license plate observations.
        Returns:
            (plate_match_bool_or_none, conflict_note)
            plate_match: True (exact match), False (conflict), None (unavailable/uncertain)
        """
        clean_a = clean_plate_text(plate_a)
        clean_b = clean_plate_text(plate_b)

        if not clean_a or not clean_b:
            return None, None
        if status_a == "unknown" or status_b == "unknown":
            return None, None

        is_reliable_a = (status_a == "stable") or (conf_a is not None and conf_a >= 0.70)
        is_reliable_b = (status_b == "stable") or (conf_b is not None and conf_b >= 0.70)

        if clean_a == clean_b:
            return True, None

        # Conflicting strings
        if is_reliable_a and is_reliable_b:
            # Both cameras have high-confidence conflicting plate text
            return False, f"conflicting_reliable_plates_{clean_a}_vs_{clean_b}"

        # If one is low confidence, tentative, or short partial text, evidence is uncertain
        return None, f"uncertain_or_partial_plate_{clean_a}_vs_{clean_b}"

    def compute_class_agreement(
        self,
        class_a: str,
        class_b: str,
    ) -> Tuple[float, bool]:
        """
        Compares vehicle semantic classes.
        Returns:
            (class_score, is_compatible)
        """
        ca = str(class_a).lower().strip()
        cb = str(class_b).lower().strip()

        if ca == cb:
            return 1.0, True

        # Compatible vehicle families (e.g., car / van / commercial suv)
        light_vehicles = {"car", "van", "auto_rickshaw"}
        heavy_vehicles = {"truck", "bus"}

        if ca in light_vehicles and cb in light_vehicles:
            return 0.50, True
        if ca in heavy_vehicles and cb in heavy_vehicles:
            return 0.50, True

        # Mutually exclusive classes (e.g., motorcycle vs bus, truck vs car)
        return 0.0, False

    def compute_fusion_score(
        self,
        reid_sim: Optional[float],
        plate_match: Optional[bool],
        class_score: float,
    ) -> Tuple[float, List[str]]:
        """
        Calculates dynamic weighted-normalized evidence fusion score.
        Missing modalities are omitted from both numerator and denominator.
        """
        weighted_sum = 0.0
        weight_total = 0.0
        evidence_used: List[str] = []

        if reid_sim is not None:
            # Clamp negative cosine similarity to 0.0 for fusion scoring
            reid_val = max(0.0, reid_sim)
            weighted_sum += self.weight_reid * reid_val
            weight_total += self.weight_reid
            evidence_used.append("reid")

        if plate_match is not None:
            plate_val = 1.0 if plate_match is True else 0.0
            weighted_sum += self.weight_plate * plate_val
            weight_total += self.weight_plate
            evidence_used.append("plate")

        weighted_sum += self.weight_class * class_score
        weight_total += self.weight_class
        evidence_used.append("class")

        if reid_sim is None and plate_match is None:
            return 0.0, ["class"]

        if weight_total <= 0.0:
            return 0.0, evidence_used

        score = weighted_sum / weight_total
        return round(float(min(1.0, max(0.0, score))), 4), evidence_used

    def compare_pair(
        self,
        obs_a: CameraVehicleObservation,
        obs_b: CameraVehicleObservation,
        directed: bool = False,
    ) -> CrossCameraMatch:
        """
        Executes a rigorous pairwise multi-modal comparison between two observations.
        """
        compound_a = obs_a.compound_id
        compound_b = obs_b.compound_id

        # 1. Same-Camera Prohibition
        if obs_a.camera_id == obs_b.camera_id:
            return CrossCameraMatch(
                camera_a=obs_a.camera_id,
                track_a=obs_a.track_id,
                camera_b=obs_b.camera_id,
                track_b=obs_b.track_id,
                compound_a=compound_a,
                compound_b=compound_b,
                reid_similarity=None,
                plate_match=None,
                class_match=1.0 if obs_a.vehicle_class == obs_b.vehicle_class else 0.0,
                available_evidence=[],
                match_score=0.0,
                threshold=self.accept_threshold,
                matched=False,
                decision="REJECT",
                rejection_reason="same_camera_prohibition",
            )

        # 2. Modality Evidences
        reid_sim = compute_reid_cosine_similarity(
            obs_a.representative_embedding,
            obs_b.representative_embedding,
        )

        plate_match, plate_conflict_note = self.compute_plate_agreement(
            obs_a.plate_text, obs_a.plate_status, obs_a.plate_confidence,
            obs_b.plate_text, obs_b.plate_status, obs_b.plate_confidence,
        )

        class_score, class_compatible = self.compute_class_agreement(
            obs_a.vehicle_class, obs_b.vehicle_class
        )

        has_identity_evidence = (reid_sim is not None) or (plate_match is not None)

        score, evidence_used = self.compute_fusion_score(
            reid_sim=reid_sim,
            plate_match=plate_match,
            class_score=class_score,
        )

        # Compute timestamp difference and validate directed temporal order if established
        time_delta, temporal_rejection = evaluate_temporal_order(obs_a, obs_b, directed=directed)

        # 3. Decision Rules & Hard Contradiction Guards
        # Guard A: Hard Rejection on Conflicting Reliable Plates
        if plate_match is False and plate_conflict_note and "conflicting_reliable_plates" in plate_conflict_note:
            return CrossCameraMatch(
                camera_a=obs_a.camera_id,
                track_a=obs_a.track_id,
                camera_b=obs_b.camera_id,
                track_b=obs_b.track_id,
                compound_a=compound_a,
                compound_b=compound_b,
                reid_similarity=reid_sim,
                plate_match=False,
                class_match=class_score,
                available_evidence=evidence_used,
                match_score=score,
                threshold=self.accept_threshold,
                matched=False,
                decision="REJECT",
                rejection_reason=plate_conflict_note,
                time_delta_seconds=time_delta,
            )

        # Guard B: Hard Rejection on Incompatible Vehicle Classes (unless exact plate match overrides)
        if not class_compatible and plate_match is not True:
            return CrossCameraMatch(
                camera_a=obs_a.camera_id,
                track_a=obs_a.track_id,
                camera_b=obs_b.camera_id,
                track_b=obs_b.track_id,
                compound_a=compound_a,
                compound_b=compound_b,
                reid_similarity=reid_sim,
                plate_match=plate_match,
                class_match=class_score,
                available_evidence=evidence_used,
                match_score=score,
                threshold=self.accept_threshold,
                matched=False,
                decision="REJECT",
                rejection_reason=f"incompatible_classes_{obs_a.vehicle_class}_vs_{obs_b.vehicle_class}",
                time_delta_seconds=time_delta,
            )

        # Guard C: Impossible Temporal Ordering (only when directed=True & timestamps comparable)
        if temporal_rejection is not None:
            return CrossCameraMatch(
                camera_a=obs_a.camera_id,
                track_a=obs_a.track_id,
                camera_b=obs_b.camera_id,
                track_b=obs_b.track_id,
                compound_a=compound_a,
                compound_b=compound_b,
                reid_similarity=reid_sim,
                plate_match=plate_match,
                class_match=class_score,
                available_evidence=evidence_used,
                match_score=score,
                threshold=self.accept_threshold,
                matched=False,
                decision="REJECT",
                rejection_reason=temporal_rejection,
                time_delta_seconds=time_delta,
            )

        # Guard D: Require at least one identity-bearing modality (reid or plate)
        if not has_identity_evidence:
            return CrossCameraMatch(
                camera_a=obs_a.camera_id,
                track_a=obs_a.track_id,
                camera_b=obs_b.camera_id,
                track_b=obs_b.track_id,
                compound_a=compound_a,
                compound_b=compound_b,
                reid_similarity=None,
                plate_match=None,
                class_match=class_score,
                available_evidence=evidence_used,
                match_score=0.0,
                threshold=self.accept_threshold,
                matched=False,
                decision="REJECT",
                rejection_reason="insufficient_identity_evidence_class_only",
                time_delta_seconds=time_delta,
            )

        # Guard E: Threshold Decisions
        if score >= self.accept_threshold:
            # For acceptance: If visual Re-ID is present, ensure it meets min_reid_for_accept or plate matches exactly
            if reid_sim is not None and reid_sim < self.min_reid_for_accept and plate_match is not True:
                decision = "REVIEW"
                matched = False
                reason = f"reid_similarity_{reid_sim}_below_accept_floor_{self.min_reid_for_accept}"
            else:
                decision = "ACCEPT"
                matched = True
                reason = "score_above_accept_threshold"
        elif score >= self.review_threshold:
            decision = "REVIEW"
            matched = False
            reason = f"score_{score}_in_ambiguous_review_zone"
        else:
            decision = "REJECT"
            matched = False
            reason = f"score_{score}_below_review_threshold"

        return CrossCameraMatch(
            camera_a=obs_a.camera_id,
            track_a=obs_a.track_id,
            camera_b=obs_b.camera_id,
            track_b=obs_b.track_id,
            compound_a=compound_a,
            compound_b=compound_b,
            reid_similarity=reid_sim,
            plate_match=plate_match,
            class_match=class_score,
            available_evidence=evidence_used,
            match_score=score,
            threshold=self.accept_threshold,
            matched=matched,
            decision=decision,
            rejection_reason=reason if not matched else None,
            time_delta_seconds=time_delta,
        )

    def match_all_pairs(
        self,
        observations: List[CameraVehicleObservation],
    ) -> List[CrossCameraMatch]:
        """Compares all distinct cross-camera pairs across provided observations."""
        matches: List[CrossCameraMatch] = []
        n = len(observations)

        for i in range(n):
            obs_a = observations[i]
            for j in range(i + 1, n):
                obs_b = observations[j]
                if obs_a.camera_id == obs_b.camera_id:
                    continue
                match = self.compare_pair(obs_a, obs_b)
                matches.append(match)

        return matches

    def resolve_global_identities(
        self,
        observations: List[CameraVehicleObservation],
        matches: Optional[List[CrossCameraMatch]] = None,
    ) -> Tuple[List[GlobalVehicleEntity], Dict[str, Any]]:
        """
        Clusters camera-local observations into canonical global vehicle identities.

        Enforces:
        1. Camera Exclusivity: An entity never merges two tracks from the same camera.
        2. Anti-Poisoning Verification: Verifies transitivity does not merge conflicting plates
           or mutually incompatible vehicle classes.
        3. Ambiguity Handling: Flagged candidate links are isolated for review.
        4. Exhaustive Assignment: Every observation belongs to exactly one global entity.
        """
        if matches is None:
            matches = self.match_all_pairs(observations)

        # Categorize pairwise matches
        accepted_matches = [m for m in matches if m.decision == "ACCEPT"]
        review_matches = [m for m in matches if m.decision == "REVIEW"]
        rejected_matches = [m for m in matches if m.decision == "REJECT"]

        # Sort accepted matches descending by score
        accepted_matches.sort(key=lambda m: m.match_score, reverse=True)

        # Map compound_id -> observation
        obs_map: Dict[str, CameraVehicleObservation] = {
            obs.compound_id: obs for obs in observations
        }

        # Track assignment: compound_id -> cluster_id (int)
        cluster_assignment: Dict[str, int] = {}
        # Clusters: cluster_id -> List of compound_ids
        clusters: Dict[int, List[str]] = {}
        next_cluster_id = 1

        # Helper to check if merging obs_id into an existing cluster violates constraints
        def can_merge(cluster_obs_ids: List[str], candidate_obs: CameraVehicleObservation) -> Tuple[bool, str]:
            for existing_id in cluster_obs_ids:
                existing_obs = obs_map[existing_id]

                # Rule 1: Camera Exclusivity
                if existing_obs.camera_id == candidate_obs.camera_id:
                    return False, f"camera_conflict_{candidate_obs.camera_id}"

                # Rule 2: Anti-Poisoning Plate Conflict
                p_match, note = self.compute_plate_agreement(
                    existing_obs.plate_text, existing_obs.plate_status, existing_obs.plate_confidence,
                    candidate_obs.plate_text, candidate_obs.plate_status, candidate_obs.plate_confidence,
                )
                if p_match is False and note and "conflicting_reliable_plates" in note:
                    return False, f"plate_conflict_{existing_obs.plate_text}_vs_{candidate_obs.plate_text}"

                # Rule 3: Anti-Poisoning Class Conflict
                _, class_compat = self.compute_class_agreement(
                    existing_obs.vehicle_class, candidate_obs.vehicle_class
                )
                if not class_compat and p_match is not True:
                    return False, f"class_conflict_{existing_obs.vehicle_class}_vs_{candidate_obs.vehicle_class}"

            return True, "valid"

        conflicts_prevented = 0

        # Process accepted candidate links
        for m in accepted_matches:
            id_a = m.compound_a
            id_b = m.compound_b

            obs_a = obs_map.get(id_a)
            obs_b = obs_map.get(id_b)
            if not obs_a or not obs_b:
                continue

            c_a = cluster_assignment.get(id_a)
            c_b = cluster_assignment.get(id_b)

            if c_a is None and c_b is None:
                # Both unassigned: Create new cluster
                cid = next_cluster_id
                next_cluster_id += 1
                clusters[cid] = [id_a, id_b]
                cluster_assignment[id_a] = cid
                cluster_assignment[id_b] = cid

            elif c_a is not None and c_b is None:
                # Add B to cluster of A if compatible
                ok, reason = can_merge(clusters[c_a], obs_b)
                if ok:
                    clusters[c_a].append(id_b)
                    cluster_assignment[id_b] = c_a
                else:
                    conflicts_prevented += 1

            elif c_a is None and c_b is not None:
                # Add A to cluster of B if compatible
                ok, reason = can_merge(clusters[c_b], obs_a)
                if ok:
                    clusters[c_b].append(id_a)
                    cluster_assignment[id_a] = c_b
                else:
                    conflicts_prevented += 1

            elif c_a is not None and c_b is not None:
                if c_a == c_b:
                    # Already in same cluster
                    continue
                # Both in different clusters: Attempt cluster merge
                # Check all combinations
                can_merge_clusters = True
                for b_item in clusters[c_b]:
                    ok, _ = can_merge(clusters[c_a], obs_map[b_item])
                    if not ok:
                        can_merge_clusters = False
                        break

                if can_merge_clusters:
                    for b_item in clusters[c_b]:
                        clusters[c_a].append(b_item)
                        cluster_assignment[b_item] = c_a
                    del clusters[c_b]
                else:
                    conflicts_prevented += 1

        # Assign remaining unmerged observations to individual single-camera clusters
        for obs in observations:
            if obs.compound_id not in cluster_assignment:
                cid = next_cluster_id
                next_cluster_id += 1
                clusters[cid] = [obs.compound_id]
                cluster_assignment[obs.compound_id] = cid

        # Construct final GlobalVehicleEntity records
        global_entities: List[GlobalVehicleEntity] = []
        gv_counter = 1

        # Sort clusters by size descending (multi-camera first), then by first observation frame
        sorted_cluster_ids = sorted(
            clusters.keys(),
            key=lambda k: (-len(clusters[k]), obs_map[clusters[k][0]].first_seen_frame)
        )

        for cid in sorted_cluster_ids:
            obs_ids = clusters[cid]
            cluster_obs = [obs_map[oid] for oid in obs_ids]

            # Canonical vehicle class: Pick mode or highest confidence class
            class_counts: Dict[str, int] = {}
            for o in cluster_obs:
                cls_name = o.stable_vehicle_class or o.vehicle_class
                class_counts[cls_name] = class_counts.get(cls_name, 0) + 1
            canonical_class = max(class_counts.keys(), key=lambda k: class_counts[k])

            # Canonical plate: Highest confidence plate reading in cluster
            best_plate: Optional[str] = None
            best_plate_conf = -1.0
            for o in cluster_obs:
                if o.plate_text and (o.plate_confidence or 0.0) > best_plate_conf:
                    best_plate = o.plate_text
                    best_plate_conf = o.plate_confidence or 0.0

            # Match confidence: average match score if multi-camera, else 1.0
            if len(cluster_obs) > 1:
                # Find matching scores between observations in cluster
                rel_scores = [
                    m.match_score for m in accepted_matches
                    if m.compound_a in obs_ids and m.compound_b in obs_ids
                ]
                avg_conf = float(np.mean(rel_scores)) if rel_scores else self.accept_threshold
                status_str = "confirmed"
            else:
                avg_conf = 1.0
                status_str = "single_camera"

            gid = f"GV_{gv_counter:06d}"
            gv_counter += 1

            obs_records = [
                {
                    "camera_id": o.camera_id,
                    "track_id": o.track_id,
                    "compound_id": o.compound_id,
                    "first_seen_frame": o.first_seen_frame,
                    "last_seen_frame": o.last_seen_frame,
                    "first_seen_timestamp": o.first_seen_timestamp,
                    "last_seen_timestamp": o.last_seen_timestamp,
                    "vehicle_class": o.vehicle_class,
                    "plate_text": o.plate_text,
                    "plate_status": o.plate_status,
                    "plate_confidence": o.plate_confidence,
                    "crop_path": o.crop_path,
                }
                for o in cluster_obs
            ]

            entity = GlobalVehicleEntity(
                global_vehicle_id=gid,
                vehicle_class=canonical_class,
                observations=obs_records,
                plate_text=best_plate,
                match_confidence=round(avg_conf, 4),
                status=status_str,
                evidence_summary={
                    "camera_count": len(cluster_obs),
                    "camera_list": [o.camera_id for o in cluster_obs],
                    "total_frames_tracked": sum(o.last_seen_frame - o.first_seen_frame + 1 for o in cluster_obs),
                },
            )
            global_entities.append(entity)

        stats = {
            "total_observations": len(observations),
            "total_candidate_pairs_evaluated": len(matches),
            "accepted_matches": len(accepted_matches),
            "review_matches": len(review_matches),
            "rejected_matches": len(rejected_matches),
            "total_global_entities": len(global_entities),
            "multi_camera_entities": sum(1 for g in global_entities if len(g.observations) > 1),
            "single_camera_entities": sum(1 for g in global_entities if len(g.observations) == 1),
            "conflicts_prevented_by_rules": conflicts_prevented,
        }

        return global_entities, stats


if __name__ == "__main__":
    print("=" * 60)
    print("NETRA — Multi-Camera Vehicle Re-Identification Engine (CP10-D)")
    print("=" * 60)
    
    matcher = MultiCameraVehicleMatcher()
    
    # Quick self-test demonstration
    vec_sample = [0.0] * 512
    vec_sample[0] = 1.0
    
    obs1 = CameraVehicleObservation(
        camera_id="CAM_01",
        track_id=1,
        vehicle_class="truck",
        first_seen_frame=10,
        last_seen_frame=50,
        representative_embedding=vec_sample,
        plate_text="TN34L0981",
        plate_status="stable",
        plate_confidence=0.92,
    )
    obs2 = CameraVehicleObservation(
        camera_id="CAM_02",
        track_id=2,
        vehicle_class="truck",
        first_seen_frame=60,
        last_seen_frame=100,
        representative_embedding=vec_sample,
        plate_text="TN34L0981",
        plate_status="stable",
        plate_confidence=0.94,
    )
    
    match = matcher.compare_pair(obs1, obs2)
    entities, stats = matcher.resolve_global_identities([obs1, obs2])
    
    print(f"\n[DEMO] Match Decision: {match.decision}")
    print(f"[DEMO] Fusion Score:    {match.match_score} (Threshold: {match.threshold})")
    print(f"[DEMO] Re-ID Cosine:   {match.reid_similarity}")
    print(f"[DEMO] Plate Match:    {match.plate_match}")
    print(f"[DEMO] Canonical ID:   {entities[0].global_vehicle_id} ({len(entities[0].observations)} camera tracks merged)")
    print("\nTo evaluate on the full 3 CCTV videos (314 tracks):")
    print("  python scripts/evaluation/eval_cp10d_multicamera_reid.py\n")
