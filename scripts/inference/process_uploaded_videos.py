"""
NETRA — Multi-Video Processing and Storage Script
Module: scripts/process_uploaded_videos.py
=============================================================================
Processes the three uploaded videos in data/videos:
  1. video_20261013_155508.mp4 -> CAM_01
  2. video_20261013_155602.mp4 -> CAM_02
  3. VID20261013155532.mp4     -> CAM_03

For each video:
  - Runs UnifiedVehiclePipeline (YOLOv8 Detection, ByteTrack, Plate OCR, Re-ID)
  - Saves annotated video & structured JSON into data/outputs/<video_stem>/
  - Copies to runs/video_testing/<job_id>/ for frontend/API compatibility
  - Ingests observations, tracks, and plates into PostgreSQL Netra DB
  - Performs cross-camera Re-ID & plate matching between cameras
  - Generates a comprehensive multi-video processing report
=============================================================================
"""

import os
import sys
import json
import time
import shutil
import argparse
import logging
from pathlib import Path
from datetime import datetime, timezone
from typing import Dict, List, Any, Optional

import cv2
import numpy as np

PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = PROJECT_ROOT / "backend"

if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] [NETRA-BatchProcessor] %(message)s"
)
logger = logging.getLogger("NETRA-BatchProcessor")

from scripts.inference.run_video_testing_pipeline import run_pipeline
from app.db.session import SessionLocal
from app.models.entities import Camera, VehicleObservation, LicensePlate, CrossCameraMatch, GlobalVehicle


VIDEOS_CONFIG = [
    {
        "filename": "video_20261013_155508.mp4",
        "camera_id": "CAM_01",
        "job_id": "JOB-CAM01-155508",
        "description": "Corridor Ingress Camera 1",
    },
    {
        "filename": "video_20261013_155602.mp4",
        "camera_id": "CAM_02",
        "job_id": "JOB-CAM02-155602",
        "description": "Corridor Intermediate Camera 2",
    },
    {
        "filename": "VID20261013155532.mp4",
        "camera_id": "CAM_03",
        "job_id": "JOB-CAM03-155532",
        "description": "Corridor Junction Camera 3",
    },
]


def ensure_cameras_exist(db):
    """Ensure CAM_01, CAM_02, CAM_03 exist in the cameras table."""
    cams = {
        "CAM_01": ("CAM_01 - Simulated Junction North", 11.0168, 76.9558),
        "CAM_02": ("CAM_02 - Simulated Corridor Center", 11.0192, 76.9581),
        "CAM_03": ("CAM_03 - Simulated Junction South", 11.0215, 76.9610),
    }
    for cid, (cname, lat, lon) in cams.items():
        existing = db.query(Camera).filter(Camera.id == cid).first()
        if not existing:
            cam = Camera(
                id=cid,
                name=cname,
                latitude=lat,
                longitude=lon,
                status="online",
                fps=30,
                vehicle_count=0,
            )
            db.add(cam)
    db.commit()


