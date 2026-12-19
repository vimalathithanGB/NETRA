"""Automated Unit Tests for Vehicle Evidence Cropper (Checkpoint 5).

Verifies all requirements specified in Checkpoint 5:
1. Confidence 0.80 is accepted.
2. Confidence above 0.80 is accepted.
3. Confidence below 0.80 is rejected.
4. Crops use original-frame pixels.
5. Bounding boxes outside frame boundaries are clipped safely.
6. Invalid bounding boxes are rejected.
7. Different track IDs remain separate.
8. Only one best crop is retained per track.
9. Evidence metadata is correct.
10. Crop-saving errors do not crash the entire pipeline.
"""
import json
from pathlib import Path
import pytest
import numpy as np
import cv2

from tracking.vehicle_cropper import VehicleEvidenceCropper


@pytest.fixture
def cropper(tmp_path):
    """Provides a fresh VehicleEvidenceCropper rooted in an isolated temporary directory."""
    return VehicleEvidenceCropper(
        job_id="TEST_JOB_CROP",
        output_base_dir=tmp_path,
        crop_confidence_threshold=0.80,
        min_crop_size=(20, 20),
    )


def test_confidence_exactly_80_accepted(cropper):
    """1. Verify that detector confidence equal to 0.80 is accepted and saved."""
    frame = np.full((300, 300, 3), 100, dtype=np.uint8)
    success = cropper.evaluate_and_save_crop(
        frame=frame,
        track_id=1,
        vehicle_class="car",
        detector_confidence=0.80,
        bbox=(50, 50, 150, 150),
        frame_number=1,
        elapsed_video_seconds=0.033,
    )

    assert success is True
    record = cropper.get_track_evidence(1)
    assert record is not None
    assert record["detector_confidence"] == 0.80
    assert record["track_id"] == 1
    assert record["vehicle_class"] == "car"

    # Verify image exists on disk
    img_path = cropper.vehicles_dir / "track_1.jpg"
    assert img_path.exists()
    assert img_path.stat().st_size > 0


def test_confidence_above_80_accepted(cropper):
    """2. Verify that detector confidence strictly above 0.80 is accepted."""
    frame = np.full((300, 300, 3), 150, dtype=np.uint8)
    success = cropper.evaluate_and_save_crop(
        frame=frame,
        track_id=2,
        vehicle_class="bus",
        detector_confidence=0.925,
        bbox=(40, 40, 200, 200),
        frame_number=10,
        elapsed_video_seconds=0.333,
    )

    assert success is True
    record = cropper.get_track_evidence(2)
    assert record is not None
    assert record["detector_confidence"] == 0.925
    assert (cropper.vehicles_dir / "track_2.jpg").exists()


def test_confidence_below_80_rejected(cropper):
    """3. Verify that detector confidence below 0.80 is rejected."""
    frame = np.full((300, 300, 3), 200, dtype=np.uint8)

    # 0.79 -> Rejected
    res1 = cropper.evaluate_and_save_crop(
        frame=frame,
        track_id=3,
        vehicle_class="motorcycle",
        detector_confidence=0.799,
        bbox=(50, 50, 120, 120),
        frame_number=5,
    )
    assert res1 is False

    # 0.50 -> Rejected
    res2 = cropper.evaluate_and_save_crop(
        frame=frame,
        track_id=4,
        vehicle_class="truck",
        detector_confidence=0.50,
        bbox=(50, 50, 150, 150),
        frame_number=6,
    )
    assert res2 is False

    # Confirm nothing was saved
    assert len(cropper.best_crops) == 0
    saved_images = list(cropper.vehicles_dir.glob("*.jpg"))
    assert len(saved_images) == 0


def test_crops_use_original_frame_pixels(cropper):
    """4. Verify that cropped images contain the exact pixel values from the raw unannotated frame."""
    frame = np.zeros((400, 400, 3), dtype=np.uint8)
    # Paint a unique test pattern in the crop region [100:200, 100:200]
    test_bgr = (45, 120, 230)
    frame[100:200, 100:200] = test_bgr

    success = cropper.evaluate_and_save_crop(
        frame=frame,
        track_id=5,
        vehicle_class="sedan",
        detector_confidence=0.88,
        bbox=(100, 100, 200, 200),
        frame_number=12,
    )
    assert success is True

    # Read back image from disk
    crop_file = cropper.vehicles_dir / "track_5.jpg"
    assert crop_file.exists()
    crop_loaded = cv2.imread(str(crop_file))
    assert crop_loaded is not None
    assert crop_loaded.shape == (100, 100, 3)
    # Validate pixel values (allowing small JPEG compression delta <= 2)
    diff = np.abs(crop_loaded.astype(int) - np.array(test_bgr, dtype=int))
    assert np.max(diff) <= 3, f"Pixel difference too high: {np.max(diff)}"


