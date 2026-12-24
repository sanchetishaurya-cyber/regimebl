#!/usr/bin/env python3
"""Run the full RegimeBL data pipeline: fetch -> build -> validate."""
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent

if __name__ == "__main__":
    for script in ["fetch_prices.py", "build_dataset.py", "validate_data.py"]:
        print(f"\n=== {script} ===")
        r = subprocess.run([sys.executable, str(HERE / script), *sys.argv[1:]]
                           if script == "fetch_prices.py" else
                           [sys.executable, str(HERE / script)])
        if r.returncode != 0:
            raise SystemExit(f"{script} failed with exit code {r.returncode}")
    print("\nPipeline complete. Outputs in data/ (see data/summary.json).")
