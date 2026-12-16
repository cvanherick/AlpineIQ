"""Build static terrain assets from a USGS float TIFF and OSM API JSON."""
import gzip
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

out = Path(__file__).resolve().parents[1] / "frontend" / sys.argv[3]
out.mkdir(exist_ok=True)
image = Image.open(sys.argv[1])
dx, dy = image.tag_v2[33550][:2]
west, north = image.tag_v2[33922][3:5]
height = np.asarray(image)
assert 1500 < height.min() < height.max() < 4000
grid = np.rint(height * 10).astype(np.int32)
# Deltas wrap at 16 bits. The browser reconstructs unsigned decimeters,
# including terrain above the signed 16-bit limit of 3276.7 meters.
delta = np.diff(grid, axis=1, prepend=0).astype("<i2")
(out / "height.bin").write_bytes(gzip.compress(delta.tobytes(), mtime=0))
(out / "relief.json").write_text(json.dumps(dict(
    west=west, north=north, dx=dx, dy=dy, width=image.width, height=image.height)))

elements = json.loads(Path(sys.argv[2]).read_text())["elements"]
nodes = {e["id"]: e for e in elements if e["type"] == "node"}
features = []
for e in elements:
    tags = e.get("tags", {})
    name = tags.get("piste:name") or tags.get("name")
    if e["type"] == "node" and tags.get("natural") in {"peak", "volcano"} and name:
        kind, points = "peak", [e]
    elif e["type"] == "way" and tags.get("aerialway") in (
            "chair_lift", "gondola", "magic_carpet", "cable_car"):
        kind, points = "lift", [nodes[i] for i in e["nodes"]]
    elif (e["type"] == "way" and tags.get("piste:type") == "downhill"
          and tags.get("area") != "yes" and e["nodes"][0] != e["nodes"][-1]):
        kind, points = "run", [nodes[i] for i in e["nodes"]]
    else:
        continue
    if sys.argv[3] == "palisades" and min(p["lat"] for p in points) < 39.174:
        continue
    if sys.argv[3] == "alpine-meadows" and name == "Base to Base Gondola":
        # This lift extends past the Alpine Meadows map into Olympic Valley.
        continue
    assert all(west <= p["lon"] <= west + dx * image.width and north - dy * image.height <= p["lat"] <= north for p in points)
    features.append(dict(id=e["id"], kind=kind, name=name or "Unnamed segment",
                         rating=tags.get("piste:difficulty") or tags.get("aerialway"),
                         points=[[p["lon"], p["lat"]] for p in points]))
(out / "ski.json").write_text(json.dumps(features, separators=(",", ":")))
