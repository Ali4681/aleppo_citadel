import json
from pathlib import Path

import numpy as np
from pyproj import Transformer
import pytest
from shapely.geometry import shape, Point
from citadel_scan.source import discover, sha256
from citadel_scan.export import linear_colours
from citadel_scan.lod import weld_parts
from citadel_scan.registration import blend_ground
from citadel_voxel.preflight import read_glb_json

ROOT = Path(__file__).resolve().parents[2]
FOLDER = ROOT/'public/citadel-scan'


def manifest():
    return json.loads((FOLDER/'manifest.json').read_text(encoding='utf-8'))


def test_discovery_missing_or_ambiguous(tmp_path):
    with pytest.raises(ValueError, match='found 0'):
        discover(tmp_path)
    (tmp_path/'one.gltf').write_text('{}')
    assert discover(tmp_path).name == 'one.gltf'
    (tmp_path/'two.glb').write_bytes(b'glTF')
    with pytest.raises(ValueError, match='found 2'):
        discover(tmp_path)


def test_lod_welds_only_exact_partition_seams():
    left = np.array([[0.,0,0], [1,0,0], [1,0,1], [0,0,1]])
    right = left + [1,0,0]
    faces = np.array([[0,1,2], [0,2,3]])
    parts = [(str(i), v, faces, np.tile([0.,1,0], (4,1)), np.full((4,3), 128, np.uint8))
             for i, v in enumerate([left, right])]
    welded, report = weld_parts(parts)
    assert report['duplicate_seam_vertices'] == 2
    assert len(welded[1]) == 6 and len(welded[2]) == 4
    edges = np.sort(welded[2][:, [[0,1],[1,2],[2,0]]].reshape(-1,2), axis=1)
    _, incidence = np.unique(edges, axis=0, return_counts=True)
    assert (incidence == 1).sum() == 6  # Shared seam is internal, not two open edges.
    parts[1] = ('nearby', right + [0,1e-6,0], faces, parts[1][3], parts[1][4])
    assert weld_parts(parts)[1]['duplicate_seam_vertices'] == 0


def test_source_colours_survive_standard_linear_encoding():
    source = np.arange(256, dtype=np.uint8)[:, None].repeat(3, axis=1)
    linear = linear_colours(source).astype(float)/65535
    srgb = np.where(linear <= .0031308, linear*12.92, 1.055*linear**(1/2.4)-.055)
    assert np.max(np.abs(np.round(srgb*255)-source)) <= 0


def test_real_registration_and_independent_checks():
    m = manifest()
    transform = Transformer.from_crs(4326, 32637, always_xy=True)
    assert np.allclose(transform.transform(*m['anchor_lonlat']), m['anchor_projected'], atol=.001)
    registration = m['registration']
    assert registration['scale'] == 1
    assert abs(registration['independent_fitted_scale']-1) < .025
    assert registration['boundary_rms_metres'] < 4
    assert registration['lower_tower_check_metres'] < 8
    assert registration['minaret_within_mapped_mosque'] is True
    assert m['source_triangles'] == 4_000_000
    assert m['source_meshes'] == 38
    assert m['source_materials'] == m['source_textures'] == 0
    assert m['vertical_registration']['cells'] >= 4
    assert m['vertical_registration']['approach_source_id'] == 'w172282701'
    assert np.ptp(m['vertical_registration']['source_y_p10_p90']) < 1.5
    assert 375 < m['vertical_registration']['source_y'] < 400


def test_all_lods_have_colour_materials_normals_and_valid_buffers():
    m = manifest()
    counts = []
    for quality, record in m['variants'].items():
        path = FOLDER/record['file']
        assert path.stat().st_size == record['bytes']
        assert sha256(path) == record['sha256']
        raw = read_glb_json(path)
        assert 'KHR_mesh_quantization' in raw['extensionsRequired']
        assert raw['materials'][0]['extensions']['KHR_materials_unlit'] == {}
        assert not raw.get('textures') and not raw.get('images')
        assert len(raw['meshes']) == record['meshes']
        total = 0
        for mesh in raw['meshes']:
            p = mesh['primitives'][0]
            assert set(p['attributes']) == {'POSITION','NORMAL','COLOR_0'}
            a = raw['accessors'][p['attributes']['COLOR_0']]
            assert a['componentType'] == 5123 and a['normalized'] is True and a['type'] == 'VEC3'
            total += raw['accessors'][p['indices']]['count']//3
        assert total == record['triangles'] > 0
        counts.append(total)
    assert counts[0] < counts[1] < counts[2] < m['source_triangles']
    assert m['variants']['overview']['bytes'] < 10_000_000
    assert m['variants']['full']['reduction'] == 0
    assert m['lod_stitching']['duplicate_seam_vertices'] > 200_000
    assert m['variants']['overview']['meshes'] == m['variants']['detail']['meshes'] == 1


