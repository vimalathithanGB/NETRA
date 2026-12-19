"""NETRA — License Plate Evidence Cropper Component.

Module: tracking/plate_cropper.py
Project: SIH 2026 NETRA (Networked Engine for Traffic Recognition & Analytics)

Extracts and persists representative, high-confidence license plate crops from raw,
unannotated video frames for visual evidence and downstream processing.

Key Behaviors & Constraints:
1. Configurable Confidence Gating: Saves crops when PLATE DETECTOR confidence >= crop_confidence_threshold
   (default 0.50, calibrated for surveillance plate detection distributions).
   Evaluated independently from OCR confidence and independently from vehicle confidence.
2. Unannotated Source: Crops exclusively from original, unannotated video frames.
3. Coordinate Boundary Clipping: Clamps and validates bounding boxes against
   original frame boundaries; rejects zero-area, inverted, or excessively small boxes.
4. Reliable Association: Records the associated vehicle track ID if reliably matched;
   explicitly records None for unassociated plates. Never fabricates track associations.
5. Non-Destructive Duplicate Prevention: Retains the single best (highest plate detector
   confidence) representative crop per associated vehicle track and plate candidate.
6. Isolated Output Organization: Persists crops under:
   runs/vehicle_evidence/<JOB_ID>/number_plates/plate_track_{track_id}.jpg
   and updates the structured evidence manifest at:
   runs/vehicle_evidence/<JOB_ID>/evidence.json
   preserving all existing vehicle crops without destruction.
7. Pipeline Resilience: Errors during image writing or clipping are logged as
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

logger = logging.getLogger("NETRA.PlateCropper")
if not logger.handlers:
    handler = logging.StreamHandler()
    handler.setFormatter(logging.Formatter("[%(asctime)s] [%(levelname)s] [NETRA.PlateCropper] %(message)s"))
    logger.addHandler(handler)
logger.setLevel(logging.INFO)


class PlateEvidenceCropper:
    """Extracts, filters, and records high-confidence number plate crops."""

    def __init__(
        self,
        job_id: str,
        output_base_dir: Union[str, Path] = "runs/vehicle_evidence",
        crop_confidence_threshold: float = 0.50,
        min_crop_size: Tuple[int, int] = (15, 8),
    ):
        self.job_id: str = job_id.strip()
        if not self.job_id:
            raise ValueError("job_id cannot be empty")

        self.output_base_dir: Path = Path(output_base_dir)
        self.crop_confidence_threshold: float = float(crop_confidence_threshold)
        self.min_crop_size: Tuple[int, int] = min_crop_size

        self.job_dir: Path = self.output_base_dir / self.job_id
        self.plates_dir: Path = self.job_dir / "number_plates"
        self.manifest_path: Path = self.job_dir / "evidence.json"

        # Candidate Key -> Best plate evidence record
        # For associated plates: key is f"track_{track_id}"
        # For unassociated plates: key is f"unassociated_{counter}"
        self.best_crops: Dict[str, Dict[str, Any]] = {}
        self._unassociated_count: int = 0

        # Calibration & Audit Statistics
        self.stats: Dict[str, int] = {
            "detections_evaluated": 0,
            "crops_saved": 0,
            "rejected_by_confidence": 0,
            "rejected_by_duplicate": 0,
            "rejected_by_geometry": 0,
            "rejected_by_image_quality": 0,
        }

        # Ensure directory structure exists
        try:
            self.plates_dir.mkdir(parents=True, exist_ok=True)
        except Exception as e:
            logger.warning(f"Could not create plate evidence directory {self.plates_dir}: {e}")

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

    def is_crop_eligible(self, plate_detector_confidence: float, candidate_key: str) -> bool:
        """
        Evaluates whether a plate detection meets the confidence threshold (default 0.50)
        and is superior in plate detector confidence to any previously stored crop.
        """
        if plate_detector_confidence is None:
            return False

        # Threshold check: compared against plate detector confidence, not OCR
        if float(plate_detector_confidence) < self.crop_confidence_threshold:
            return False

        # Duplicate check: accept only if strictly better than previous best
        if candidate_key in self.best_crops:
            existing_conf = self.best_crops[candidate_key]["plate_detector_confidence"]
            if float(plate_detector_confidence) <= existing_conf:
                return False

        return True

    def save_crop_image(self, crop_img: np.ndarray, filename: str) -> Path:
        """Persists the crop numpy array to disk as a JPEG image."""
        self.plates_dir.mkdir(parents=True, exist_ok=True)
        target_path = self.plates_dir / filename

        success = cv2.imwrite(str(target_path), crop_img)
        if not success or not target_path.exists() or target_path.stat().st_size == 0:
            raise IOError(f"cv2.imwrite failed to write plate crop to {target_path}")

        return target_path

    def evaluate_and_save_crop(
        self,
        frame: np.ndarray,
        plate_bbox: Union[Tuple[int, int, int, int], List[int]],
        plate_detector_confidence: float,
        frame_number: int,
        associated_track_id: Optional[int] = None,
        ocr_text: Optional[str] = None,
        ocr_confidence: Optional[float] = None,
        elapsed_video_seconds: Optional[float] = None,
    ) -> bool:
        """
        Evaluates, crops, and persists representative number plate evidence.
        Guaranteed not to raise exceptions to protect pipeline continuity.
        """
        try:
            self.stats["detections_evaluated"] += 1

            # Determine candidate key for duplicate prevention
            if associated_track_id is not None and associated_track_id > 0:
                candidate_key = f"track_{associated_track_id}"
                filename = f"plate_track_{associated_track_id}.jpg"
                clean_track_id = associated_track_id
            else:
                self._unassociated_count += 1
                candidate_key = f"unassociated_{self._unassociated_count}"
                filename = f"plate_unassociated_{self._unassociated_count}.jpg"
                clean_track_id = None

            # Confidence check
            if plate_detector_confidence is None or float(plate_detector_confidence) < self.crop_confidence_threshold:
                self.stats["rejected_by_confidence"] += 1
                return False

            # Duplicate check
            if candidate_key in self.best_crops:
                existing_conf = self.best_crops[candidate_key]["plate_detector_confidence"]
                if float(plate_detector_confidence) <= existing_conf:
                    self.stats["rejected_by_duplicate"] += 1
                    return False

            # Image validity
            if frame is None or not isinstance(frame, np.ndarray) or frame.size == 0:
                self.stats["rejected_by_image_quality"] += 1
                return False

            # Geometry check
            clipped_box = self.clip_and_validate_bbox(plate_bbox, frame.shape)
            if clipped_box is None:
                self.stats["rejected_by_geometry"] += 1
                return False

            x1, y1, x2, y2 = clipped_box
            crop_img = frame[y1:y2, x1:x2]
            if crop_img.size == 0:
                self.stats["rejected_by_geometry"] += 1
                return False

            # Persist image
            saved_path = self.save_crop_image(crop_img, filename)

            # Normalize crop path representation
            try:
                rel_path = str(saved_path.resolve().relative_to(PROJECT_ROOT.resolve())).replace("\\", "/")
            except Exception:
                rel_path = str(saved_path).replace("\\", "/")

            clean_ocr_conf = (
                round(float(ocr_confidence), 4)
                if ocr_confidence is not None
                else None
            )

            record = {
                "job_id": self.job_id,
                "track_id": clean_track_id,
                "associated_track_id": clean_track_id,
                "plate_detector_confidence": round(float(plate_detector_confidence), 4),
                "frame_number": frame_number,
                "elapsed_video_seconds": (
                    round(float(elapsed_video_seconds), 3)
                    if elapsed_video_seconds is not None
                    else None
                ),
                "plate_crop_path": rel_path,
                "crop_path": rel_path,
                "ocr_text": ocr_text.strip() if ocr_text else None,
                "ocr_confidence": clean_ocr_conf,
            }

            self.best_crops[candidate_key] = record
            self.stats["crops_saved"] += 1
            self.save_manifest()
            return True

        except Exception as e:
            logger.warning(f"Error saving plate crop for track {associated_track_id} on frame {frame_number}: {e}")
            return False

    def update_plate_ocr_metadata(
        self,
        associated_track_id: int,
        ocr_text: str,
        ocr_confidence: float,
    ) -> bool:
        """
        Updates OCR text and confidence on an existing plate evidence record
        when OCR finishes downstream or refines an existing crop.
        """
        try:
            key = f"track_{associated_track_id}"
            if key in self.best_crops:
                self.best_crops[key]["ocr_text"] = ocr_text.strip() if ocr_text else None
                self.best_crops[key]["ocr_confidence"] = (
                    round(float(ocr_confidence), 4)
                    if ocr_confidence is not None
                    else None
                )
                self.save_manifest()
                return True
        except Exception as e:
            logger.warning(f"Failed to update OCR metadata on plate crop for track {associated_track_id}: {e}")
        return False

    def update_vlm_metadata(
        self,
        candidate_key: str,
        vlm_description: Optional[str] = None,
        latency_ms: Optional[float] = None,
    ) -> bool:
        """Enriches an existing plate evidence record with Florence-2 VLM description."""
        try:
            if candidate_key in self.best_crops:
                self.best_crops[candidate_key]["vlm_description"] = vlm_description.strip() if vlm_description else None
                if latency_ms is not None:
                    self.best_crops[candidate_key]["vlm_latency_ms"] = round(float(latency_ms), 2)
                self.save_manifest()
                return True
        except Exception as e:
            logger.warning(f"Failed to update VLM metadata on plate crop for candidate {candidate_key}: {e}")
        return False

    def save_manifest(self) -> Path:
        """
        Flushes plate evidence records to evidence.json, preserving any existing
        vehicle crops without destruction.
        """
        self.job_dir.mkdir(parents=True, exist_ok=True)

        existing_manifest: Dict[str, Any] = {}
        if self.manifest_path.exists():
            try:
                with open(self.manifest_path, "r", encoding="utf-8") as f:
                    existing_manifest = json.load(f)
            except Exception:
                existing_manifest = {}

        # Preserve existing vehicle crops
        vehicle_crops = (
            existing_manifest.get("vehicle_crops")
            or existing_manifest.get("evidence")
            or []
        )

        plate_records = [self.best_crops[k] for k in sorted(self.best_crops.keys())]

        manifest_data = {
            "job_id": self.job_id,
            "total_vehicle_crops": len(vehicle_crops),
            "total_plate_crops": len(plate_records),
            "total_crops": len(vehicle_crops) + len(plate_records),
            "plate_confidence_threshold": self.crop_confidence_threshold,
            "stats": dict(self.stats),
            "vehicle_crops": vehicle_crops,
            "plate_crops": plate_records,
            # Backwards-compatibility aliases
            "evidence": vehicle_crops,
            "crops": vehicle_crops,
        }

        temp_file = self.manifest_path.with_suffix(".tmp")
        try:
            with open(temp_file, "w", encoding="utf-8") as f:
                json.dump(manifest_data, f, indent=2)
            shutil.move(str(temp_file), str(self.manifest_path))
        except Exception as e:
            logger.warning(f"Failed to write evidence manifest to {self.manifest_path}: {e}")

        return self.manifest_path

    def get_plate_evidence_records(self) -> List[Dict[str, Any]]:
        """Returns the list of current representative plate evidence records."""
        return [self.best_crops[k] for k in sorted(self.best_crops.keys())]

    def get_track_plate_evidence(self, track_id: int) -> Optional[Dict[str, Any]]:
        """Returns the representative plate evidence record for a specific track ID, if available."""
        return self.best_crops.get(f"track_{track_id}")
