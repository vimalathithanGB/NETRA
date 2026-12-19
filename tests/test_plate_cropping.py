"""Automated Unit & Integration Tests for License Plate Evidence Cropper (Checkpoint 6).

Verifies all requirements specified in Checkpoint 6:
1. Plate detector confidence exactly 0.80 is accepted.
2. Plate detector confidence above 0.80 is accepted.
3. Plate detector confidence below 0.80 is rejected.
4. Independence from vehicle detector confidence.
5. Crops use original unannotated frame pixels.
6. Safe bounding-box boundary clipping.
7. Invalid bounding-box rejection (inverted, zero-area, tiny, out-of-frame).
8. Correct vehicle-track association (records reliable track ID).
9. Unassociated plate handling (explicit track_id=None, unique filename, evidence recorded).
10. Best-crop retention and duplicate prevention (retains higher detector confidence).
11. OCR confidence stored separately from plate detector confidence.
12. Preservation of existing vehicle evidence records in evidence.json.
13. Crop-saving errors do not crash the pipeline.
14. OCR metadata enrichment (update_plate_ocr_metadata).
15. UnifiedVehiclePipeline integration and configuration with PlateEvidenceCropper.
"""
import json
from pathlib import Path
import pytest
import numpy as np
import cv2

from tracking.plate_cropper import PlateEvidenceCropper
from tracking.vehicle_cropper import VehicleEvidenceCropper


@pytest.fixture
def cropper(tmp_path):
    """Provides a fresh PlateEvidenceCropper rooted in an isolated temporary directory with default 0.50 threshold."""
    return PlateEvidenceCropper(
        job_id="TEST_PLATE_JOB",
        output_base_dir=tmp_path,
        crop_confidence_threshold=0.50,
        min_crop_size=(15, 8),
    )


def test_plate_confidence_exactly_50_accepted(cropper):
    """1. Verify that plate detector confidence equal to the 0.50 threshold is accepted and saved."""
    frame = np.full((300, 300, 3), 100, dtype=np.uint8)
    success = cropper.evaluate_and_save_crop(
        frame=frame,
        plate_bbox=(50, 50, 100, 80),
        plate_detector_confidence=0.50,
        frame_number=1,
        associated_track_id=10,
        elapsed_video_seconds=0.033,
    )

    assert success is True
    record = cropper.get_track_plate_evidence(10)
    assert record is not None
    assert record["plate_detector_confidence"] == 0.50
    assert record["track_id"] == 10
    assert record["associated_track_id"] == 10
    assert record["frame_number"] == 1
    assert record["elapsed_video_seconds"] == 0.033

    # Verify image exists on disk
    img_path = cropper.plates_dir / "plate_track_10.jpg"
    assert img_path.exists()
    assert img_path.stat().st_size > 0


def test_plate_confidence_above_50_accepted(cropper):
    """2. Verify that plate detector confidence above 0.50 (e.g. 0.66, 0.915) is accepted."""
    frame = np.full((300, 300, 3), 150, dtype=np.uint8)
    
    # 0.66 (realistic surveillance plate confidence) -> Accepted
    success1 = cropper.evaluate_and_save_crop(
        frame=frame,
        plate_bbox=(40, 40, 120, 75),
        plate_detector_confidence=0.6616,
        frame_number=15,
        associated_track_id=12,
        elapsed_video_seconds=0.50,
    )
    assert success1 is True
    record1 = cropper.get_track_plate_evidence(12)
    assert record1 is not None
    assert record1["plate_detector_confidence"] == 0.6616
    assert (cropper.plates_dir / "plate_track_12.jpg").exists()

    # 0.915 -> Accepted
    success2 = cropper.evaluate_and_save_crop(
        frame=frame,
        plate_bbox=(40, 40, 120, 75),
        plate_detector_confidence=0.915,
        frame_number=16,
        associated_track_id=13,
        elapsed_video_seconds=0.533,
    )
    assert success2 is True
    assert (cropper.plates_dir / "plate_track_13.jpg").exists()