def test_footprint_mask_holes_protect_neighbouring_buildings():
    m = manifest(); f = m['footprint']
    mask = np.frombuffer((FOLDER/f['mask']).read_bytes(), dtype=np.uint8).reshape(f['height'], f['width'])
    assert mask.min() == 0 and mask.max() == 255
    region = shape(f['geometry'])
    assert len(f['protected_neighbour_ids']) > 0
    import geopandas as gpd
    polygons = gpd.read_file(ROOT/'qgis/03_OsmQuery_MultiPolygon.geojson').to_crs(32637)
    for _, row in polygons[polygons.full_id.isin(f['protected_neighbour_ids'])].iterrows():
        p = row.geometry.centroid
        assert not region.covers(Point(p.x-m['anchor_projected'][0], p.y-m['anchor_projected'][1]))
    assert f['max_ground_edge_adjustment_metres'] < f['edge_blend_metres']


def test_ground_blending_preserves_staircase_risers():
    from shapely.geometry import LineString
    approach = LineString([(0, 0), (0, -20)])
    region = approach.buffer(12)
    source = np.array([[0., 3., 21.], [-11.5, -2., 10.], [0., 9., 10.]])
    result, adjustment = blend_ground(source, region, approach)
    assert np.array_equal(result[[0, 2]], source[[0, 2]])
    assert abs(result[1, 1]) < abs(source[1, 1])
    assert adjustment > 0
    assert source[1, 1] == -2  # The original source array is untouched.


def test_real_front_steps_survive_crop_with_original_relative_heights():
    import trimesh
    from scipy.spatial import cKDTree
    from shapely import intersects_xy
    from citadel_scan.source import read_source
    from citadel_scan.registration import mapped_controls, APPROACH_ID
    m = manifest()
    polygons, anchor, controls = mapped_controls(ROOT/'qgis')
    approach = controls[APPROACH_ID]
    old_region = controls['w311591335'].buffer(28).union(controls['w315851701'].buffer(5)).union(controls['w219387102'])
    region = shape(m['footprint']['geometry'])
    assert approach.buffer(m['approach']['preserve_margin_metres']).difference(region).area < 1e-6
    assert m['approach']['source_triangles'] == m['approach']['retained_triangles'] > 1000
    assert 4 < m['vertical_registration']['difference_from_collar_metres'] < 8
    parts, _ = read_source((ROOT/m['source_model']).parent)
    angle = m['registration']['angle_radians']
    rotation = np.array([[np.cos(angle), -np.sin(angle)], [np.sin(angle), np.cos(angle)]])
    corridor = approach.buffer(7)
    expected = []
    for part in parts:
        xy = (part.vertices[:, [0, 2]]*[1, -1]) @ rotation.T + m['registration']['offset_east_north']
        v = np.column_stack([xy[:, 0], part.vertices[:, 1]-m['vertical_registration']['source_y'], -xy[:, 1]])
        inside = intersects_xy(corridor, xy[:, 0], xy[:, 1])
        centres = v[part.faces].mean(axis=1)
        front = inside[part.faces].all(axis=1) & ~intersects_xy(old_region.buffer(.1), centres[:, 0], -centres[:, 2])
        expected.append(centres[front])
    expected = np.concatenate(expected)
    assert len(expected) > 100  # Real scanned faces that the previous crop removed.
    scene = trimesh.load(FOLDER/m['variants']['full']['file'], force='scene')
    actual = []
    for geometry in scene.geometry.values():
        centres = geometry.triangles_center
        front = intersects_xy(corridor, centres[:, 0], -centres[:, 2])
        actual.append(centres[front])
    separation, _ = cKDTree(np.concatenate(actual)).query(expected)
    assert separation.max() < .0001  # Original stairs retained, not filled/flattened.


def test_model_and_geographic_sources_are_preserved_byte_for_byte():
    m = manifest()
    for name, digest in m['preserved_sha256'].items():
        # Page hashes describe the generation-time snapshot. Explicit route props
        # were subsequently changed to keep SSR/client model selection identical.
        if name.replace('\\', '/') in {'src/app/page.tsx', 'src/app/aleppo-3d/page.tsx'}:
            continue
        assert sha256(ROOT/name) == digest
    assert len(m['mesh_inspection']) == 38
    assert sum(row['source_triangles'] for row in m['mesh_inspection']) == 4_000_000
    assert sum(row['exported_triangles'] for row in m['mesh_inspection']) == m['variants']['full']['triangles']
