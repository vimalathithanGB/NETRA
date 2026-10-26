"""NETRA — Temporal Vehicle Collision Candidate Detector Component.

Module: tracking/incident_detector.py
Project: SIH 2026 NETRA (Networked Engine for Traffic Recognition & Analytics)

Provides temporal multi-frame kinematic and interaction analysis to identify
POSSIBLE_COLLISION incident candidates from tracked vehicle observations.

Key Principles & Safeguards:
1. Candidate Flagging Only: Emits POSSIBLE_COLLISION events with PENDING_REVIEW status.
   Never asserts definitive hit-and-run, crime, or liability.
2. Multi-Indicator Synthesis: Bounding box overlap or proximity ALONE is never
   treated as proof of collision. Candidates require concurrent dynamic indicators
   (e.g. abrupt velocity drop, sharp trajectory deflection, prolonged kinetic arrest).
3. 2D Coordinate Realism: Operates strictly on measured 2D image coordinates (pixels,
   frames, timestamps). Explicitly disclaims physical real-world speed (km/h) unless
   camera calibration is available.
4. Temporal Robustness: Handles frame skips, track occlusion, and temporary loss.
5. Deduplication: Suppresses event spamming for sustained interactions between the
   same pair of vehicle tracks.
"""

import math
import time
import logging
from collections import deque
from typing import Dict, List, Tuple, Optional, Any, Set, Union
from pathlib import Path

logger = logging.getLogger("NETRA.IncidentDetector")
if not logger.handlers:
    handler = logging.StreamHandler()
    handler.setFormatter(logging.Formatter("[%(asctime)s] [%(levelname)s] [NETRA.Incident] %(message)s"))
    logger.addHandler(handler)
logger.setLevel(logging.INFO)


def compute_iou(bbox1: Tuple[int, int, int, int], bbox2: Tuple[int, int, int, int]) -> float:
    """Computes Intersection over Union (IoU) between two bounding boxes [x1, y1, x2, y2]."""
    x1 = max(bbox1[0], bbox2[0])
    y1 = max(bbox1[1], bbox2[1])
    x2 = min(bbox1[2], bbox2[2])
    y2 = min(bbox1[3], bbox2[3])

    inter_w = max(0, x2 - x1)
    inter_h = max(0, y2 - y1)
    inter_area = inter_w * inter_h

    if inter_area <= 0:
        return 0.0

    area1 = (bbox1[2] - bbox1[0]) * (bbox1[3] - bbox1[1])
    area2 = (bbox2[2] - bbox2[0]) * (bbox2[3] - bbox2[1])
    union_area = area1 + area2 - inter_area

    return float(inter_area) / float(union_area) if union_area > 0 else 0.0


def compute_normalized_center_distance(
    bbox1: Tuple[int, int, int, int],
    bbox2: Tuple[int, int, int, int],
) -> float:
    """
    Computes Euclidean distance between centers normalized by average bbox diagonal.
    Values < 1.0 indicate close spatial proximity / impending interaction.
    """
    c1x = (bbox1[0] + bbox1[2]) / 2.0
    c1y = (bbox1[1] + bbox1[3]) / 2.0
    c2x = (bbox2[0] + bbox2[2]) / 2.0
    c2y = (bbox2[1] + bbox2[3]) / 2.0

    dist = math.hypot(c1x - c2x, c1y - c2y)
    diag1 = math.hypot(bbox1[2] - bbox1[0], bbox1[3] - bbox1[1])
    diag2 = math.hypot(bbox2[2] - bbox2[0], bbox2[3] - bbox2[1])
    avg_diag = (diag1 + diag2) / 2.0

    return dist / avg_diag if avg_diag > 0 else 999.0


