"""Recolor recorded damaged buildings in the existing voxel color sidecars."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path

import numpy as np
import shapely
from pyproj import Transformer
from shapely.geometry import shape
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[1]
DETAILS = ROOT / "public" / "old" / "details.geojson"
CITY_ROOT = ROOT / "public"
OVERLAY_ROOT = CITY_ROOT / "map-overlays"


def is_damaged(tags: dict) -> bool:
    return (
        tags.get("damage") not in (None, "", "no")
        or tags.get("ruins") == "yes"
        or any(tags.get(key) for key in ("ruins:building", "razed:building", "destroyed:building"))
        or tags.get("destroyed") not in (None, "", "no")
        or tags.get("building") == "ruins"
    )


def load_damaged_region():
    source = json.loads(DETAILS.read_text(encoding="utf-8"))
    project = Transformer.from_crs("EPSG:4326", "EPSG:32637", always_xy=True)
    polygons = []
    for feature in source["features"]:
        tags = feature.get("properties") or {}
        geometry = feature.get("geometry")
        if not is_damaged(tags) or not geometry:
            continue
        polygon = shape(geometry)
        if not polygon.is_valid:
            polygon = shapely.make_valid(polygon)
        polygon = shapely.transform(polygon, project.transform, interleaved=False)
        if not polygon.is_empty:
            polygons.append(polygon)
    if not polygons:
        raise RuntimeError("No damage-tagged polygon features found in details.geojson")
    return unary_union(polygons).buffer(0.1), len(polygons)


def main():
    region, feature_count = load_damaged_region()
    manifest = json.loads((OVERLAY_ROOT / "manifest.json").read_text(encoding="utf-8"))
    pending = []
    totals = {}
    red = np.array([255, 0, 0], dtype=np.uint8)

    for size in (1, 2, 5):
        city = CITY_ROOT / f"aleppo-model-{size}m"
        model = json.loads((city / "manifest.json").read_text(encoding="utf-8"))
        origin_e, origin_n = model["origin"]
        records = manifest["presets"][str(size)]["chunks"]
        colored_triangles = 0
        seen = set()

        for record in records:
            geometry_name = record["geometry"]
            if geometry_name in seen:
                raise RuntimeError(f"Duplicate color record for {size}m/{geometry_name}")
            seen.add(geometry_name)
            geometry_path = city / geometry_name
            raw_geometry = geometry_path.read_bytes()
            if hashlib.sha256(raw_geometry).hexdigest() != record["geometry_sha256"]:
                raise RuntimeError(f"Geometry hash mismatch: {geometry_path}")
            vertices = np.frombuffer(raw_geometry, dtype="<f4")
            if vertices.size % 9:
                raise RuntimeError(f"Invalid triangle geometry: {geometry_path}")
            triangles = vertices.reshape(-1, 3, 3)
            center_e = origin_e + triangles[:, :, 0].mean(axis=1)
            center_n = origin_n - triangles[:, :, 2].mean(axis=1)
            mask = shapely.intersects_xy(region, center_e, center_n)

            color_path = OVERLAY_ROOT / record["colors"]
            colors = np.fromfile(color_path, dtype=np.uint8)
            if colors.size != triangles.shape[0] * 9:
                raise RuntimeError(f"Invalid color sidecar length: {color_path}")
            colors = colors.reshape(-1, 3, 3)
            colors[mask] = red
            pending.append((color_path, colors.tobytes()))
            colored_triangles += int(mask.sum())

        if len(seen) != len(model["chunks"]):
            raise RuntimeError(f"Missing geometry color records for {size}m preset")
        totals[size] = colored_triangles

    for path, data in pending:
        temporary = path.with_name(path.name + ".tmp")
        temporary.write_bytes(data)
        os.replace(temporary, path)

    print(json.dumps({"damage_features": feature_count, "red_triangles_by_voxel_size": totals}))


if __name__ == "__main__":
    main()
