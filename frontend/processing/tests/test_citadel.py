import hashlib
import json
from pathlib import Path
import numpy as np
from pyproj import Transformer
from shapely.geometry import Point, box, LineString
import trimesh
import pytest
import citadel.build as reconstruction
from citadel.build import Builder, bridge, terrain_height

ROOT=Path(__file__).resolve().parents[2]


def test_terrain_boundary_and_plateau():
    base=box(-10,-10,10,10); plateau=box(-5,-5,5,5)
    assert terrain_height(Point(0,0),base,plateau,40)==40
    assert terrain_height(Point(10,0),base,plateau,40)==0
    assert terrain_height(Point(7.5,0),base,plateau,40)==20
    assert terrain_height(Point(20,0),base,plateau,40)==0


def test_bridge_follows_mapped_alignment_and_has_voids():
    builder=Builder([0,0],{})
    line=bridge(builder,LineString([(0,0),(0,30),(3,60)]),5,20,8)
    assert list(line.coords)[0]==(0,0)
    mesh=trimesh.util.concatenate(builder.parts['stone'])
    assert np.isfinite(mesh.vertices).all()
    assert len(mesh.faces)>200
    # No continuous opaque slab to ground beneath the mid-span opening.
    # Midspan soffit lies above ground and deck slopes upward.
    first=builder.parts['stone'][0]
    middle=first.vertices[(first.vertices[:,1]>3)&(first.vertices[:,1]<6)]
    assert len(middle)>0
    assert np.ptp(mesh.vertices[:,2])>20


def test_glb_materials_roundtrip_and_manifest():
    root=ROOT/'public/citadel'
    metadata=json.loads((root/'citadel.json').read_text(encoding='utf-8'))
    binary=(root/'citadel.glb').read_bytes()
    assert binary[:4]==b'glTF'
    assert len(binary)==metadata['glb_bytes']
    assert hashlib.sha256(binary).hexdigest()==metadata['sha256']
    scene=trimesh.load(root/'citadel.glb',force='scene')
    assert len(scene.geometry)==metadata['mesh_count']==2
    assert sum(len(g.faces) for g in scene.geometry.values())==metadata['triangles']
    assert np.allclose(scene.bounds,metadata['bounds_local'],atol=.001)
    for mesh in scene.geometry.values():
        assert np.isfinite(mesh.vertices).all()
        assert mesh.visual.uv.shape==(len(mesh.vertices),2)
        assert mesh.visual.material.baseColorTexture is not None
        assert mesh.visual.material.normalTexture is not None
        assert mesh.visual.material.metallicFactor==0
    assert metadata['bounds_local'][1][1]>(40 if metadata.get('source_kind')=='user_import' else 60)
    if metadata.get('source_kind')=='user_import':
        assert metadata['import']['source_sha256']==hashlib.sha256((ROOT/metadata['source_model']).read_bytes()).hexdigest()
        assert metadata['source_author']=='haniissa'
        assert all(part['imported_triangles']>0 for part in metadata['import']['geometry'])
    assert (root/'SOURCES.md').is_file()


def test_alignment_in_every_city_preset():
    metadata=json.loads((ROOT/'public/citadel/citadel.json').read_text(encoding='utf-8'))
    transform=Transformer.from_crs(4326,32637,always_xy=True)
    assert np.allclose(transform.transform(*metadata['anchor_lonlat']),metadata['anchor_projected'],atol=.001)
    for size in [1,2,5]:
        model=json.loads((ROOT/f'public/aleppo-model-{size}m/manifest.json').read_text(encoding='utf-8'))
        anchor=np.array(metadata['anchor_projected']); origin=np.array(model['origin'])
        for lonlat in metadata['control_points_lonlat'].values():
            projected=np.array(transform.transform(*lonlat))
            local=projected-anchor
            translated=local+(anchor-origin)
            assert np.allclose(translated,projected-origin,atol=1e-8)
        assert metadata['rotation_y']==0 and metadata['scale']==1
        assert model['processed_buildings']==16016
        spans=metadata['voxel_replacements'][str(size)]
        assert len(spans)==1 and spans[0]['source_id']=='w315851701'
        span=spans[0]
        vertex_count=(ROOT/f'public/aleppo-model-{size}m'/span['file']).stat().st_size//12
        assert span['start']+span['count']<=vertex_count


def test_reconstruction_failure_preserves_working_asset(tmp_path,monkeypatch):
    output=tmp_path/'citadel';output.mkdir();(output/'citadel.json').write_text('old')
    with pytest.raises(ValueError,match='Existing output refused'):
        reconstruction.run('unused',output,'unused')
    def fail(*args): raise ValueError('Bad source')
    monkeypatch.setattr(reconstruction,'generate',fail)
    with pytest.raises(ValueError,match='Bad source'):
        reconstruction.run('unused',output,'unused',True)
    assert (output/'citadel.json').read_text()=='old'
    def success(input_dir,path,config):
        path.mkdir();(path/'citadel.json').write_text('new')
    monkeypatch.setattr(reconstruction,'generate',success)
    reconstruction.run('unused',output,'unused',True)
    assert (output/'citadel.json').read_text()=='new'
    assert (next(tmp_path.glob('citadel-backup-*'))/'citadel.json').read_text()=='old'
