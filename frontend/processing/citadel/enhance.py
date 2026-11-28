"""Geometry-preserving PBR presentation of the supplied Aleppo Citadel model.

No new architecture, damage, calibration or terrain measurements are invented.
The original asset, geographic metadata, QGIS inputs and city are read-only.
"""
import argparse
from datetime import datetime, timezone
import hashlib
import io
import json
from pathlib import Path
import re
import sys
import time

import numpy as np
from PIL import Image
import trimesh
from trimesh.visual.material import PBRMaterial
from trimesh.visual.texture import TextureVisuals


def digest(path):
    with Path(path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def triangle_digest(mesh):
    """Export-independent signature of ordered faces and their float32 positions."""
    return hashlib.sha256(np.asarray(mesh.triangles, dtype='<f4').tobytes()).hexdigest()


def material_from_record(folder, kind, record):
    maps = {}
    for channel in ('basecolor', 'normal', 'arm'):
        source = record['files'][channel]
        name = Path(source['file'])
        if name.name != str(name):
            raise ValueError(f'Unsafe material path: {name}')
        path = folder / name
        if digest(path) != source['sha256']:
            raise ValueError(f'Material checksum mismatch: {path}')
        with Image.open(path) as image:
            if max(image.size) > 4096 or min(image.size) < 256:
                raise ValueError(f'Unsupported material dimensions: {path}')
            maps[channel] = image.copy()
            maps[channel].format = image.format
    return PBRMaterial(name=kind, baseColorTexture=maps['basecolor'],
                       normalTexture=maps['normal'], metallicRoughnessTexture=maps['arm'],
                       occlusionTexture=maps['arm'], metallicFactor=0, roughnessFactor=1,
                       doubleSided=kind == 'stone')


def metric_uv_mesh(mesh, material, tile_metres):
    """Local X east, Y up, Z south. Preserve faces, position and source normals."""
    tile = np.asarray(tile_metres, dtype=float)
    if tile.shape != (2,) or not np.isfinite(tile).all() or np.any(tile <= 0):
        raise ValueError('Material repeat must have two positive metre dimensions')
    vertices = mesh.triangles.reshape(-1, 3).copy()
    normals = mesh.vertex_normals[mesh.faces].reshape(-1, 3).copy()
    axes = np.abs(mesh.face_normals).argmax(axis=1).repeat(3)
    uv = np.zeros((len(vertices), 2))
    for normal_axis, coordinates in ((0, (2, 1)), (1, (0, 2)), (2, (0, 1))):
        mask = axes == normal_axis
        uv[mask] = vertices[mask][:, coordinates] / tile
    output = trimesh.Trimesh(vertices=vertices, faces=np.arange(len(vertices)).reshape(-1, 3), process=False)
    output.vertex_normals = normals
    output.visual = TextureVisuals(uv=uv, material=material)
    output.merge_vertices(merge_tex=False, merge_norm=False)
    if triangle_digest(output) != triangle_digest(mesh):
        raise ValueError('Material assignment changed the architectural geometry')
    return output


def read_appearance(path):
    profile = json.loads(Path(path).read_text(encoding='utf-8'))
    if profile.get('version') != 1:
        raise ValueError('Unsupported citadel appearance version')
    for kind in ('stone', 'earth'):
        palette = profile[kind]
        if any(not re.fullmatch(r'#[0-9a-fA-F]{6}', palette[key]) for key in ('shadow', 'midtone', 'highlight')):
            raise ValueError(f'Invalid reference colour: {kind}')
        levels = np.asarray(palette['source_luminance'], dtype=float)
        if levels.shape != (3,) or not np.isfinite(levels).all() or not (0 <= levels[0] < levels[1] < levels[2] <= 1):
            raise ValueError(f'Invalid source luminance range: {kind}')
        for key in ('saturation', 'macro_variation', 'normal_strength', 'occlusion_strength'):
            if not 0 <= palette[key] <= 1:
                raise ValueError(f'Invalid appearance strength: {kind}/{key}')
        if not 1 <= palette['macro_metres'] <= 1000:
            raise ValueError(f'Invalid appearance patch size: {kind}')
    return profile


def generate(source, output, materials, appearance=None):
    started = time.perf_counter()
    source, output, materials = Path(source), Path(output), Path(materials)
    metadata_path = source / 'citadel.json'
    metadata = json.loads(metadata_path.read_text(encoding='utf-8'))
    asset = source / metadata['asset']
    source_hash = digest(asset)
    if source_hash != metadata['sha256']:
        raise ValueError('Original citadel asset differs from its metadata; inspect it before regeneration')
    catalog = json.loads((materials / 'manifest.json').read_text(encoding='utf-8'))
    if catalog.get('license') != 'CC0-1.0':
        raise ValueError('Missing material license/source manifest')
    colour_profile = read_appearance(appearance or Path(__file__).with_name('appearance.json'))
    original = trimesh.load(asset, force='scene')
    if set(original.geometry) != {'stone', 'earth'}:
        raise ValueError('Expected the existing stone/earth architectural asset')
    result = trimesh.Scene()
    geometry_checks = {}
    for node in original.graph.nodes_geometry:
        transform, key = original.graph[node]
        mesh = original.geometry[key].copy().apply_transform(transform)
        record = catalog['materials'][key]
        material = material_from_record(materials, key, record)
        converted = metric_uv_mesh(mesh, material, record['tile_metres'])
        geometry_checks[key] = {'triangles': len(mesh.faces), 'triangle_positions_sha256': triangle_digest(mesh)}
        result.add_geometry(converted, node_name=key, geom_name=key)
    binary = result.export(file_type='glb')
    result_hash = hashlib.sha256(binary).hexdigest()
    filename = f'enhanced-{result_hash[:12]}.glb'
    loaded = trimesh.load(file_obj=io.BytesIO(binary), file_type='glb', force='scene')
    for key, check in geometry_checks.items():
        if triangle_digest(loaded.geometry[key]) != check['triangle_positions_sha256']:
            raise ValueError(f'GLB export changed source faces: {key}')
    if not np.allclose(loaded.bounds, original.bounds, atol=.001):
        raise ValueError('Enhanced asset bounds changed')
    metadata.update(asset=filename, sha256=result_hash, glb_bytes=len(binary),
                    bounds_local=loaded.bounds.tolist(), mesh_count=len(loaded.geometry),
                    triangles=sum(len(mesh.faces) for mesh in loaded.geometry.values()),
                    vertices=sum(len(mesh.vertices) for mesh in loaded.geometry.values()))
    metadata['presentation'] = {
        'version': 1, 'variant': 'enhanced', 'geometry_unchanged': True,
        'source_asset_sha256': source_hash, 'capture_date': None,
        'current_condition_verified': False,
        'accuracy': 'Visual enhancement of the existing user model; current condition is not established by a recent survey.',
        'materials': catalog['materials'], 'geometry_checks': geometry_checks,
        'appearance': colour_profile,
    }
    metadata['seconds'] = round(time.perf_counter() - started, 3)
    material_sources = '\n'.join(f"- [{record['asset']}]({record['source']}) — {', '.join(record['authors'])}." for record in catalog['materials'].values())
    sources = ('# Citadel visual enhancement\n\n'
               'The original user-supplied architecture, every triangle, terrain surface and geographic '
               'registration are preserved. This is a material/UV presentation update, not a new '
               'photogrammetric scan or a verified representation of the current condition. '
               'No new damage or restoration geometry has been added.\n\n'
               f'Generic photographic PBR materials:\n\n{material_sources}\n\n'
               'These samples were not photographed at the citadel. '
               'The viewer grades the material colours toward the user-supplied frontal and aerial '
               'reference photographs: pale neutral limestone and muted grey-brown soil, with subtle '
               'surface colour variation. The appearance profile is stored in enhanced.json and '
               'applied by citadel-appearance.ts; opening the GLB alone in another viewer shows the '
               'ungraded source textures. This is artistic colour matching, not measured reflectance. '
               'Material license: [CC0](https://polyhaven.com/license). Original architectural model: '
               'haniissa, user-supplied, original rights retained; see [SOURCES.md](SOURCES.md).\n\n'
               'Full source URLs, SHA-256 checksums, physical texture repeats, and geometry preservation '
               'checks are recorded in enhanced.json. The original citadel.glb and citadel.json are '
               'retained and are available with the Before enhancement control.\n\n'
               'Regenerate from the repository root:\n\n```powershell\n'
               'node processing/citadel/fetch_materials.mjs\n'
               'processing/.venv/Scripts/python processing/citadel/enhance.py\n```\n')
    output.mkdir(parents=True, exist_ok=True)
    destination = output / filename
    if destination.exists() and digest(destination) != result_hash:
        raise ValueError('Content-addressed output collision; existing file preserved')
    if not destination.exists():
        temporary = output / (filename + '.part')
        temporary.write_bytes(binary)
        temporary.replace(destination)
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    for name, content in [('enhanced.json', json.dumps(metadata, ensure_ascii=False, indent=2) + '\n'),
                          ('ENHANCEMENT.md', sources)]:
        destination = output / name
        if destination.exists():
            backup = output / f'{name}.backup-{stamp}'
            backup.write_bytes(destination.read_bytes())
        temporary = output / (name + '.part')
        temporary.write_text(content, encoding='utf-8')
        temporary.replace(destination)
    return {key: metadata[key] for key in ('asset', 'glb_bytes', 'triangles', 'mesh_count', 'seconds', 'sha256')}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', default='public/citadel')
    parser.add_argument('--output', default='public/citadel')
    parser.add_argument('--materials', default=str(Path(__file__).with_name('materials')))
    parser.add_argument('--appearance', default=str(Path(__file__).with_name('appearance.json')))
    args = parser.parse_args()
    try:
        print(json.dumps(generate(args.source, args.output, args.materials, args.appearance), indent=2))
    except (OSError, ValueError, KeyError) as error:
        print(f'Citadel enhancement failed: {error}', file=sys.stderr)
        raise SystemExit(1)
