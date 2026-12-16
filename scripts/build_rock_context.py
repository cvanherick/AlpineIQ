"""Extract OSM cliffs and complete bare-rock polygons from a map API snapshot."""
import argparse
import json
from pathlib import Path


def rings(segments):
    remaining = [segment[:] for segment in segments]
    if not remaining:
        return None
    complete = []
    while remaining:
        chain = remaining.pop()
        while chain[0] != chain[-1]:
            for i, segment in enumerate(remaining):
                if segment[0] == chain[-1]:
                    chain.extend(remaining.pop(i)[1:])
                    break
                if segment[-1] == chain[-1]:
                    chain.extend(remaining.pop(i)[-2::-1])
                    break
            else:
                return None
        if len(chain) < 4:
            return None
        complete.append(chain)
    return complete


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("osm", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    elements = json.loads(args.osm.read_text())["elements"]
    nodes = {item["id"]: [item["lon"], item["lat"]] for item in elements
             if item["type"] == "node"}
    ways = {item["id"]: item["nodes"] for item in elements if item["type"] == "way"}
    features = []
    for element in elements:
        kind = element.get("tags", {}).get("natural")
        if kind not in {"bare_rock", "cliff"}:
            continue
        element_type = element["type"]
        if element_type == "relation" and kind == "bare_rock":
            if element["tags"].get("type") != "multipolygon":
                continue
            members = element["members"]
            if any(member["type"] != "way" or member["ref"] not in ways or
                   member["role"] not in {"", "outer", "inner"} for member in members):
                continue
            outer = rings([ways[m["ref"]] for m in members if m["role"] != "inner"])
            inner_segments = [ways[m["ref"]] for m in members if m["role"] == "inner"]
            inner = rings(inner_segments) if inner_segments else []
            if not outer or inner is None:
                continue
            paths = outer + inner
        elif element_type == "way":
            points = element["nodes"]
            if kind == "bare_rock" and (len(points) < 4 or points[0] != points[-1]):
                continue
            paths = [points]
        else:
            continue
        if any(node not in nodes for path in paths for node in path):
            continue
        features.append({"kind": kind, "id": element["id"], "type": element_type,
                         "paths": [[nodes[node] for node in path] for path in paths]})
    args.output.write_text(json.dumps(features, separators=(",", ":")) + "\n")
    print(f"{args.output}: {len(features)} rock features")


if __name__ == "__main__":
    main()
