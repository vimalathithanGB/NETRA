"""
NETRA — UVH-26 YOLO Dataset Preparation Wrapper (Backward-Compatibility)
Forwards execution to scripts/dataset/prepare_uvh26_yolo_dataset.py
"""
import runpy
import sys
from pathlib import Path

if __name__ == "__main__":
    target = Path(__file__).resolve().parent / "dataset" / "prepare_uvh26_yolo_dataset.py"
    runpy.run_path(str(target), run_name="__main__")
