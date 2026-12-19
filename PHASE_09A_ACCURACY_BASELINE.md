# Phase 09A — Accuracy & Performance Baseline

**Environment:** Windows 11, Python `3.11.5` (`venv\Scripts\python.exe`), PyTorch `2.6.0+cu124`, CUDA `True`, GPU `NVIDIA GeForce RTX 3050 A Laptop GPU`, `12` CPU cores.  
**Database Integrity:** Zero DB connections opened during benchmarks; `Netra` untouched.

---

## 1. Footage & Dataset Inventory

### Video Files (`data/videos/`)
| File | Size (MB) | Resolution | FPS | Frames | Duration (s) | Ground-Truth Plates / Cross-Cam IDs |
|---|---:|---|---:|---:|---:|---|
| `test.mp4` | 0.34 | `918x972` | 10.00 | 20 | 2.00 | None |
| `VID20261013155532.mp4` | 285.67 | `1920x1080` | 29.83 | 3675 | 123.18 | None (unannotated) |
| `video_20261013_155508.mp4` | 76.84 | `2160x3840` | 29.50 | 752 | 25.49 | None (unannotated) |
| `video_20261013_155602.mp4` | 121.98 | `2160x3840` | 29.92 | 1205 | 40.27 | None (unannotated) |

*(Note: `test_2.mp4` referenced in `cross_camera_matching.py` and `trajectory_reconstruction.py` is absent from `data/videos/`. Additionally, `17` uploaded `input.mp4` files exist in `data/test_uploads/VT-*/`.)*

### Image Datasets
- **`datasets/indian_license_plate_clean/`**: `1,901` images (`1,332` train / `379` val / `190` test) with `1,908` YOLO `license_plate` bounding boxes.
  - Only **`11 / 190`** test images carry ground-truth plate text encoded in the filename (`car-wbs-<PLATE>_...`).
- **`ocr/test_samples/sample_plate_gj01.jpg`**: Single sample plate image.

---

## 2. OCR & Plate Detection Baseline (`datasets/indian_license_plate_clean/test/`, `n = 11` GT-in-filename images)

| Metric | Measured Baseline | Notes |
|---|---:|---|
| Plate Detection Precision (`IoU >= 0.5`, `conf=0.35`, `imgsz=1280`) | **45.45%** (`10 TP / 22 Pred`) | `12` false-positive plate detections |
| Plate Detection Recall (`IoU >= 0.5`) | **90.91%** (`10 TP / 11 GT`) | `1` missed ground-truth plate |
| Exact Plate Recognition Accuracy | **18.18%** (`2 / 11`) | Measured end-to-end (detector crop → `LicensePlateOCR`) |
| Character Error Rate (CER) | **31.37%** | Levenshtein edit distance / total GT chars |
| Valid Indian Format Rate (`valid_format=True`) | **36.36%** (`4 / 11`) | Includes 1 false format-valid (`LI0AN2614` for `KL10AW2814`) |

### Observed Failure Examples
| Ground Truth | Raw OCR | Final `text` | Conf | `valid_format` | Crop WxH | Failure Mode |
|---|---|---|---:|---|---|---|
| `KL10AW2814` | `L10AN 2614` | `LI0AN2614` | 0.7061 | `True` | `251x96` | `K` dropped; `W`→`N`; `disambiguate_indian_plate` accepted invalid state `"LI"` |
| `KL16J3636` | `KL163636` | `KL163636` | 0.8680 | `True` | `200x86` | Dropped series character `J` |
| `KL54A2670` | `KL54A2610` | `KL54A2610` | 0.6374 | `True` | `254x139` | Digit `7` misread as `1` |
| `TN38BW1139` | `IN38 BW` | `IN38BW` | 0.8987 | `False` | `307x142` | 2-row plate (`det=False` dropped bottom row `1139`); `T`→`I` |
| `TN66U8215` | `TN6608` | `TN6608` | 0.6201 | `False` | `307x276` | Square 2-row crop dropped `U` and `215` |
| `MH14EU3498` | `-MH14EU349` | `MH14EU349` | 0.7826 | `False` | `306x140` | Trailing digit `8` clipped/dropped |
| `TN99F2378` | `TN99F237` | `TN99F237` | 0.8405 | `False` | `294x118` | Trailing digit `8` dropped |

---

## 3. Cross-Camera Matching Baseline

- **Unit-Test Baseline (`tests/test_cross_camera_reid.py`):** **26 / 26 PASSED** in `3.14s` (synthetic fixtures verifying Phase 04 class-only rejection, threshold enforcement, NaN/zero-norm handling, and directed vs. unordered timestamp semantics).
- **Real Multi-Camera Accuracy (TP/FP/FN, Precision, Recall, F1, Rank-1, mAP):** **NOT MEASURED (BLOCKED)** — repository contains **no** synchronized multi-camera footage with independently verified cross-camera vehicle identities. (Existing `20261013` clips lack ground-truth vehicle IDs and camera-pair sync metadata.)

---

## 4. AI Processing Performance Baseline (`data/videos/test.mp4`, `918x972`, 20 frames)

| Stage | Cold Init Time (ms) | Mean Inference Latency | Notes |
|---|---:|---:|---|
| Vehicle YOLO + ByteTrack | 159.1 | **429.27 ms / frame** | `1,074` vehicle detections across 20 frames |
| Plate YOLO (`imgsz=1280`) | 88.1 | **93.87 ms / frame** | `20` plate detections across 20 frames |
| OSNet-AIN Re-ID (`208x208`) | 394.2 | **42.21 ms / crop** | Sampled up to 3 crops/frame |
| PaddleOCR (CPU, `MKLDNN=False`) | 18,921.6 | **612.50 ms / crop** | Dominant per-crop bottleneck & 18.9s cold start |
| **End-to-End 20-Frame Benchmark** | — | **25.373 s total (`0.79 FPS`)** | Peak GPU VRAM: **141.36 MB** (`CUDA: True`) |

---

## 5. Reproducible Commands

```powershell
# 1. Cross-camera Re-ID unit-test baseline
$env:PYTHONPATH = "backend"; .\venv\Scripts\python.exe -m pytest tests/test_cross_camera_reid.py -v

# 2. Isolated read-only OCR + 20-frame performance benchmark
.\venv\Scripts\python.exe "C:\Users\Vimalathithan\.gemini\antigravity\brain\981efcf1-bb30-458b-ad3f-73f52349de62\scratch\phase09a_baseline_bench.py"
```