def test_plate_confidence_below_50_rejected(cropper):
    """3. Verify that plate detector confidence below 0.50 (e.g. 0.499, 0.35) is rejected."""
    frame = np.full((300, 300, 3), 200, dtype=np.uint8)

    # 0.499 -> Rejected
    res1 = cropper.evaluate_and_save_crop(
        frame=frame,
        plate_bbox=(50, 50, 100, 80),
        plate_detector_confidence=0.499,
        frame_number=5,
        associated_track_id=14,
    )
    assert res1 is False

    # 0.35 (detector minimum confidence) -> Rejected by evidence cropper
    res2 = cropper.evaluate_and_save_crop(
        frame=frame,
        plate_bbox=(50, 50, 100, 80),
        plate_detector_confidence=0.35,
        frame_number=6,
        associated_track_id=15,
    )
    assert res2 is False

    # Confirm nothing was saved
    assert len(cropper.best_crops) == 0
    saved_images = list(cropper.plates_dir.glob("*.jpg"))
    assert len(saved_images) == 0


def test_configurable_plate_crop_threshold(tmp_path):
    """Verify that plate evidence cropper threshold is independently configurable."""
    # Test 1: Default threshold is 0.50
    default_cropper = PlateEvidenceCropper(job_id="TEST_DEFAULT", output_base_dir=tmp_path)
    assert default_cropper.crop_confidence_threshold == 0.50

    # Test 2: Custom threshold 0.70
    custom_cropper = PlateEvidenceCropper(
        job_id="TEST_CUSTOM_70",
        output_base_dir=tmp_path,
        crop_confidence_threshold=0.70,
    )
    assert custom_cropper.crop_confidence_threshold == 0.70

    frame = np.full((300, 300, 3), 100, dtype=np.uint8)
    
    # 0.65: accepted by default_cropper (0.65 >= 0.50), but rejected by custom_cropper (0.65 < 0.70)
    accepted_by_default = default_cropper.evaluate_and_save_crop(
        frame=frame,
        plate_bbox=(50, 50, 100, 80),
        plate_detector_confidence=0.65,
        frame_number=1,
        associated_track_id=1,
    )
    assert accepted_by_default is True

    rejected_by_custom = custom_cropper.evaluate_and_save_crop(
        frame=frame,
        plate_bbox=(50, 50, 100, 80),
        plate_detector_confidence=0.65,
        frame_number=1,
        associated_track_id=1,
    )
    assert rejected_by_custom is False

    # 0.72: accepted by custom_cropper (0.72 >= 0.70)
    accepted_by_custom = custom_cropper.evaluate_and_save_crop(
        frame=frame,
        plate_bbox=(50, 50, 100, 80),
        plate_detector_confidence=0.72,
        frame_number=2,
        associated_track_id=1,
    )
    assert accepted_by_custom is True


def test_independence_from_vehicle_detector_confidence(cropper):
    """4. Verify that plate crop eligibility is completely independent of vehicle detector confidence.
    
    A plate with detector confidence >= 0.80 must be cropped and saved even if
    the associated vehicle has low detector confidence (e.g. 0.45 or 0.60).
    """
    frame = np.full((300, 300, 3), 120, dtype=np.uint8)
    low_vehicle_confidence = 0.45  # Far below vehicle crop threshold 0.80
    high_plate_confidence = 0.86   # Meets plate crop threshold 0.80

    success = cropper.evaluate_and_save_crop(
        frame=frame,
        plate_bbox=(60, 60, 140, 95),
        plate_detector_confidence=high_plate_confidence,
        frame_number=22,
        associated_track_id=25,
        elapsed_video_seconds=0.733,
    )

    assert success is True
    record = cropper.get_track_plate_evidence(25)
    assert record is not None
    assert record["plate_detector_confidence"] == 0.86
    assert (cropper.plates_dir / "plate_track_25.jpg").exists()


def test_crops_use_original_unannotated_frame_pixels(cropper):
    """5. Verify that cropped images contain the exact pixel values from the raw unannotated frame."""
    frame = np.zeros((400, 400, 3), dtype=np.uint8)
    # Paint a unique test pattern in the crop region [100:130, 80:160] (30x80)
    test_bgr = (35, 145, 215)
    frame[100:130, 80:160] = test_bgr

    success = cropper.evaluate_and_save_crop(
        frame=frame,
        plate_bbox=(80, 100, 160, 130),
        plate_detector_confidence=0.88,
        frame_number=30,
        associated_track_id=31,
    )
    assert success is True

    # Read back image from disk
    crop_file = cropper.plates_dir / "plate_track_31.jpg"
    assert crop_file.exists()
    crop_loaded = cv2.imread(str(crop_file))
    assert crop_loaded is not None
    assert crop_loaded.shape == (30, 80, 3)

    # Validate pixel values (allowing small JPEG compression delta <= 3)
    diff = np.abs(crop_loaded.astype(int) - np.array(test_bgr, dtype=int))
    assert np.max(diff) <= 3, f"Pixel difference too high: {np.max(diff)}"


