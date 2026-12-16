"""Combine overlapping OpenStreetMap map API extracts for an atlas area."""
import argparse
import json
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("inputs", type=Path, nargs="+")
    args = parser.parse_args()
    elements = {}
    source = None
    for path in args.inputs:
        extract = json.loads(path.read_text())
        source = source or extract
        for element in extract["elements"]:
            key = (element["type"], element["id"])
            previous = elements.get(key, {})
            if element.get("version", 0) >= previous.get("version", 0):
                elements[key] = element
    metadata = {key: source[key] for key in ("copyright", "attribution", "license") if key in source}
    args.output.write_text(json.dumps({**metadata, "elements": list(elements.values())}) + "\n")


if __name__ == "__main__":
    main()