def test_bounding_boxes_outside_boundaries_clipped_safely(cropper):
    """5. Verify that bounding boxes extending outside frame boundaries are clipped safely."""
    # Frame is 200x200
    frame = np.full((200, 200, 3), 180, dtype=np.uint8)

    # Box extends outside in all directions: [-30, -20, 250, 280]
    clipped = cropper.clip_and_validate_bbox((-30, -20, 250, 280), frame.shape)
    assert clipped == (0, 0, 200, 200)

    # Partial out of bounds: [150, 150, 250, 250] -> should clip to [150, 150, 200, 200] (50x50)
    clipped_partial = cropper.clip_and_validate_bbox((150, 150, 250, 250), frame.shape)
    assert clipped_partial == (150, 150, 200, 200)

    success = cropper.evaluate_and_save_crop(
        frame=frame,
        track_id=6,
        vehicle_class="van",
        detector_confidence=0.86,
        bbox=(150, 150, 250, 250),
        frame_number=20,
    )
    assert success is True
    crop_img = cv2.imread(str(cropper.vehicles_dir / "track_6.jpg"))
    assert crop_img.shape == (50, 50, 3)


def test_invalid_bounding_boxes_rejected(cropper):
    """6. Verify that inverted, zero-area, tiny, and out-of-frame bounding boxes are rejected."""
    frame = np.zeros((200, 200, 3), dtype=np.uint8)

    # Inverted box (x1 > x2)
    assert cropper.clip_and_validate_bbox((150, 50, 50, 150), frame.shape) is None

    # Inverted box (y1 > y2)
    assert cropper.clip_and_validate_bbox((50, 150, 150, 50), frame.shape) is None

    # Zero-area box (x1 == x2)
    assert cropper.clip_and_validate_bbox((50, 50, 50, 150), frame.shape) is None

    # Zero-area box (y1 == y2)
    assert cropper.clip_and_validate_bbox((50, 50, 150, 50), frame.shape) is None

    # Completely outside frame (x1, y1 >= 200)
    assert cropper.clip_and_validate_bbox((300, 300, 400, 400), frame.shape) is None

    # Completely outside frame (x2, y2 <= 0)
    assert cropper.clip_and_validate_bbox((-100, -100, -10, -10), frame.shape) is None

    # Too small (< 20x20)
    assert cropper.clip_and_validate_bbox((50, 50, 65, 65), frame.shape) is None  # 15x15

    # Should not save any crop
    res = cropper.evaluate_and_save_crop(
        frame=frame,
        track_id=7,
        vehicle_class="car",
        detector_confidence=0.95,
        bbox=(150, 50, 50, 150),
        frame_number=1,
    )
    assert res is False


def test_different_track_ids_remain_separate(cropper):
    """7. Verify that different vehicle track IDs retain separate distinct crops and metadata."""
    frame = np.full((300, 300, 3), 80, dtype=np.uint8)

    cropper.evaluate_and_save_crop(
        frame=frame,
        track_id=101,
        vehicle_class="car",
        detector_confidence=0.88,
        bbox=(20, 20, 100, 100),
        frame_number=1,
    )
    cropper.evaluate_and_save_crop(
        frame=frame,
        track_id=102,
        vehicle_class="bus",
        detector_confidence=0.91,
        bbox=(120, 120, 250, 250),
        frame_number=2,
    )

    assert len(cropper.best_crops) == 2
    assert (cropper.vehicles_dir / "track_101.jpg").exists()
    assert (cropper.vehicles_dir / "track_102.jpg").exists()
    assert cropper.get_track_evidence(101)["vehicle_class"] == "car"
    assert cropper.get_track_evidence(102)["vehicle_class"] == "bus"


