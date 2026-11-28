"""Discover/recover/register the local survey model; never downloads a model."""
import argparse
from datetime import datetime, timezone
import gc
import json
from pathlib import Path
import shutil
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import fast_simplification
import geopandas as gpd
import numpy as np
from pyproj import Transformer
from scipy.spatial import cKDTree
from shapely import intersects_xy
from shapely.geometry import mapping
from citadel_scan.source import read_source, discover, sha256
from citadel_scan.registration import (mapped_controls, fit_registration, integration_region, ground_reference,
                                      blend_ground, APPROACH_ID, APPROACH_CROP_MARGIN,
                                      APPROACH_PRESERVE_MARGIN, GROUND_BLEND_METRES)
from citadel_scan.export import write_glb
from citadel_scan.lod import weld_parts


def compact(vertices, faces, normals, rgb):
    used, inverse = np.unique(faces, return_inverse=True)
    return vertices[used], inverse.reshape(-1, 3), normals[used], rgb[used]


def run(source_root, output, qgis):
    started = time.perf_counter()
    source_root, output, qgis = Path(source_root), Path(output), Path(qgis)
    source = discover(source_root)
    info_path = source_root/'info.json'
    protected = {str(path): sha256(path) for path in [source, info_path, source_root/'file.osgjs', source_root/'model_file.bin',
                 Path('src/app/page.tsx'), Path('src/app/aleppo-3d/page.tsx'), *qgis.glob('*.geojson')]}
    print('Inspecting local model and restoring original vertex colours...', flush=True)
    parts, info = read_source(source_root)
    all_vertices = np.concatenate([part.vertices for part in parts])
    polygons, anchor, controls = mapped_controls(qgis)
    registration, xy = fit_registration(all_vertices, controls)
    print(f"Map fit RMS: {registration['boundary_rms_metres']:.3f} m; rigid scale 1; fitted scale check {registration['independent_fitted_scale']:.6f}", flush=True)
    region, neighbours = integration_region(polygons, anchor, controls)
    approach = controls[APPROACH_ID]
    vertical, vertical_report = ground_reference(all_vertices, xy, controls['w311591335'], approach)
    rotation = registration['angle_radians']
    normal_rotation = np.array([[np.cos(rotation), 0, np.sin(rotation)], [0, 1, 0], [-np.sin(rotation), 0, np.cos(rotation)]])
    cropped, records, cursor = [], [], 0
    approach_counts = {'source_triangles': 0, 'retained_triangles': 0}
    max_seam = 0.
    for part in parts:
        local = xy[cursor:cursor+len(part.vertices)]; cursor += len(part.vertices)
        vertices = np.column_stack([local[:, 0], part.vertices[:, 1]-vertical, -local[:, 1]])
        centres = local[part.faces].mean(axis=1)
        keep = intersects_xy(region, centres[:, 0], centres[:, 1])
        on_approach = intersects_xy(approach.buffer(APPROACH_PRESERVE_MARGIN), centres[:, 0], centres[:, 1])
        approach_counts['source_triangles'] += int(on_approach.sum())
        approach_counts['retained_triangles'] += int((keep & on_approach).sum())
        faces = part.faces[keep]
        if not len(faces):
            records.append({'name': part.name, 'source_triangles': len(part.faces), 'exported_triangles': 0})
            continue
        v, f, n, rgb = compact(vertices, faces, part.normals @ normal_rotation.T, part.rgb)
        v, seam = blend_ground(v, region, approach)
        max_seam = max(max_seam, seam)
        cropped.append((part.name, v, f, n, rgb))
        raw_norms = np.linalg.norm(part.normals, axis=1)
        records.append({'name': part.name, 'source_vertices': len(part.vertices), 'source_triangles': len(part.faces),
                        'exported_triangles': len(f), 'bounds': [part.vertices.min(axis=0).tolist(), part.vertices.max(axis=0).tolist()],
                        'finite': bool(np.isfinite(part.vertices).all()), 'colour_vertices': len(part.rgb),
                        'normal_lengths_min_max': [float(raw_norms.min()), float(raw_norms.max())]})
    if not cropped:
        raise ValueError('Registered crop is empty')
    if approach_counts['source_triangles'] == 0 or approach_counts['source_triangles'] != approach_counts['retained_triangles']:
        raise ValueError(f'Entrance approach was clipped: {approach_counts}')
    vertices = np.concatenate([p[1] for p in cropped])
    all_count = sum(len(p.faces) for p in parts)
    metadata = {'version': 1, 'source_kind': 'local_scan', 'source_model': source.as_posix(), 'source_author': info.get('author'),
                'source_info': info, 'source_bytes': source.stat().st_size, 'source_triangles': all_count,
                'source_meshes': len(parts), 'source_materials': 0, 'source_textures': 0, 'source_uv_sets': 0,
                'source_colour_recovery': 'RGB recovered from all 38 OSG vertex arrays in local model_file.bin; zero fourth byte is padding, not opacity.',
                'source_bounds': [all_vertices.min(axis=0).tolist(), all_vertices.max(axis=0).tolist()],
                'source_center': ((all_vertices.min(axis=0)+all_vertices.max(axis=0))/2).tolist(),
                'capture_date_reported_by_author': '2026-05-20', 'crs': 'EPSG:32637', 'units': 'metres',
                'anchor_projected': anchor.tolist(), 'anchor_lonlat': list(Transformer.from_crs(32637,4326,always_xy=True).transform(*anchor)),
                'world_axes': 'X=easting-anchor; Y=source_y-street_datum; Z=-(northing-anchor)',
                'registration': registration, 'vertical_registration': vertical_report,
                'bounds_local': [vertices.min(axis=0).tolist(), vertices.max(axis=0).tolist()],
                'focus_local': [0, float(np.median(vertices[:, 1])), 0], 'detail_focus_local': [-83, float(np.median(vertices[:, 1]))+5.5, 95],
                'approach': {'source_id': APPROACH_ID, 'geometry': mapping(approach),
                             'crop_margin_metres': APPROACH_CROP_MARGIN, 'preserve_margin_metres': APPROACH_PRESERVE_MARGIN,
                             **approach_counts},
                'footprint': {'geometry': mapping(region), 'protected_neighbour_ids': neighbours, 'edge_blend_metres': GROUND_BLEND_METRES,
                              'max_ground_edge_adjustment_metres': max_seam},
                'mesh_inspection': records, 'variants': {}, 'voxel_replacements': {}, 'landmark_positions': [],
                'accuracy': 'Author-reported aerial capture 2026-05-20. Rigid registration to supplied OSM, with reported map-fit residuals; unspecified source vertical datum, aligned to flat city street datum.',
                'license': 'User-provided source; Abdul Majid Al Shehabi, M.Sc., all rights reserved. No new redistribution license asserted.'}
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    stage = output.with_name(output.name+'-staging-'+stamp); stage.mkdir(parents=True)
    # Coverage has the same world-local axes as exported geometry, including holes.
    west, south, east, north = region.bounds
    width = height = 1024
    xs = west + (np.arange(width)+.5)*(east-west)/width
    zs = -north + (np.arange(height)+.5)*(north-south)/height
    xx, zz = np.meshgrid(xs, zs)
    mask = intersects_xy(region.buffer(-.6), xx, -zz).astype(np.uint8)*255
    (stage/'footprint.bin').write_bytes(mask.tobytes())
    mask_name = 'footprint-'+sha256(stage/'footprint.bin')[:12]+'.bin'
    (stage/'footprint.bin').rename(stage/mask_name)
    metadata['footprint'].update(mask=mask_name, width=width, height=height, bounds_local=[west, -north, east, -south])
    point_frame = gpd.read_file(qgis/'01_OsmQuery_Point.geojson').to_crs(32637)
    tree = cKDTree(vertices[:, [0, 2]])
    for _, row in point_frame.iterrows():
        local = [row.geometry.x-anchor[0], -(row.geometry.y-anchor[1])]
        if region.covers(__import__('shapely').geometry.Point(local[0], -local[1])):
            _, indices = tree.query(local, k=12)
            metadata['landmark_positions'].append({'source_id': str(row.full_id), 'position': [local[0], float(np.median(vertices[indices,1]))+8, local[1]]})
    del all_vertices, xy, parts, vertices, tree
    gc.collect()
    connected, metadata['lod_stitching'] = weld_parts(cropped)
    print(json.dumps(metadata['lod_stitching']), flush=True)
    for quality, reduction in [('overview', .85), ('detail', .45), ('full', 0)]:
        selected, errors = [], []
        print(f'Exporting {quality}...', flush=True)
        for name, v, f, normals, rgb in ([connected] if reduction else cropped):
            if reduction and len(f) > 500:
                positions, faces = fast_simplification.simplify(v, f, target_reduction=reduction, agg=5)
                error, closest = cKDTree(v).query(positions)
                errors.extend(error[::max(1,len(error)//2000)].tolist())
                selected.append((name, positions, faces, normals[closest], rgb[closest]))
            else:
                selected.append((name, v, f, normals, rgb))
        filename = f'citadel-{quality}.glb'; write_glb(stage/filename, selected)
        content_hash = sha256(stage/filename)
        named = f'citadel-{quality}-{content_hash[:12]}.glb'
        (stage/filename).rename(stage/named); filename = named
        metadata['variants'][quality] = {'file': filename, 'bytes': (stage/filename).stat().st_size, 'sha256': sha256(stage/filename),
                                         'triangles': sum(len(p[2]) for p in selected), 'meshes': len(selected), 'reduction': reduction,
                                         'nearest_source_vertex_p95_metres': float(np.quantile(errors, .95)) if errors else 0}
        print(json.dumps(metadata['variants'][quality]), flush=True)
    metadata['duration_seconds'] = round(time.perf_counter()-started, 3)
    metadata['preserved_sha256'] = protected
    for path, value in protected.items():
        if sha256(path) != value:
            raise ValueError(f'Protected input changed: {path}')
    (stage/'manifest.json').write_text(json.dumps(metadata, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
    (stage/'SOURCES.md').write_text('# Local Citadel scan\n\nUser-provided model by Abdul Majid Al Shehabi (shehabi77). '
        'Author reports aerial capture on 20 May 2026. All original rights retained. Source model and sidecars are read-only. '
        'The GLTF converter dropped vertex colours; original local RGB arrays were restored, converted from sRGB to linear '
        '16-bit RGB and exported as unlit photographic vertex colours. No image textures exist in this source. '
        'Original absolute vertical datum is unspecified. Geometry is rigidly registered to mapped crest/gate outlines, '
        'with a withheld lower-tower and minaret check. See manifest.json for actual residuals. '
        'Crop retains the complete mapped entrance steps corridor and protects neighbouring mapped buildings. '
        'The street beyond the entrance supplies the relative flat-city datum. Only low ground in a 16 m boundary '
        'collar is blended; the entrance steps corridor retains its scanned heights. No existing city or source data is modified. '
        'Overview/detail are explicitly simplified; full retains all faces in the integration crop. '
        'The original 4-million-face local source remains unchanged.\n', encoding='utf-8')
    output.mkdir(parents=True, exist_ok=True)
    for path in list(stage.iterdir()):
        destination = output/path.name
        if destination.exists():
            if sha256(destination) == sha256(path):
                path.unlink()  # Identical temporary output owned by this run.
                continue
            if path.name not in ['manifest.json', 'SOURCES.md']:
                raise ValueError(f'Existing asset differs; refusing replacement: {destination}')
            shutil.copy2(destination, destination.with_name(destination.name+'.backup-'+stamp))
        path.replace(destination)
    stage.rmdir()
    return metadata


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', default='sketchfab-cli/downloads/Citadel_of_Aleppo____قلعة_حلب-d7a4b94f')
    parser.add_argument('--output', default='public/citadel-scan')
    parser.add_argument('--qgis', default='qgis')
    args = parser.parse_args()
    try:
        result = run(args.input, args.output, args.qgis)
        print(json.dumps({'duration_seconds': result['duration_seconds'], 'variants': result['variants']}, indent=2))
    except (ValueError, OSError, KeyError) as error:
        print(f'Local scan preparation failed: {error}', file=sys.stderr); raise SystemExit(1)