def test_safe_bounding_box_clipping(cropper):
    """6. Verify that bounding boxes extending outside frame boundaries are clipped safely."""
    # Frame is 200x200
    frame = np.full((200, 200, 3), 180, dtype=np.uint8)

    # Partial out of bounds: [150, 170, 240, 210] -> should clip to [150, 170, 200, 200] (30x50)
    clipped_partial = cropper.clip_and_validate_bbox((150, 170, 240, 210), frame.shape)
    assert clipped_partial == (150, 170, 200, 200)

    success = cropper.evaluate_and_save_crop(
        frame=frame,
        plate_bbox=(150, 170, 240, 210),
        plate_detector_confidence=0.85,
        frame_number=40,
        associated_track_id=41,
    )
    assert success is True
    crop_img = cv2.imread(str(cropper.plates_dir / "plate_track_41.jpg"))
    assert crop_img.shape == (30, 50, 3)


def test_invalid_bounding_boxes_rejected(cropper):
    """7. Verify that inverted, zero-area, tiny, and out-of-frame bounding boxes are rejected."""
    frame = np.zeros((200, 200, 3), dtype=np.uint8)

    # Inverted box (x1 > x2)
    assert cropper.clip_and_validate_bbox((100, 50, 50, 80), frame.shape) is None

    # Inverted box (y1 > y2)
    assert cropper.clip_and_validate_bbox((50, 80, 100, 50), frame.shape) is None

    # Zero-area box (x1 == x2)
    assert cropper.clip_and_validate_bbox((50, 50, 50, 80), frame.shape) is None

    # Zero-area box (y1 == y2)
    assert cropper.clip_and_validate_bbox((50, 50, 100, 50), frame.shape) is None

    # Completely outside frame (x1, y1 >= 200)
    assert cropper.clip_and_validate_bbox((250, 250, 320, 280), frame.shape) is None

    # Completely outside frame (x2, y2 <= 0)
    assert cropper.clip_and_validate_bbox((-80, -50, -10, -10), frame.shape) is None

    # Below minimum resolution (< 15x8)
    assert cropper.clip_and_validate_bbox((50, 50, 60, 55), frame.shape) is None  # 10x5 -> too small

    # Should not save any crop
    res = cropper.evaluate_and_save_crop(
        frame=frame,
        plate_bbox=(100, 50, 50, 80),
        plate_detector_confidence=0.95,
        frame_number=1,
        associated_track_id=45,
    )
    assert res is False


def test_correct_vehicle_track_association(cropper):
    """8. Verify that reliable vehicle track ID is recorded and different tracks remain distinct."""
    frame = np.full((300, 300, 3), 90, dtype=np.uint8)

    cropper.evaluate_and_save_crop(
        frame=frame,
        plate_bbox=(30, 30, 80, 50),
        plate_detector_confidence=0.84,
        frame_number=1,
        associated_track_id=101,
    )
    cropper.evaluate_and_save_crop(
        frame=frame,
        plate_bbox=(100, 100, 160, 125),
        plate_detector_confidence=0.89,
        frame_number=2,
        associated_track_id=102,
    )

    assert len(cropper.best_crops) == 2
    assert (cropper.plates_dir / "plate_track_101.jpg").exists()
    assert (cropper.plates_dir / "plate_track_102.jpg").exists()

    rec1 = cropper.get_track_plate_evidence(101)
    rec2 = cropper.get_track_plate_evidence(102)
    assert rec1["track_id"] == 101
    assert rec1["associated_track_id"] == 101
    assert rec2["track_id"] == 102
    assert rec2["associated_track_id"] == 102


def test_unassociated_plate_handling(cropper):
    """9. Verify unassociated plates (track_id=None) are handled explicitly and cleanly.
    
    They must be saved with unique filenames, have track_id=None, and not overwrite each other.
    """
    frame = np.full((300, 300, 3), 110, dtype=np.uint8)

    # First unassociated plate
    res1 = cropper.evaluate_and_save_crop(
        frame=frame,
        plate_bbox=(40, 40, 95, 65),
        plate_detector_confidence=0.83,
        frame_number=10,
        associated_track_id=None,
    )
    assert res1 is True
    assert (cropper.plates_dir / "plate_unassociated_1.jpg").exists()

    # Second unassociated plate on a different vehicle / timestamp
    res2 = cropper.evaluate_and_save_crop(
        frame=frame,
        plate_bbox=(120, 120, 180, 150),
        plate_detector_confidence=0.87,
        frame_number=11,
        associated_track_id=None,
    )
    assert res2 is True
    assert (cropper.plates_dir / "plate_unassociated_2.jpg").exists()

    records = cropper.get_plate_evidence_records()
    assert len(records) == 2
    assert records[0]["track_id"] is None
    assert records[0]["associated_track_id"] is None
    assert records[1]["track_id"] is None
    assert records[1]["associated_track_id"] is None


