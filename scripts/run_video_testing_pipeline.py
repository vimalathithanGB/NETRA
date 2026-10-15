"""
NETRA — Live Video Testing AI Pipeline Runner Wrapper (Backward-Compatibility)
Forwards execution and imports to scripts/inference/run_video_testing_pipeline.py
"""
import sys
from pathlib import Path

# Add project root to sys.path so scripts.inference is importable
PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from scripts.inference.run_video_testing_pipeline import *
from scripts.inference.run_video_testing_pipeline import run_pipeline

if __name__ == "__main__":
    import runpy
    target = Path(__file__).resolve().parent / "inference" / "run_video_testing_pipeline.py"
    runpy.run_path(str(target), run_name="__main__")
