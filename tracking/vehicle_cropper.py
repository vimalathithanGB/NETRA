"""NETRA — Vehicle Evidence Cropper Component.

Module: tracking/vehicle_cropper.py
Project: SIH 2026 NETRA (Networked Engine for Traffic Recognition & Analytics)

Extracts and persists representative, high-confidence vehicle crops from raw,
unannotated video frames for visual evidence and downstream analytics.

Key Behaviors & Constraints:
1. Strict Confidence Gating: Saves crops only when detector confidence >= 0.80.
2. Unannotated Source: Crops exclusively from original, unannotated video frames.
3. Coordinate Boundary Clipping: Clamps and validates bounding boxes against
   original frame boundaries; rejects zero-area, inverted, or tiny boxes.
4. Non-Destructive Duplicate Prevention: Retains the single best (highest confidence)
   representative crop per vehicle track ID, replacing it only if a higher-confidence
   detection appears in a subsequent frame.
5. Isolated Output Organization: Persists crops under:
   runs/vehicle_evidence/<JOB_ID>/vehicles/track_{track_id}.jpg
   and maintains a structured evidence manifest at:
   runs/vehicle_evidence/<JOB_ID>/evidence.json
6. Pipeline Resilience: Errors during image writing or clipping are logged as
   warnings and never terminate or crash the video inference pipeline.
"""
import os
import json
import shutil
import logging
from pathlib import Path
from typing import Dict, List, Tuple, Optional, Any, Union

import cv2
import numpy as np

# Resolve Project Root
PROJECT_ROOT = Path(__file__).resolve().parent.parent

logger = logging.getLogger("NETRA.VehicleCropper")
if not logger.handlers:
    handler = logging.StreamHandler()
    handler.setFormatter(logging.Formatter("[%(asctime)s] [%(levelname)s] [NETRA.VehicleCropper] %(message)s"))
    logger.addHandler(handler)
logger.setLevel(logging.INFO)