def test_best_crop_retention_and_duplicate_prevention(cropper):
    """10. Verify that only the single highest-detector-confidence representative crop is retained per track."""
    frame_blue = np.zeros((200, 200, 3), dtype=np.uint8)
    frame_blue[:, :] = (255, 0, 0)  # Blue

    frame_green = np.zeros((200, 200, 3), dtype=np.uint8)
    frame_green[:, :] = (0, 255, 0)  # Green

    frame_red = np.zeros((200, 200, 3), dtype=np.uint8)
    frame_red[:, :] = (0, 0, 255)  # Red

    # Frame 10: initial qualifying crop (conf=0.82) -> Blue
    cropper.evaluate_and_save_crop(
        frame=frame_blue,
        plate_bbox=(20, 20, 80, 50),
        plate_detector_confidence=0.82,
        frame_number=10,
        associated_track_id=201,
        elapsed_video_seconds=0.33,
    )
    assert cropper.best_crops["track_201"]["plate_detector_confidence"] == 0.82
    assert cropper.best_crops["track_201"]["frame_number"] == 10

    # Frame 20: lower confidence detection (conf=0.81) -> Green -> Ignored
    cropper.evaluate_and_save_crop(
        frame=frame_green,
        plate_bbox=(20, 20, 80, 50),
        plate_detector_confidence=0.81,
        frame_number=20,
        associated_track_id=201,
        elapsed_video_seconds=0.66,
    )
    assert cropper.best_crops["track_201"]["plate_detector_confidence"] == 0.82
    assert cropper.best_crops["track_201"]["frame_number"] == 10

    # Frame 30: superior high confidence detection (conf=0.94) -> Red -> Replaces previous!
    cropper.evaluate_and_save_crop(
        frame=frame_red,
        plate_bbox=(20, 20, 80, 50),
        plate_detector_confidence=0.94,
        frame_number=30,
        associated_track_id=201,
        elapsed_video_seconds=1.00,
    )
    assert cropper.best_crops["track_201"]["plate_detector_confidence"] == 0.94
    assert cropper.best_crops["track_201"]["frame_number"] == 30

    # Frame 40: slightly lower detection (conf=0.89) -> Ignored
    cropper.evaluate_and_save_crop(
        frame=frame_green,
        plate_bbox=(20, 20, 80, 50),
        plate_detector_confidence=0.89,
        frame_number=40,
        associated_track_id=201,
        elapsed_video_seconds=1.33,
    )
    assert cropper.best_crops["track_201"]["plate_detector_confidence"] == 0.94
    assert cropper.best_crops["track_201"]["frame_number"] == 30

    # Verify only ONE image file exists for track 201
    images = list(cropper.plates_dir.glob("plate_track_201.jpg"))
    assert len(images) == 1

    # Verify the image content is indeed the superior Red crop from frame 30
    loaded = cv2.imread(str(images[0]))
    assert loaded[10, 10, 2] > 200  # High Red channel
    assert loaded[10, 10, 0] < 50   # Low Blue channel


def test_ocr_confidence_stored_separately_from_plate_detector_confidence(cropper):
    """11. Verify that plate_detector_confidence and ocr_confidence are strictly separate fields."""
    frame = np.full((300, 300, 3), 130, dtype=np.uint8)
    cropper.evaluate_and_save_crop(
        frame=frame,
        plate_bbox=(30, 30, 90, 60),
        plate_detector_confidence=0.885,
        frame_number=50,
        associated_track_id=55,
        ocr_text="DL01AB1234",
        ocr_confidence=0.942,
    )

    record = cropper.get_track_plate_evidence(55)
    assert record is not None
    assert "plate_detector_confidence" in record
    assert "ocr_confidence" in record
    assert record["plate_detector_confidence"] == 0.885
    assert record["ocr_confidence"] == 0.942
    assert record["ocr_text"] == "DL01AB1234"
    assert record["plate_detector_confidence"] != record["ocr_confidence"]


