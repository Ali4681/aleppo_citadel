import hashlib
import json
from pathlib import Path

import numpy as np
import pytest
import trimesh
from citadel.enhance import digest, material_from_record, metric_uv_mesh, triangle_digest

ROOT = Path(__file__).resolve().parents[2]


def test_material_projection_preserves_negative_coordinates_and_arch_opening():
    # A sparse lintel on two supports: changing its material must leave the void.
    parts = [trimesh.creation.box(extents=[2, 5, 2], transform=trimesh.transformations.translation_matrix([x, 0, 0])) for x in [-4, 4]]
    parts.append(trimesh.creation.box(extents=[10, 1, 2], transform=trimesh.transformations.translation_matrix([0, 3, 0])))
    source = trimesh.util.concatenate(parts)
    result = metric_uv_mesh(source, trimesh.visual.material.PBRMaterial(), [2, 2])
    assert np.array_equal(source.triangles, result.triangles)
    assert np.array_equal(source.bounds, result.bounds)
    assert np.isfinite(result.visual.uv).all()
    assert np.ptp(result.visual.uv) > 1
    assert np.any(result.visual.uv < 0)
    assert len(result.faces) == len(source.faces)


@pytest.mark.parametrize('tile', [[0, 1], [-1, 2], [float('nan'), 1], [1]])
def test_invalid_material_scale_is_rejected(tile):
    with pytest.raises(ValueError, match='positive metre'):
        metric_uv_mesh(trimesh.creation.box(), None, tile)


def test_missing_or_modified_material_is_rejected(tmp_path):
    with pytest.raises(FileNotFoundError):
        material_from_record(tmp_path, 'stone', {'files': {'basecolor': {'file': 'missing.jpg', 'sha256': 'x'}}})
    (tmp_path/'wrong.jpg').write_bytes(b'bad')
    with pytest.raises(ValueError, match='checksum mismatch'):
        material_from_record(tmp_path, 'stone', {'files': {'basecolor': {'file': 'wrong.jpg', 'sha256': 'x'}}})


def test_real_export_preserves_every_source_triangle_and_registration():
    folder = ROOT/'public/citadel'
    original_meta = json.loads((folder/'citadel.json').read_text(encoding='utf-8'))
    enhanced_meta = json.loads((folder/'enhanced.json').read_text(encoding='utf-8'))
    original = trimesh.load(folder/original_meta['asset'], force='scene')
    enhanced = trimesh.load(folder/enhanced_meta['asset'], force='scene')
    assert enhanced_meta['triangles'] == original_meta['triangles'] == 77076
    assert enhanced_meta['glb_bytes'] == (folder/enhanced_meta['asset']).stat().st_size
    assert enhanced_meta['glb_bytes'] < 15_000_000
    assert digest(folder/enhanced_meta['asset']) == enhanced_meta['sha256']
    assert enhanced_meta['presentation']['current_condition_verified'] is False
    for key in ['anchor_projected', 'anchor_lonlat', 'import', 'voxel_replacements', 'landmark_positions', 'configuration']:
        assert enhanced_meta[key] == original_meta[key]
    assert np.allclose(original.bounds, enhanced.bounds, atol=.001)
    assert set(original.geometry) == set(enhanced.geometry)
    for key, mesh in enhanced.geometry.items():
        assert triangle_digest(mesh) == triangle_digest(original.geometry[key])
        assert mesh.visual.material.baseColorTexture is not None
        assert mesh.visual.material.normalTexture is not None
        assert mesh.visual.material.metallicRoughnessTexture is not None
        assert mesh.visual.material.occlusionTexture is not None
        assert np.isfinite(mesh.visual.uv).all()


def test_original_assets_are_preserved():
    known = {'public/citadel/citadel.glb': 'c6a80fd3f8c0ee4cca64291bfeccdbe71c87eb842a464700224a355b2323fccc',
             'public/citadel/citadel.json': '9f907f827ec6a5d4f0e781ad9a028e2ac1683356084eb20e826295964efed402',
             'public/models/aleppo-citadel.glb': '0bacf34670d058d4f7c61b5aa35538def292adf33dcb5b50bcf144a127891f2a',
             'Aleppo_Castle-6f129c1d/Aleppo_Castle.gltf': '3a1fef5c39dfa4ba78707d87b894650fc08680b623df1bf8d27b3b74bac57e5f'}
    for filename, expected in known.items():
        assert hashlib.sha256((ROOT/filename).read_bytes()).hexdigest() == expected
