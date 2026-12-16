#!/usr/bin/env python3
"""Export the Python resort registry for the static GitHub Pages frontend."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

REPOSITORY_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPOSITORY_ROOT))

from backend.app.registry import REGISTRY_REVIEWED_AT, list_resorts  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--output",
        type=Path,
        default=REPOSITORY_ROOT / "frontend" / "data" / "resorts.json",
        help="Output file (defaults to frontend/data/resorts.json).",
    )
    args = parser.parse_args()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "registry_reviewed_at": REGISTRY_REVIEWED_AT,
        "resorts": list_resorts(),
    }
    args.output.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n")
    print(f"Wrote {len(payload['resorts'])} resorts to {args.output}")


if __name__ == "__main__":
    main()
