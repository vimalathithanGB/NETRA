"""
NETRA — Environment Verification Script Wrapper (Backward-Compatibility)
Forwards execution to scripts/maintenance/check_environment.py
"""
import runpy
import sys
from pathlib import Path

if __name__ == "__main__":
    target = Path(__file__).resolve().parent / "maintenance" / "check_environment.py"
    runpy.run_path(str(target), run_name="__main__")