def test_only_one_best_crop_retained_per_track(cropper):
    """8. Verify that only the single highest-confidence representative crop is retained per track."""
    frame_blue = np.zeros((200, 200, 3), dtype=np.uint8)
    frame_blue[:, :] = (255, 0, 0)  # Blue

    frame_green = np.zeros((200, 200, 3), dtype=np.uint8)
    frame_green[:, :] = (0, 255, 0)  # Green

    frame_red = np.zeros((200, 200, 3), dtype=np.uint8)
    frame_red[:, :] = (0, 0, 255)  # Red

    # Frame 10: initial qualifying crop (conf=0.82) -> Blue
    cropper.evaluate_and_save_crop(
        frame=frame_blue,
        track_id=201,
        vehicle_class="car",
        detector_confidence=0.82,
        bbox=(30, 30, 120, 120),
        frame_number=10,
        elapsed_video_seconds=0.33,
    )
    assert cropper.best_crops[201]["detector_confidence"] == 0.82
    assert cropper.best_crops[201]["frame_number"] == 10

    # Frame 20: lower confidence detection (conf=0.81) -> Green -> Ignored
    cropper.evaluate_and_save_crop(
        frame=frame_green,
        track_id=201,
        vehicle_class="car",
        detector_confidence=0.81,
        bbox=(30, 30, 120, 120),
        frame_number=20,
        elapsed_video_seconds=0.66,
    )
    assert cropper.best_crops[201]["detector_confidence"] == 0.82
    assert cropper.best_crops[201]["frame_number"] == 10

    # Frame 30: superior high confidence detection (conf=0.94) -> Red -> Replaces previous!
    cropper.evaluate_and_save_crop(
        frame=frame_red,
        track_id=201,
        vehicle_class="car",
        detector_confidence=0.94,
        bbox=(30, 30, 120, 120),
        frame_number=30,
        elapsed_video_seconds=1.00,
    )
    assert cropper.best_crops[201]["detector_confidence"] == 0.94
    assert cropper.best_crops[201]["frame_number"] == 30

    # Frame 40: slightly lower detection (conf=0.89) -> Ignored
    cropper.evaluate_and_save_crop(
        frame=frame_green,
        track_id=201,
        vehicle_class="car",
        detector_confidence=0.89,
        bbox=(30, 30, 120, 120),
        frame_number=40,
        elapsed_video_seconds=1.33,
    )
    assert cropper.best_crops[201]["detector_confidence"] == 0.94
    assert cropper.best_crops[201]["frame_number"] == 30

    # Verify only ONE image file exists for track 201
    images = list(cropper.vehicles_dir.glob("track_201.jpg"))
    assert len(images) == 1

    # Verify the image content is indeed the superior Red crop from frame 30
    loaded = cv2.imread(str(images[0]))
    assert loaded[10, 10, 2] > 200  # High Red channel
    assert loaded[10, 10, 0] < 50   # Low Blue channel


def test_evidence_metadata_is_correct(cropper):
    """9. Verify evidence.json accurately captures all required metadata fields."""
    frame = np.full((300, 300, 3), 120, dtype=np.uint8)
    cropper.evaluate_and_save_crop(
        frame=frame,
        track_id=99,
        vehicle_class="auto_rickshaw",
        detector_confidence=0.8842,
        bbox=(25, 25, 125, 125),
        frame_number=150,
        elapsed_video_seconds=5.0,
    )

    manifest_file = cropper.manifest_path
    assert manifest_file.exists()

    with open(manifest_file, "r", encoding="utf-8") as f:
        data = json.load(f)

    assert data["job_id"] == "TEST_JOB_CROP"
    assert data["total_crops"] == 1
    assert data["confidence_threshold"] == 0.80

    evidence_list = data["evidence"]
    assert len(evidence_list) == 1
    item = evidence_list[0]

    assert item["job_id"] == "TEST_JOB_CROP"
    assert item["track_id"] == 99
    assert item["vehicle_class"] == "auto_rickshaw"
    assert item["detector_confidence"] == 0.8842
    assert item["frame_number"] == 150
    assert item["elapsed_video_seconds"] == 5.0
    assert "crop_path" in item
    assert "track_99.jpg" in item["crop_path"]


def test_crop_saving_errors_do_not_crash_pipeline(cropper, monkeypatch):
    """10. Verify that file I/O or clipping errors are caught gracefully and do not crash."""
    frame = np.full((200, 200, 3), 100, dtype=np.uint8)

    # Monkeypatch cv2.imwrite to simulate a disk failure
    def mock_imwrite_failure(*args, **kwargs):
        raise IOError("Simulated disk write permission error")

    monkeypatch.setattr(cv2, "imwrite", mock_imwrite_failure)

    # Method should catch exception and return False without raising
    result = cropper.evaluate_and_save_crop(
        frame=frame,
        track_id=301,
        vehicle_class="car",
        detector_confidence=0.89,
        bbox=(30, 30, 100, 100),
        frame_number=1,
    )
    assert result is False
    assert 301 not in cropper.best_crops


def test_unified_pipeline_cropper_configuration(tmp_path):
    """11. Verify that UnifiedVehiclePipeline initializes with separate crop threshold."""
    from tracking.unified_vehicle_pipeline import UnifiedVehiclePipeline
    import unittest.mock as mock

    with mock.patch("tracking.unified_vehicle_pipeline.YOLO"), \
         mock.patch("tracking.unified_vehicle_pipeline.VehicleReIDExtractor"), \
         mock.patch("tracking.unified_vehicle_pipeline.LicensePlateOCR"):
        pipeline = UnifiedVehiclePipeline(
            vehicle_conf=0.40,
            crop_confidence_threshold=0.80,
            enable_vehicle_crops=True,
            job_id="TEST_PIPELINE_JOB",
            evidence_base_dir=tmp_path,
        )
        assert pipeline.vehicle_conf == 0.40
        assert pipeline.crop_confidence_threshold == 0.80
        assert pipeline.cropper is not None
        assert pipeline.cropper.job_id == "TEST_PIPELINE_JOB"
        assert pipeline.cropper.crop_confidence_threshold == 0.80

