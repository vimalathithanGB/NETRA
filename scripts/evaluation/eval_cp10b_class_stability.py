"""NETRA CP10-B: Temporal Vehicle Class Stability Baseline & Evaluation Harness.

Runs comparative evaluation on surveillance video comparing:
1. Baseline: Raw instantaneous detector predictions per frame (no temporal aggregation).
2. Temporal Aggregation: Bounded confidence-weighted voting with hysteresis (CP10-B).

Measures:
- Unique track IDs
- Total class switches
- Tracks affected by class switches
- Final class predictions
- Processing throughput (FPS)
"""
import sys
import time
import json
from pathlib import Path
from collections import defaultdict
from typing import Dict, List, Any

PROJECT_ROOT = Path(__file__).resolve().parents[2]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

import cv2
import torch
from ultralytics import YOLO

from tracking.unified_vehicle_pipeline import (
    UnifiedVehiclePipeline,
    UnifiedVehicleTrack,
    DEFAULT_VEHICLE_MODEL,
    DEFAULT_PLATE_MODEL,
    DEFAULT_REID_WEIGHTS,
    DEFAULT_TRACKER_CONFIG,
)

VIDEO_PATH = PROJECT_ROOT / "data/videos/video_20261013_155508.mp4"
OUTPUT_DIR = PROJECT_ROOT / "runs/checkpoint10"
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)


def run_comparative_evaluation(max_frames: int = 150):
    print("=" * 70)
    print("NETRA CP10-B: TEMPORAL VEHICLE CLASS STABILITY COMPARATIVE EVALUATION")
    print("=" * 70)
    print(f"Video Source: {VIDEO_PATH}")
    print(f"Max Frames:   {max_frames}")

    if not VIDEO_PATH.exists():
        raise FileNotFoundError(f"Video file not found at: {VIDEO_PATH}")

    # Step 1: Run the UnifiedVehiclePipeline with CP10-B Aggregation enabled
    t0 = time.perf_counter()
    pipeline = UnifiedVehiclePipeline(
        vehicle_model_path=DEFAULT_VEHICLE_MODEL,
        plate_model_path=DEFAULT_PLATE_MODEL,
        reid_weights_path=DEFAULT_REID_WEIGHTS,
        tracker_config_path=DEFAULT_TRACKER_CONFIG,
        vehicle_conf=0.40,
        plate_conf=0.35,
        ocr_conf=0.50,
        class_history_len=50,
        min_class_observations=3,
        min_class_stability=0.60,
        class_hysteresis=1.05,
        output_dir=str(OUTPUT_DIR / "pipeline_run"),
        job_id="CP10B_EVAL",
        enable_plate_crops=True,
        enable_vehicle_crops=True,
    )

    results = pipeline.process_video(
        video_source=str(VIDEO_PATH),
        max_frames=max_frames,
    )
    t_elapsed = time.perf_counter() - t0
    fps = max_frames / t_elapsed if t_elapsed > 0 else 0.0

    # Step 2: Extract Per-Track Class Trajectories from Recorded History
    tracks = pipeline.tracks
    total_tracks = len(tracks)

    # For each track, compare:
    # A) Raw detection sequence: count how many times instantaneous raw detection changed
    # B) Aggregated stable class sequence: count how many times stable class changed
    raw_switch_count_by_track: Dict[int, int] = defaultdict(int)
    raw_class_history_by_track: Dict[int, List[str]] = defaultdict(list)
    tracks_affected_raw = 0
    total_raw_switches = 0

    agg_switch_count_by_track: Dict[int, int] = {}
    tracks_affected_agg = 0
    total_agg_switches = 0

    per_track_summary: List[Dict[str, Any]] = []

    for tid, t in sorted(tracks.items(), key=lambda x: x[0]):
        history = t.get_class_history()
        raw_classes = [h["class_name"] for h in history]
        raw_class_history_by_track[tid] = raw_classes

        # Calculate raw switches (consecutive label changes)
        raw_switches = 0
        for i in range(1, len(raw_classes)):
            if raw_classes[i] != raw_classes[i - 1]:
                raw_switches += 1
        raw_switch_count_by_track[tid] = raw_switches
        total_raw_switches += raw_switches
        if raw_switches > 0:
            tracks_affected_raw += 1

        # Aggregated switches
        agg_switches = t.class_switches
        agg_switch_count_by_track[tid] = agg_switches
        total_agg_switches += agg_switches
        if agg_switches > 0:
            tracks_affected_agg += 1

        per_track_summary.append({
            "track_id": tid,
            "observations": len(history),
            "raw_classes_observed": list(set(raw_classes)),
            "raw_class_switches": raw_switches,
            "aggregated_class": t.vehicle_class,
            "aggregated_class_confidence": t.class_confidence,
            "aggregated_class_status": t.class_status,
            "aggregated_class_switches": agg_switches,
        })

    # Step 3: Print Comparative Summary
    print("\n" + "=" * 70)
    print("EVALUATION RESULTS SUMMARY")
    print("=" * 70)
    print(f"Total Unique Tracks:              {total_tracks}")
    print(f"Total Raw Instantaneous Switches: {total_raw_switches}")
    print(f"Tracks Affected by Raw Switches:  {tracks_affected_raw} / {total_tracks} ({(tracks_affected_raw / total_tracks * 100.0) if total_tracks > 0 else 0.0:.1f}%)")
    print(f"Total Aggregated Class Switches:  {total_agg_switches}")
    print(f"Tracks Affected by Agg Switches:  {tracks_affected_agg} / {total_tracks} ({(tracks_affected_agg / total_tracks * 100.0) if total_tracks > 0 else 0.0:.1f}%)")
    switch_reduction = (
        ((total_raw_switches - total_agg_switches) / total_raw_switches * 100.0)
        if total_raw_switches > 0
        else 0.0
    )
    print(f"Class Switch Reduction:           {switch_reduction:.1f}%")
    print(f"Pipeline Processing Throughput:   {fps:.1f} FPS (Total: {t_elapsed:.1f}s)")
    print("=" * 70)

    # Save to JSON
    report = {
        "evaluation_name": "CP10-B Temporal Vehicle Class Stability",
        "video_source": str(VIDEO_PATH),
        "evaluated_frames": max_frames,
        "processing_time_sec": round(t_elapsed, 2),
        "processing_fps": round(fps, 2),
        "total_unique_tracks": total_tracks,
        "baseline_raw_detections": {
            "total_class_switches": total_raw_switches,
            "tracks_affected_by_switches": tracks_affected_raw,
            "switch_rate_pct": round((tracks_affected_raw / total_tracks * 100.0) if total_tracks > 0 else 0.0, 2),
        },
        "temporal_aggregation_cp10b": {
            "total_class_switches": total_agg_switches,
            "tracks_affected_by_switches": tracks_affected_agg,
            "switch_rate_pct": round((tracks_affected_agg / total_tracks * 100.0) if total_tracks > 0 else 0.0, 2),
            "switch_reduction_pct": round(switch_reduction, 2),
        },
        "per_track_summary": per_track_summary,
    }

    report_path = OUTPUT_DIR / "class_stability_evaluation.json"
    with open(report_path, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    print(f"\n[+] Detailed evaluation report saved to: {report_path}")
    return report


if __name__ == "__main__":
    run_comparative_evaluation(max_frames=150)
