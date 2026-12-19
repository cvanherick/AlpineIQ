"""Build static terrain assets from a USGS float TIFF and OSM API JSON."""
import gzip
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from build_rock_context import rings

out = Path(__file__).resolve().parents[1] / "frontend" / sys.argv[3]
out.mkdir(exist_ok=True)
image = Image.open(sys.argv[1])
dx, dy = image.tag_v2[33550][:2]
west, north = image.tag_v2[33922][3:5]
height = np.asarray(image)
assert 0 < height.min() < height.max() < 4000
grid = np.rint(height * 10).astype(np.int32)
# Deltas wrap at 16 bits. The browser reconstructs unsigned decimeters,
# including terrain above the signed 16-bit limit of 3276.7 meters.
delta = np.diff(grid, axis=1, prepend=0).astype("<i2")
(out / "height.bin").write_bytes(gzip.compress(delta.tobytes(), mtime=0))
(out / "relief.json").write_text(json.dumps(dict(
    west=west, north=north, dx=dx, dy=dy, width=image.width, height=image.height)))


def in_terrain(point):
    return (west <= point["lon"] <= west + dx * image.width
            and north - dy * image.height <= point["lat"] <= north)


elements = json.loads(Path(sys.argv[2]).read_text())["elements"]
nodes = {e["id"]: e for e in elements if e["type"] == "node"}
ways = {e["id"]: e["nodes"] for e in elements if e["type"] == "way"}
features = []
for e in elements:
    tags = e.get("tags", {})
    name = tags.get("piste:name") or tags.get("name")
    if e["type"] == "node" and tags.get("natural") in {"peak", "volcano"} and name:
        if not in_terrain(e):
            continue
        kind, points = "peak", [e]
    elif e["type"] == "node" and tags.get("place") in {"city", "town", "village"} and name:
        kind, points = "place", [e]
    elif e["type"] == "way" and tags.get("aerialway") in (
            "chair_lift", "gondola", "magic_carpet", "cable_car", "mixed_lift",
            "drag_lift", "t-bar", "j-bar", "platter", "rope_tow"):
        kind, points = "lift", [nodes[i] for i in e["nodes"]]
    elif (e["type"] == "way" and tags.get("piste:type") == "downhill"
          and tags.get("area") != "yes" and e["nodes"][0] != e["nodes"][-1]):
        kind, points = "run", [nodes[i] for i in e["nodes"]]
    elif tags.get("natural") == "water" and name == "Lake Tahoe":
        if e["type"] == "relation":
            members = [member for member in e["members"]
                       if member["type"] == "way" and member["role"] in {"outer", "inner", ""}]
            paths = rings([ways[member["ref"]] for member in members])
        else:
            paths = rings([e["nodes"]]) if e["type"] == "way" else None
        if not paths:
            raise ValueError("Incomplete Lake Tahoe shoreline")
        features.append(dict(id=e["id"], kind="water", name=name,
                             rings=[[[nodes[i]["lon"], nodes[i]["lat"]] for i in path]
                                    for path in paths]))
        continue
    else:
        continue
    if not any(in_terrain(p) for p in points):
        continue
    features.append(dict(id=e["id"], kind=kind, name=name or "Unnamed segment",
                         rating=tags.get("piste:difficulty") or tags.get("aerialway"),
                         points=[[p["lon"], p["lat"]] for p in points]))
(out / "ski.json").write_text(json.dumps(features, separators=(",", ":")))
