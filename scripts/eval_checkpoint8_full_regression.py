"""
NETRA — Checkpoint 8 Full Regression Wrapper (Backward-Compatibility)
Forwards execution to scripts/evaluation/eval_checkpoint8_full_regression.py
"""
import sys
import runpy
from pathlib import Path

if __name__ == "__main__":
    target = Path(__file__).resolve().parent / "evaluation" / "eval_checkpoint8_full_regression.py"
    runpy.run_path(str(target), run_name="__main__")