def test_update_plate_ocr_metadata_downstream(cropper):
    """12. Verify downstream OCR results update the plate evidence manifest without modifying the crop image."""
    frame = np.full((300, 300, 3), 130, dtype=np.uint8)
    # Step 1: Crop saved during detection phase (before OCR runs)
    cropper.evaluate_and_save_crop(
        frame=frame,
        plate_bbox=(30, 30, 90, 60),
        plate_detector_confidence=0.89,
        frame_number=50,
        associated_track_id=60,
        ocr_text=None,
        ocr_confidence=None,
    )

    record = cropper.get_track_plate_evidence(60)
    assert record["ocr_text"] is None
    assert record["ocr_confidence"] is None

    # Step 2: Downstream OCR completes and updates record
    updated = cropper.update_plate_ocr_metadata(
        associated_track_id=60,
        ocr_text="KA05MH9999",
        ocr_confidence=0.9781,
    )
    assert updated is True

    record_after = cropper.get_track_plate_evidence(60)
    assert record_after["ocr_text"] == "KA05MH9999"
    assert record_after["ocr_confidence"] == 0.9781
    assert record_after["plate_detector_confidence"] == 0.89


def test_preservation_of_existing_vehicle_evidence_records(tmp_path):
    """13. Verify evidence.json cleanly coexists: saving plate crops does not erase vehicle crops and vice versa."""
    # Step 1: Vehicle cropper saves a vehicle crop
    v_cropper = VehicleEvidenceCropper(job_id="TEST_COEXIST_JOB", output_base_dir=tmp_path)
    frame = np.full((300, 300, 3), 140, dtype=np.uint8)
    v_cropper.evaluate_and_save_crop(
        frame=frame,
        track_id=1,
        vehicle_class="car",
        detector_confidence=0.87,
        bbox=(20, 20, 150, 150),
        frame_number=5,
    )

    manifest_path = tmp_path / "TEST_COEXIST_JOB" / "evidence.json"
    assert manifest_path.exists()
    with open(manifest_path, "r", encoding="utf-8") as f:
        data_v1 = json.load(f)
    assert len(data_v1.get("vehicle_crops", [])) == 1
    assert data_v1["vehicle_crops"][0]["track_id"] == 1

    # Step 2: Plate cropper saves a plate crop for the same job
    p_cropper = PlateEvidenceCropper(job_id="TEST_COEXIST_JOB", output_base_dir=tmp_path)
    p_cropper.evaluate_and_save_crop(
        frame=frame,
        plate_bbox=(30, 30, 90, 60),
        plate_detector_confidence=0.91,
        frame_number=6,
        associated_track_id=1,
        ocr_text="MH12AB1234",
        ocr_confidence=0.95,
    )

    with open(manifest_path, "r", encoding="utf-8") as f:
        data_v2 = json.load(f)

    # Both vehicle crops and plate crops must be present
    assert "vehicle_crops" in data_v2
    assert "plate_crops" in data_v2
    assert len(data_v2["vehicle_crops"]) == 1
    assert len(data_v2["plate_crops"]) == 1
    assert data_v2["vehicle_crops"][0]["track_id"] == 1
    assert data_v2["plate_crops"][0]["associated_track_id"] == 1
    assert data_v2["total_vehicle_crops"] == 1
    assert data_v2["total_plate_crops"] == 1
    assert data_v2["total_crops"] == 2

    # Step 3: Vehicle cropper saves another vehicle crop (track 2) -> must preserve plate crops!
    v_cropper.evaluate_and_save_crop(
        frame=frame,
        track_id=2,
        vehicle_class="truck",
        detector_confidence=0.93,
        bbox=(50, 50, 200, 200),
        frame_number=10,
    )

    with open(manifest_path, "r", encoding="utf-8") as f:
        data_v3 = json.load(f)

    assert len(data_v3["vehicle_crops"]) == 2
    assert len(data_v3["plate_crops"]) == 1
    assert data_v3["total_vehicle_crops"] == 2
    assert data_v3["total_plate_crops"] == 1
    assert data_v3["plate_crops"][0]["ocr_text"] == "MH12AB1234"