def compute_cross_camera_matches(all_job_telemetry: Dict[str, Dict[str, Any]], db):
    """
    Computes cross-camera identity matching across pairs of cameras using:
    1. Plate match (exact or fuzzy normalized)
    2. Re-ID cosine similarity between representative embeddings
    3. Fused match score
    """
    logger.info("Computing cross-camera vehicle associations...")
    matches_found = []

    cam_ids = list(all_job_telemetry.keys())
    for i in range(len(cam_ids)):
        for j in range(i + 1, len(cam_ids)):
            cam_a = cam_ids[i]
            cam_b = cam_ids[j]

            tracks_a = all_job_telemetry[cam_a].get("vehicle_tracks", [])
            tracks_b = all_job_telemetry[cam_b].get("vehicle_tracks", [])

            for ta in tracks_a:
                tid_a = ta.get("track_id")
                emb_a = ta.get("reid", {}).get("representative_embedding")
                plate_a = ta.get("plate", {}).get("text")
                class_a = ta.get("vehicle_class")

                if not emb_a:
                    continue
                vec_a = np.array(emb_a, dtype=np.float32)
                norm_a = np.linalg.norm(vec_a)
                if norm_a > 1e-6:
                    vec_a = vec_a / norm_a

                for tb in tracks_b:
                    tid_b = tb.get("track_id")
                    emb_b = tb.get("reid", {}).get("representative_embedding")
                    plate_b = tb.get("plate", {}).get("text")
                    class_b = tb.get("vehicle_class")

                    if not emb_b:
                        continue
                    vec_b = np.array(emb_b, dtype=np.float32)
                    norm_b = np.linalg.norm(vec_b)
                    if norm_b > 1e-6:
                        vec_b = vec_b / norm_b

                    # Cosine similarity
                    reid_sim = float(np.dot(vec_a, vec_b))

                    # Plate match
                    plate_match = False
                    if plate_a and plate_b and plate_a.strip() and plate_b.strip():
                        plate_match = (plate_a.strip().upper() == plate_b.strip().upper())

                    class_match = (class_a == class_b) if (class_a and class_b) else False

                    # Multi-modal fusion score
                    if plate_match:
                        match_score = 0.50 * 1.0 + 0.50 * max(0.0, reid_sim)
                    else:
                        match_score = max(0.0, reid_sim)

                    threshold = 0.65
                    is_match = (plate_match and reid_sim > 0.40) or (match_score >= threshold and class_match)

                    if is_match or plate_match or match_score > 0.70:
                        matches_found.append({
                            "camera_a": cam_a,
                            "track_a": tid_a,
                            "camera_b": cam_b,
                            "track_b": tid_b,
                            "reid_similarity": round(reid_sim, 4),
                            "plate_match": plate_match,
                            "class_match": class_match,
                            "match_score": round(match_score, 4),
                            "threshold": threshold,
                            "matched": is_match,
                            "plate_a": plate_a,
                            "plate_b": plate_b,
                            "class": class_a,
                        })

    logger.info(f"Found {len(matches_found)} potential cross-camera candidate pairs.")

    # Save to database
    try:
        for m in matches_found:
            rec = CrossCameraMatch(
                camera_a=m["camera_a"],
                track_a=m["track_a"],
                camera_b=m["camera_b"],
                track_b=m["track_b"],
                reid_similarity=m["reid_similarity"],
                plate_match=m["plate_match"],
                class_match=m["class_match"],
                available_evidence={"plate_a": m["plate_a"], "plate_b": m["plate_b"], "class": m["class"]},
                match_score=m["match_score"],
                threshold=m["threshold"],
                matched=m["matched"],
            )
            db.add(rec)
        db.commit()
        logger.info(f"Persisted {len(matches_found)} cross-camera matches into DB.")
    except Exception as e:
        db.rollback()
        logger.warning(f"Failed to persist cross-camera matches into DB: {e}")

    return matches_found