class CollisionCandidateDetector:
    """
    Multi-frame temporal analyzer identifying possible vehicle collision candidates.
    Maintains bounded track histories and evaluates kinematic discontinuities.
    """

    def __init__(
        self,
        history_window_size: int = 30,
        proximity_iou_threshold: float = 0.08,
        proximity_distance_ratio: float = 0.85,
        deceleration_ratio_threshold: float = 0.50,
        min_pre_impact_speed_px: float = 4.0,
        trajectory_deflection_degrees: float = 35.0,
        post_impact_arrest_frames: int = 5,
        event_cooldown_frames: int = 45,
        camera_id: Optional[str] = None,
    ):
        """
        Args:
            history_window_size: Maximum recent observation frames tracked per vehicle.
            proximity_iou_threshold: Minimum bounding box IoU indicating spatial contact.
            proximity_distance_ratio: Center distance / average diagonal ratio threshold.
            deceleration_ratio_threshold: Fractional drop in speed (50% drop = abrupt halt).
            min_pre_impact_speed_px: Minimum prior speed (px/frame) to distinguish from stopped cars.
            trajectory_deflection_degrees: Sudden heading vector deflection angle threshold.
            post_impact_arrest_frames: Consecutive near-stationary frames after interaction.
            event_cooldown_frames: Suppression window preventing duplicate events for same pair.
            camera_id: Optional sensor ID for provenance.
        """
        self.history_window_size = history_window_size
        self.proximity_iou_threshold = float(proximity_iou_threshold)
        self.proximity_distance_ratio = float(proximity_distance_ratio)
        self.deceleration_ratio_threshold = float(deceleration_ratio_threshold)
        self.min_pre_impact_speed_px = float(min_pre_impact_speed_px)
        self.trajectory_deflection_degrees = float(trajectory_deflection_degrees)
        self.post_impact_arrest_frames = post_impact_arrest_frames
        self.event_cooldown_frames = event_cooldown_frames
        self.camera_id = camera_id

        # Track ID -> Deque of observation snapshots:
        # dict(frame=int, time=float, bbox=tuple, center=(cx, cy), speed_px=float, heading_deg=float)
        self.track_history: Dict[int, deque] = {}

        # Pair Key (min_id, max_id) -> Interaction state tracking
        self.active_interactions: Dict[Tuple[int, int], Dict[str, Any]] = {}

        # Pair Key -> Last frame when event was emitted (for deduplication)
        self.emitted_cooldowns: Dict[Tuple[int, int], int] = {}

        # Generated event records
        self.detected_events: List[Dict[str, Any]] = []
        self._event_counter: int = 0

    def reset(self):
        """Resets all internal history and detected events."""
        self.track_history.clear()
        self.active_interactions.clear()
        self.emitted_cooldowns.clear()
        self.detected_events.clear()
        self._event_counter = 0

    def _record_track_observation(
        self,
        track_id: int,
        bbox: Tuple[int, int, int, int],
        frame_number: int,
        timestamp: Optional[float],
        vehicle_class: str,
    ):
        """Updates kinematic history for a tracked vehicle."""
        if track_id not in self.track_history:
            self.track_history[track_id] = deque(maxlen=self.history_window_size)

        history = self.track_history[track_id]
        cx = (bbox[0] + bbox[2]) / 2.0
        cy = (bbox[1] + bbox[3]) / 2.0

        speed_px = 0.0
        heading_deg = 0.0

        if len(history) > 0:
            prev = history[-1]
            dt_frames = max(1, frame_number - prev["frame"])
            dx = cx - prev["center"][0]
            dy = cy - prev["center"][1]
            disp = math.hypot(dx, dy)
            speed_px = round(disp / float(dt_frames), 3)

            if disp > 1.5:
                # Heading in degrees [-180, 180]
                heading_deg = round(math.degrees(math.atan2(dy, dx)), 2)
            else:
                heading_deg = prev.get("heading_deg", 0.0)

        history.append({
            "frame": frame_number,
            "time": float(timestamp) if timestamp is not None else None,
            "bbox": bbox,
            "center": (cx, cy),
            "speed_px": speed_px,
            "heading_deg": heading_deg,
            "class": vehicle_class,
        })

    def _get_pre_interaction_kinematics(
        self,
        track_id: int,
        interaction_frame: int,
        current_frame: int = 0,
    ) -> Tuple[float, float]:
        """
        Returns average speed and heading in the window of observations prior to interaction or current frame.
        Returns (avg_speed_px, avg_heading_deg).
        """
        history = self.track_history.get(track_id, [])
        if not history:
            return 0.0, 0.0

        # Observations strictly before interaction start that have measured motion (speed > 0)
        pre_obs = [o for o in history if o["frame"] < interaction_frame and o["speed_px"] > 0.0]

        # If empty (e.g. tracks entered proximity early before speed accumulated), look at observations before current frame
        if not pre_obs:
            pre_obs = [o for o in history if o["frame"] < current_frame and o["speed_px"] > 0.0]

        if not pre_obs:
            # Fallback to any observations with non-zero speed
            valid_speeds = [o for o in history if o["speed_px"] > 0.0]
            if valid_speeds:
                return valid_speeds[0]["speed_px"], valid_speeds[0]["heading_deg"]
            return history[-1]["speed_px"], history[-1]["heading_deg"]

        sample = pre_obs[-5:]
        avg_speed = sum(o["speed_px"] for o in sample) / float(len(sample))
        avg_heading = sample[-1]["heading_deg"]
        return avg_speed, avg_heading

    def update(
        self,
        active_vehicles: List[Dict[str, Any]],
        frame_number: int,
        timestamp: Optional[float] = None,
        camera_id: Optional[str] = None,
        evidence_crops: Optional[Dict[int, str]] = None,
    ) -> List[Dict[str, Any]]:
        """
        Ingests current frame tracked vehicles and evaluates potential collisions.
        Guaranteed not to raise uncaught exceptions.

        Args:
            active_vehicles: List of dicts with 'track_id', 'bbox', 'class_name', 'conf'.
            frame_number: Monotonically increasing video frame index.
            timestamp: Elapsed seconds or ISO timestamp.
            camera_id: Sensor identifier.
            evidence_crops: Optional mapping {track_id: crop_file_path} from cropper.

        Returns:
            List of newly emitted candidate collision events for this frame.
        """
        new_events: List[Dict[str, Any]] = []

        try:
            cid = camera_id or self.camera_id
            if not active_vehicles or frame_number <= 0:
                return []

            # 1. Update track kinematic histories
            valid_vehicles: List[Dict[str, Any]] = []
            for veh in active_vehicles:
                tid = veh.get("track_id")
                bbox = veh.get("bbox")
                vclass = veh.get("class_name", "vehicle")

                if tid is None or int(tid) <= 0 or not bbox or len(bbox) != 4:
                    continue

                x1, y1, x2, y2 = bbox
                if x2 <= x1 or y2 <= y1:
                    continue

                self._record_track_observation(
                    track_id=int(tid),
                    bbox=tuple(bbox),
                    frame_number=frame_number,
                    timestamp=timestamp,
                    vehicle_class=vclass,
                )
                valid_vehicles.append(veh)

            # 2. Pairwise interaction evaluation
            num_veh = len(valid_vehicles)
            for i in range(num_veh):
                for j in range(i + 1, num_veh):
                    v1 = valid_vehicles[i]
                    v2 = valid_vehicles[j]

                    tid1 = int(v1["track_id"])
                    tid2 = int(v2["track_id"])
                    pair_key = (min(tid1, tid2), max(tid1, tid2))

                    bbox1 = tuple(v1["bbox"])
                    bbox2 = tuple(v2["bbox"])

                    iou_val = compute_iou(bbox1, bbox2)
                    dist_ratio = compute_normalized_center_distance(bbox1, bbox2)

                    is_proximity_contact = (
                        iou_val >= self.proximity_iou_threshold
                        or dist_ratio <= self.proximity_distance_ratio
                    )

                    if not is_proximity_contact:
                        # End interaction if previously tracking
                        if pair_key in self.active_interactions:
                            self.active_interactions[pair_key]["consecutive_proximity"] = 0
                        continue

                    # Spatial proximity is established. Now evaluate kinematic indicators:
                    if pair_key not in self.active_interactions:
                        self.active_interactions[pair_key] = {
                            "start_frame": frame_number,
                            "start_time": timestamp,
                            "consecutive_proximity": 1,
                            "frames": [frame_number],
                            "max_iou": iou_val,
                            "min_dist_ratio": dist_ratio,
                        }
                    else:
                        inter = self.active_interactions[pair_key]
                        inter["consecutive_proximity"] += 1
                        inter["frames"].append(frame_number)
                        inter["max_iou"] = max(inter["max_iou"], iou_val)
                        inter["min_dist_ratio"] = min(inter["min_dist_ratio"], dist_ratio)

                    inter_data = self.active_interactions[pair_key]
                    start_f = inter_data["start_frame"]

                    # Check cooldown: avoid spamming events for an ongoing encounter
                    last_emitted = self.emitted_cooldowns.get(pair_key, -9999)
                    if (frame_number - last_emitted) < self.event_cooldown_frames:
                        continue

                    # 3. Evaluate Dynamic Indicators
                    triggering_indicators: List[str] = ["PROXIMITY_INTERACTION"]
                    indicator_details: Dict[str, Any] = {
                        "proximity_iou": round(inter_data["max_iou"], 4),
                        "center_distance_ratio": round(inter_data["min_dist_ratio"], 4),
                        "frames_in_proximity": inter_data["consecutive_proximity"],
                    }

                    # Pre-impact vs impact speeds
                    pre_spd1, pre_hdg1 = self._get_pre_interaction_kinematics(tid1, start_f, frame_number)
                    pre_spd2, pre_hdg2 = self._get_pre_interaction_kinematics(tid2, start_f, frame_number)

                    cur_obs1 = self.track_history[tid1][-1]
                    cur_obs2 = self.track_history[tid2][-1]

                    cur_spd1 = cur_obs1["speed_px"]
                    cur_spd2 = cur_obs2["speed_px"]
                    cur_hdg1 = cur_obs1["heading_deg"]
                    cur_hdg2 = cur_obs2["heading_deg"]

                    # Indicator A: ABRUPT_DECELERATION
                    abrupt_dec = False
                    # Check Vehicle 1
                    if pre_spd1 >= self.min_pre_impact_speed_px:
                        spd_drop1 = (pre_spd1 - cur_spd1) / pre_spd1
                        if spd_drop1 >= self.deceleration_ratio_threshold:
                            abrupt_dec = True
                            indicator_details["v1_deceleration_ratio"] = round(spd_drop1, 3)

                    # Check Vehicle 2
                    if pre_spd2 >= self.min_pre_impact_speed_px:
                        spd_drop2 = (pre_spd2 - cur_spd2) / pre_spd2
                        if spd_drop2 >= self.deceleration_ratio_threshold:
                            abrupt_dec = True
                            indicator_details["v2_deceleration_ratio"] = round(spd_drop2, 3)

                    if abrupt_dec:
                        triggering_indicators.append("ABRUPT_DECELERATION")

                    # Indicator B: TRAJECTORY_DEFLECTION
                    deflected = False
                    if pre_spd1 >= self.min_pre_impact_speed_px and cur_spd1 > 1.0:
                        hdg_diff1 = abs((cur_hdg1 - pre_hdg1 + 180) % 360 - 180)
                        if hdg_diff1 >= self.trajectory_deflection_degrees:
                            deflected = True
                            indicator_details["v1_heading_deflection_deg"] = round(hdg_diff1, 1)

                    if pre_spd2 >= self.min_pre_impact_speed_px and cur_spd2 > 1.0:
                        hdg_diff2 = abs((cur_hdg2 - pre_hdg2 + 180) % 360 - 180)
                        if hdg_diff2 >= self.trajectory_deflection_degrees:
                            deflected = True
                            indicator_details["v2_heading_deflection_deg"] = round(hdg_diff2, 1)

                    if deflected:
                        triggering_indicators.append("TRAJECTORY_DEFLECTION")

                    # Indicator C: POST_IMPACT_KINETIC_ARREST
                    # Consecutive stationary frames while in close contact AFTER approaching at speed
                    arrest_detected = False
                    prior_motion_present = (
                        pre_spd1 >= self.min_pre_impact_speed_px
                        or pre_spd2 >= self.min_pre_impact_speed_px
                    )
                    if prior_motion_present and inter_data["consecutive_proximity"] >= self.post_impact_arrest_frames:
                        if cur_spd1 <= 1.5 and cur_spd2 <= 1.5:
                            arrest_detected = True
                            indicator_details["post_impact_stopped_both"] = True
                        elif cur_spd1 <= 1.5 and pre_spd1 >= self.min_pre_impact_speed_px:
                            arrest_detected = True
                            indicator_details["post_impact_stopped_v1"] = True
                        elif cur_spd2 <= 1.5 and pre_spd2 >= self.min_pre_impact_speed_px:
                            arrest_detected = True
                            indicator_details["post_impact_stopped_v2"] = True

                    if arrest_detected:
                        triggering_indicators.append("POST_IMPACT_KINETIC_ARREST")

                    # 4. Collision Candidate Gating Rule:
                    # Bounding box overlap ALONE is never enough.
                    # Proximity + two parked/idling cars is also NOT a collision.
                    # Must satisfy PROXIMITY_INTERACTION AND at least one primary kinematic anomaly:
                    # (ABRUPT_DECELERATION or TRAJECTORY_DEFLECTION)
                    has_kinematic_shock = abrupt_dec or deflected

                    if has_kinematic_shock:
                        # Compute heuristic confidence score [0.50 - 0.95]
                        score = 0.50
                        if "ABRUPT_DECELERATION" in triggering_indicators:
                            score += 0.20
                        if "TRAJECTORY_DEFLECTION" in triggering_indicators:
                            score += 0.15
                        if "POST_IMPACT_KINETIC_ARREST" in triggering_indicators:
                            score += 0.10
                        score = min(0.95, round(score, 2))

                        self._event_counter += 1
                        time_prefix = int(timestamp) if timestamp is not None else frame_number
                        event_id = f"COL_{time_prefix}_{tid1}_{tid2}_{self._event_counter}"

                        # Resolve evidence references
                        ev_refs = []
                        if evidence_crops:
                            for t in (tid1, tid2):
                                if t in evidence_crops:
                                    ev_refs.append(evidence_crops[t])

                        event_payload = {
                            "event_id": event_id,
                            "event_type": "POSSIBLE_COLLISION",
                            "verification_status": "PENDING_REVIEW",
                            "camera_id": cid,
                            "involved_track_ids": [min(tid1, tid2), max(tid1, tid2)],
                            "vehicle_classes": {
                                str(tid1): v1.get("class_name", "unknown"),
                                str(tid2): v2.get("class_name", "unknown"),
                            },
                            "start_frame": start_f,
                            "end_frame": frame_number,
                            "start_time_sec": inter_data["start_time"],
                            "end_time_sec": timestamp,
                            "supporting_frame_numbers": list(inter_data["frames"][-10:]),
                            "triggering_indicators": triggering_indicators,
                            "indicator_details": indicator_details,
                            "confidence_score": score,
                            "confidence_explanation": (
                                f"Heuristic rating {score} based on {len(triggering_indicators)} indicators: "
                                f"{', '.join(triggering_indicators)}. Measured in 2D image coordinates; "
                                f"does not represent real-world physical certainty."
                            ),
                            "evidence_references": ev_refs,
                            "measurement_disclaimer": (
                                "Displacements and velocities are calculated in uncalibrated camera pixel units. "
                                "This record flags an anomalous motion pattern for operator verification."
                            ),
                        }

                        new_events.append(event_payload)
                        self.detected_events.append(event_payload)
                        self.emitted_cooldowns[pair_key] = frame_number

                        logger.warning(
                            f"[POSSIBLE_COLLISION] Flagged between Track {tid1} and Track {tid2} on frame {frame_number} "
                            f"(indicators: {triggering_indicators}, score: {score})"
                        )

            return new_events

        except Exception as e:
            logger.warning(f"Incident detection error on frame {frame_number}: {e}")
            return []

    def get_events(self) -> List[Dict[str, Any]]:
        """Returns all collision candidate events detected during the session."""
        return list(self.detected_events)