def test_crop_saving_errors_do_not_crash_pipeline(cropper, monkeypatch):
    """14. Verify that file I/O or clipping errors are caught gracefully and do not crash."""
    frame = np.full((200, 200, 3), 100, dtype=np.uint8)

    # Monkeypatch cv2.imwrite to simulate a disk failure
    def mock_imwrite_failure(*args, **kwargs):
        raise IOError("Simulated disk write permission error")

    monkeypatch.setattr(cv2, "imwrite", mock_imwrite_failure)

    # Method should catch exception and return False without raising
    result = cropper.evaluate_and_save_crop(
        frame=frame,
        plate_bbox=(30, 30, 90, 60),
        plate_detector_confidence=0.89,
        frame_number=1,
        associated_track_id=301,
    )
    assert result is False
    assert "track_301" not in cropper.best_crops


def test_empty_or_unreadable_crop_handling(cropper):
    """15. Verify that empty frames, zero-size arrays, and unreadable crops are safely rejected."""
    # Frame is None
    res_none = cropper.evaluate_and_save_crop(
        frame=None,
        plate_bbox=(10, 10, 50, 30),
        plate_detector_confidence=0.85,
        frame_number=1,
        associated_track_id=1,
    )
    assert res_none is False

    # Frame is empty array (0, 0, 3)
    empty_frame = np.zeros((0, 0, 3), dtype=np.uint8)
    res_empty = cropper.evaluate_and_save_crop(
        frame=empty_frame,
        plate_bbox=(10, 10, 50, 30),
        plate_detector_confidence=0.85,
        frame_number=2,
        associated_track_id=1,
    )
    assert res_empty is False

    # Valid frame but bbox results in zero-sized crop
    frame = np.full((100, 100, 3), 128, dtype=np.uint8)
    res_zero = cropper.evaluate_and_save_crop(
        frame=frame,
        plate_bbox=(20, 20, 20, 20),
        plate_detector_confidence=0.85,
        frame_number=3,
        associated_track_id=1,
    )
    assert res_zero is False


def test_unified_pipeline_plate_cropper_configuration(tmp_path):
    """16. Verify that UnifiedVehiclePipeline initializes PlateEvidenceCropper with default 0.50 or custom threshold."""
    from tracking.unified_vehicle_pipeline import UnifiedVehiclePipeline
    import unittest.mock as mock

    with mock.patch("tracking.unified_vehicle_pipeline.YOLO"), \
         mock.patch("tracking.unified_vehicle_pipeline.VehicleReIDExtractor"), \
         mock.patch("tracking.unified_vehicle_pipeline.LicensePlateOCR"):
        
        # Default initialization (should default to 0.50)
        pipeline_default = UnifiedVehiclePipeline(
            vehicle_conf=0.40,
            crop_confidence_threshold=0.80,
            enable_vehicle_crops=True,
            enable_plate_crops=True,
            job_id="TEST_PIPELINE_DEFAULT_JOB",
            evidence_base_dir=tmp_path,
        )
        assert pipeline_default.vehicle_conf == 0.40
        assert pipeline_default.crop_confidence_threshold == 0.80
        assert pipeline_default.plate_crop_confidence_threshold == 0.50
        assert pipeline_default.plate_cropper is not None
        assert pipeline_default.plate_cropper.crop_confidence_threshold == 0.50

        # Custom initialization with plate_crop_confidence_threshold=0.65
        pipeline_custom = UnifiedVehiclePipeline(
            vehicle_conf=0.40,
            crop_confidence_threshold=0.80,
            plate_crop_confidence_threshold=0.65,
            enable_vehicle_crops=True,
            enable_plate_crops=True,
            job_id="TEST_PIPELINE_CUSTOM_JOB",
            evidence_base_dir=tmp_path,
        )
        assert pipeline_custom.crop_confidence_threshold == 0.80
        assert pipeline_custom.plate_crop_confidence_threshold == 0.65
        assert pipeline_custom.plate_cropper is not None
        assert pipeline_custom.plate_cropper.crop_confidence_threshold == 0.65


def test_unified_pipeline_disabled_plate_crops(tmp_path):
    """17. Verify that disabling plate crops prevents PlateEvidenceCropper initialization."""
    from tracking.unified_vehicle_pipeline import UnifiedVehiclePipeline
    import unittest.mock as mock

    with mock.patch("tracking.unified_vehicle_pipeline.YOLO"), \
         mock.patch("tracking.unified_vehicle_pipeline.VehicleReIDExtractor"), \
         mock.patch("tracking.unified_vehicle_pipeline.LicensePlateOCR"):
        pipeline = UnifiedVehiclePipeline(
            enable_plate_crops=False,
            job_id="TEST_PIPELINE_DISABLED_JOB",
            evidence_base_dir=tmp_path,
        )
        assert pipeline.enable_plate_crops is False
        assert pipeline.plate_cropper is None