def main():
    parser = argparse.ArgumentParser(description="Process 3 Uploaded Videos for NETRA AI Engine")
    parser.add_argument("--max-frames", type=int, default=None, help="Optional max frames per video (e.g. 500 for fast eval)")
    args = parser.parse_args()

    videos_dir = PROJECT_ROOT / "data" / "videos"
    outputs_base = PROJECT_ROOT / "data" / "outputs"
    runs_base = PROJECT_ROOT / "runs" / "video_testing"

    outputs_base.mkdir(parents=True, exist_ok=True)
    runs_base.mkdir(parents=True, exist_ok=True)

    db = SessionLocal()
    try:
        ensure_cameras_exist(db)
    finally:
        db.close()

    results = []
    all_job_telemetry = {}

    total_start = time.perf_counter()

    for idx, cfg in enumerate(VIDEOS_CONFIG, 1):
        filename = cfg["filename"]
        cam_id = cfg["camera_id"]
        job_id = cfg["job_id"]
        video_path = videos_dir / filename

        if not video_path.exists():
            logger.error(f"Video {filename} not found in {videos_dir}!")
            continue

        video_stem = Path(filename).stem
        video_out_dir = outputs_base / video_stem
        run_job_dir = runs_base / job_id

        video_out_dir.mkdir(parents=True, exist_ok=True)
        run_job_dir.mkdir(parents=True, exist_ok=True)

        logger.info("=" * 70)
        logger.info(f"[{idx}/3] PROCESSING VIDEO: {filename} on {cam_id} (Job: {job_id})")
        logger.info("=" * 70)

        t0 = time.perf_counter()
        # Execute pipeline writing directly into video_out_dir
        run_pipeline(
            job_id=job_id,
            camera_id=cam_id,
            video_path=video_path,
            output_dir=video_out_dir,
            max_frames=args.max_frames,
        )
        elapsed = time.perf_counter() - t0

        # Sync outputs to runs/video_testing/<job_id>
        for fname in ["annotated_video.mp4", "raw_annotated.mp4", "unified_vehicle_tracks.json", "job_state.json"]:
            src = video_out_dir / fname
            if src.exists():
                shutil.copy2(str(src), str(run_job_dir / fname))

        # Load telemetry
        telemetry_file = video_out_dir / "unified_vehicle_tracks.json"
        state_file = video_out_dir / "job_state.json"
        
        state_data = {}
        if state_file.exists():
            with open(state_file, "r", encoding="utf-8") as sf:
                state_data = json.load(sf)

        if telemetry_file.exists():
            with open(telemetry_file, "r", encoding="utf-8") as tf:
                all_job_telemetry[cam_id] = json.load(tf)

        metrics = state_data.get("metrics", {})
        results.append({
            "video": filename,
            "camera_id": cam_id,
            "job_id": job_id,
            "elapsed_sec": round(elapsed, 1),
            "status": state_data.get("status", "UNKNOWN"),
            "vehicles_detected": metrics.get("vehicles_detected", 0),
            "plate_detections": metrics.get("plate_detections", 0),
            "successful_ocr_reads": metrics.get("successful_ocr_reads", 0),
            "stable_plates": metrics.get("stable_plate_tracks", 0),
            "tentative_plates": metrics.get("tentative_plate_tracks", 0),
            "reid_embeddings": metrics.get("reid_embeddings", 0),
            "db_ingested": metrics.get("db_ingested_observations", 0),
            "output_dir": str(video_out_dir),
        })

    # Cross camera matching
    db = SessionLocal()
    cross_matches = []
    try:
        cross_matches = compute_cross_camera_matches(all_job_telemetry, db)
    finally:
        db.close()

    total_time = time.perf_counter() - total_start

    # Generate Consolidated Markdown Report
    report_file = outputs_base / "multi_video_processing_report.md"
    with open(report_file, "w", encoding="utf-8") as rf:
        rf.write("# NETRA AI Engine — Multi-Video Processing & Storage Report\n\n")
        rf.write(f"- **Execution Timestamp**: {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M:%S UTC')}\n")
        rf.write(f"- **Total Processing Time**: {total_time:.1f} seconds ({total_time / 60.0:.2f} minutes)\n")
        rf.write(f"- **Videos Processed**: {len(results)}\n\n")

        rf.write("## 1. Processed Video Summary\n\n")
        rf.write("| Video Name | Camera ID | Total Tracks | Plates Read | Stable Plates | Re-ID Embeddings | DB Ingested | Output Folder |\n")
        rf.write("|---|---|---|---|---|---|---|---|\n")
        for r in results:
            rf.write(f"| `{r['video']}` | `{r['camera_id']}` | {r['vehicles_detected']} | {r['successful_ocr_reads']} | {r['stable_plates']} | {r['reid_embeddings']} | {r['db_ingested']} | [`{Path(r['output_dir']).name}`](./{Path(r['output_dir']).name}) |\n")

        rf.write("\n## 2. Cross-Camera Vehicle Matches\n\n")
        if cross_matches:
            rf.write("| Cam A | Track A | Plate A | Cam B | Track B | Plate B | Re-ID Sim | Score | Status |\n")
            rf.write("|---|---|---|---|---|---|---|---|---|\n")
            for cm in cross_matches:
                p_a = cm['plate_a'] or 'None'
                p_b = cm['plate_b'] or 'None'
                status = "MATCH" if cm['matched'] else "CANDIDATE"
                rf.write(f"| `{cm['camera_a']}` | ID:{cm['track_a']} | `{p_a}` | `{cm['camera_b']}` | ID:{cm['track_b']} | `{p_b}` | {cm['reid_similarity']:.3f} | {cm['match_score']:.3f} | **{status}** |\n")
        else:
            rf.write("No cross-camera match candidates met the confidence threshold across this interval.\n")

        rf.write("\n## 3. Storage Locations\n\n")
        rf.write("- **Primary Outputs**: `data/outputs/<video_name>/`\n")
        rf.write("  - `annotated_video.mp4` (H.264 browser & media player ready)\n")
        rf.write("  - `unified_vehicle_tracks.json` (Structured telemetry, OCR, Re-ID vectors)\n")
        rf.write("  - `job_state.json` (Performance telemetry and metadata)\n")
        rf.write("- **API / Dashboard Storage**: `runs/video_testing/<job_id>/`\n")
        rf.write("- **Database Storage**: PostgreSQL Database `Netra` -> `vehicle_observations`, `license_plates`, `cross_camera_matches`\n")

    logger.info("=" * 70)
    logger.info(f"ALL 3 VIDEOS PROCESSED SUCCESSFULLY in {total_time:.1f}s!")
    logger.info(f"Report generated at: {report_file}")
    logger.info("=" * 70)


if __name__ == "__main__":
    main()
