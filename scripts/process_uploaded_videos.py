"""
NETRA — Multi-Video Processing Wrapper (Backward-Compatibility)
Forwards execution to scripts/inference/process_uploaded_videos.py
"""
import sys
import runpy
from pathlib import Path

if __name__ == "__main__":
    target = Path(__file__).resolve().parent / "inference" / "process_uploaded_videos.py"
    runpy.run_path(str(target), run_name="__main__")