class VehicleEvidenceCropper:
    """Extracts, filters, and records high-confidence vehicle crops per track."""

    def __init__(
        self,
        job_id: str,
        output_base_dir: Union[str, Path] = "runs/vehicle_evidence",
        crop_confidence_threshold: float = 0.80,
        min_crop_size: Tuple[int, int] = (20, 20),
    ):
        self.job_id: str = job_id.strip()
        if not self.job_id:
            raise ValueError("job_id cannot be empty")

        self.output_base_dir: Path = Path(output_base_dir)
        self.crop_confidence_threshold: float = float(crop_confidence_threshold)
        self.min_crop_size: Tuple[int, int] = min_crop_size

        self.job_dir: Path = self.output_base_dir / self.job_id
        self.vehicles_dir: Path = self.job_dir / "vehicles"
        self.manifest_path: Path = self.job_dir / "evidence.json"

        # Track ID -> Best evidence record
        self.best_crops: Dict[int, Dict[str, Any]] = {}

        # Ensure directory structure exists
        try:
            self.vehicles_dir.mkdir(parents=True, exist_ok=True)
        except Exception as e:
            logger.warning(f"Could not create evidence directory {self.vehicles_dir}: {e}")

    def clip_and_validate_bbox(
        self,
        bbox: Union[Tuple[int, int, int, int], List[int]],
        frame_shape: Tuple[int, ...],
    ) -> Optional[Tuple[int, int, int, int]]:
        """
        Validates and clips bounding box coordinates to frame boundaries.
        Returns clipped (x1, y1, x2, y2) or None if invalid or below min size.
        """
        if not bbox or len(bbox) != 4 or not frame_shape or len(frame_shape) < 2:
            return None

        h_frame, w_frame = frame_shape[:2]
        if h_frame <= 0 or w_frame <= 0:
            return None

        try:
            raw_x1, raw_y1, raw_x2, raw_y2 = bbox
            x1 = round(raw_x1)
            y1 = round(raw_y1)
            x2 = round(raw_x2)
            y2 = round(raw_y2)
        except (ValueError, TypeError):
            return None

        # Rejection: inverted bounding box
        if x2 <= x1 or y2 <= y1:
            return None

        # Rejection: completely outside frame boundaries
        if x2 <= 0 or y2 <= 0 or x1 >= w_frame or y1 >= h_frame:
            return None

        # Safe boundary clamping
        cx1 = max(0, min(w_frame - 1, x1))
        cy1 = max(0, min(h_frame - 1, y1))
        cx2 = max(cx1 + 1, min(w_frame, x2))
        cy2 = max(cy1 + 1, min(h_frame, y2))

        crop_w = cx2 - cx1
        crop_h = cy2 - cy1

        # Rejection: empty or zero area
        if crop_w <= 0 or crop_h <= 0:
            return None

        # Rejection: below minimum resolution threshold
        min_w, min_h = self.min_crop_size
        if crop_w < min_w or crop_h < min_h:
            return None

        return (cx1, cy1, cx2, cy2)

    def is_crop_eligible(self, detector_confidence: float, track_id: int) -> bool:
        """
        Evaluates whether a detection meets the confidence threshold and is superior
        to any previously stored representative crop for the given track ID.
        """
        if detector_confidence is None:
            return False

        # Threshold check (0.80 default)
        if float(detector_confidence) < self.crop_confidence_threshold:
            return False

        # Duplicate check: accept only if strictly better than previous best
        if track_id in self.best_crops:
            existing_conf = self.best_crops[track_id]["detector_confidence"]
            if float(detector_confidence) <= existing_conf:
                return False

        return True

    def save_crop_image(self, crop_img: np.ndarray, track_id: int) -> Path:
        """Persists the crop numpy array to disk as a JPEG image."""
        self.vehicles_dir.mkdir(parents=True, exist_ok=True)
        crop_filename = f"track_{track_id}.jpg"
        target_path = self.vehicles_dir / crop_filename

        success = cv2.imwrite(str(target_path), crop_img)
        if not success or not target_path.exists() or target_path.stat().st_size == 0:
            raise IOError(f"cv2.imwrite failed to write image to {target_path}")

        return target_path

    def evaluate_and_save_crop(
        self,
        frame: np.ndarray,
        track_id: int,
        vehicle_class: str,
        detector_confidence: float,
        bbox: Union[Tuple[int, int, int, int], List[int]],
        frame_number: int,
        elapsed_video_seconds: Optional[float] = None,
    ) -> bool:
        """
        Evaluates, crops, and persists representative vehicle evidence.
        Guaranteed not to raise exceptions to protect pipeline continuity.
        """
        try:
            if track_id is None or track_id <= 0:
                return False

            if not self.is_crop_eligible(detector_confidence, track_id):
                return False

            if frame is None or not isinstance(frame, np.ndarray) or frame.size == 0:
                return False

            clipped_box = self.clip_and_validate_bbox(bbox, frame.shape)
            if clipped_box is None:
                return False

            x1, y1, x2, y2 = clipped_box
            crop_img = frame[y1:y2, x1:x2]
            if crop_img.size == 0:
                return False

            # Persist image
            saved_path = self.save_crop_image(crop_img, track_id)

            # Normalize crop path representation
            try:
                rel_path = str(saved_path.resolve().relative_to(PROJECT_ROOT.resolve())).replace("\\", "/")
            except Exception:
                rel_path = str(saved_path).replace("\\", "/")

            record = {
                "job_id": self.job_id,
                "track_id": track_id,
                "vehicle_class": vehicle_class,
                "detector_confidence": round(float(detector_confidence), 4),
                "frame_number": frame_number,
                "elapsed_video_seconds": (
                    round(float(elapsed_video_seconds), 3)
                    if elapsed_video_seconds is not None
                    else None
                ),
                "crop_path": rel_path,
            }

            self.best_crops[track_id] = record
            self.save_manifest()
            return True

        except Exception as e:
            logger.warning(f"Error saving vehicle crop for track {track_id} on frame {frame_number}: {e}")
            return False

    def save_manifest(self) -> Path:
        """Flushes current evidence records to evidence.json with atomic write."""
        existing_manifest: Dict[str, Any] = {}
        if self.manifest_path.exists():
            try:
                with open(self.manifest_path, "r", encoding="utf-8") as f:
                    existing_manifest = json.load(f)
            except Exception:
                existing_manifest = {}

        existing_plates = existing_manifest.get("plate_crops", [])
        records = [self.best_crops[tid] for tid in sorted(self.best_crops.keys())]
        manifest_data = {
            "job_id": self.job_id,
            "total_vehicle_crops": len(records),
            "total_plate_crops": len(existing_plates),
            "total_crops": len(records) + len(existing_plates),
            "confidence_threshold": self.crop_confidence_threshold,
            "vehicle_crops": records,
            "plate_crops": existing_plates,
            "evidence": records,
            "crops": records,
        }

        self.job_dir.mkdir(parents=True, exist_ok=True)
        temp_file = self.manifest_path.with_suffix(".tmp")
        try:
            with open(temp_file, "w", encoding="utf-8") as f:
                json.dump(manifest_data, f, indent=2)
            shutil.move(str(temp_file), str(self.manifest_path))
        except Exception as e:
            logger.warning(f"Failed to write evidence manifest to {self.manifest_path}: {e}")

        return self.manifest_path

    def update_vlm_metadata(
        self,
        track_id: int,
        vlm_description: Optional[str] = None,
        latency_ms: Optional[float] = None,
    ) -> bool:
        """Enriches an existing vehicle evidence record with Florence-2 VLM description."""
        try:
            tid = track_id
            if tid in self.best_crops:
                self.best_crops[tid]["vlm_description"] = vlm_description.strip() if vlm_description else None
                if latency_ms is not None:
                    self.best_crops[tid]["vlm_latency_ms"] = round(float(latency_ms), 2)
                self.save_manifest()
                return True
        except Exception as e:
            logger.warning(f"Failed to update VLM metadata on vehicle crop for track {track_id}: {e}")
        return False

    def get_evidence_records(self) -> List[Dict[str, Any]]:
        """Returns the list of current representative vehicle evidence records."""
        return [self.best_crops[tid] for tid in sorted(self.best_crops.keys())]

    def get_track_evidence(self, track_id: int) -> Optional[Dict[str, Any]]:
        """Returns the representative evidence record for a specific track ID, if available."""
        return self.best_crops.get(track_id)
