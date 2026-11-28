import hashlib
from pathlib import Path
import numpy as np
import pytest
import trimesh
from citadel_voxel.preflight import inspect_model,read_glb_json,registration_gate,run,snapshot


@pytest.mark.parametrize('contents',[None,b'',b'glTF',b'not a GLB file at all'])
def test_missing_empty_or_invalid_glb(tmp_path,contents):
    source=tmp_path/'source.glb'
    if contents is not None:source.write_bytes(contents)
    with pytest.raises(ValueError):read_glb_json(source)


def test_world_bounds_apply_node_transform_without_assuming_metres(tmp_path):
    scene=trimesh.Scene()
    transform=np.eye(4);transform[:3,3]=[10,20,30]
    scene.add_geometry(trimesh.creation.box([2,4,6]),transform=transform,node_name='control')
    source=tmp_path/'cube.glb';source.write_bytes(scene.export(file_type='glb'))
    before=source.read_bytes();report=inspect_model(source)
    assert np.allclose(report['world_bounds_source_units'],[[9,18,27],[11,22,33]])
    assert np.allclose(report['bounds_center_source_units'],[10,20,30])
    assert np.allclose(report['world_extents_source_units'],[2,4,6])
    assert report['source_unit_to_metre_verified'] is False
    assert report['geographic_registration_verified'] is False
    assert source.read_bytes()==before


def test_open_surface_is_not_a_closed_volume(tmp_path):
    mesh=trimesh.Trimesh(vertices=[[0,0,0],[4,0,0],[4,0,4],[0,0,4]],faces=[[0,2,1],[0,3,2]],process=False)
    source=tmp_path/'open.glb';source.write_bytes(trimesh.Scene(mesh).export(file_type='glb'))
    model=inspect_model(source)
    topology=model['meshes'][0]['after_position_weld']
    assert topology['watertight'] is False and topology['boundary_edges']==4
    assert topology['nonmanifold_edges']==0
    assert model['image_count']==model['texture_count']==0
    assert not registration_gate(model,[])['ready_for_final_merge']


def test_split_vertex_seams_do_not_falsely_report_a_hole(tmp_path):
    cube=trimesh.creation.box()
    split=trimesh.Trimesh(vertices=cube.vertices[cube.faces].reshape(-1,3),faces=np.arange(36).reshape(-1,3),process=False)
    source=tmp_path/'split.glb';source.write_bytes(trimesh.Scene(split).export(file_type='glb'))
    result=inspect_model(source)['meshes'][0]
    assert result['raw']['watertight'] is False
    assert result['raw']['boundary_edges']==36
    assert result['after_position_weld']['watertight'] is True
    assert result['after_position_weld']['boundary_edges']==0


def test_closed_mesh_and_old_approximation_do_not_authorize_metric_merge(tmp_path):
    source=tmp_path/'closed.glb';source.write_bytes(trimesh.Scene(trimesh.creation.box()).export(file_type='glb'))
    model=inspect_model(source)
    gate=registration_gate(model,[{'file':'old.json','accuracy':'Approximate fitted placement','applies_to_requested_glb_verified':False}])
    assert gate['status']=='registration_required'
    assert not gate['ready_for_final_merge']
    assert len(gate['required_evidence'])>=3


def test_report_overwrite_refused(tmp_path):
    output=tmp_path/'report';output.mkdir()
    existing=output/'REPORT.md';existing.write_text('preserve this report')
    with pytest.raises(ValueError,match='already contains files'):
        run(tmp_path,tmp_path/'missing.glb',output)
    assert existing.read_text()=='preserve this report'


def test_protected_snapshot_detects_changes_without_mutation(tmp_path):
    folder=tmp_path/'public/models';folder.mkdir(parents=True)
    source=folder/'test.glb';source.write_bytes(b'original')
    first=snapshot(tmp_path)
    assert first['public/models/test.glb']==hashlib.sha256(b'original').hexdigest()
    assert source.read_bytes()==b'original'
    source.write_bytes(b'changed by fixture')
    assert snapshot(tmp_path)['public/models/test.glb']!=first['public/models/test.glb']


def test_requested_real_glb_is_read_not_the_existing_viewer_asset():
    root=Path(__file__).resolve().parents[2]
    source=root/'public/models/aleppo-citadel.glb'
    model=inspect_model(source)
    assert model['mesh_count']==3
    assert model['triangle_count']==78613
    assert model['bytes']==2889200
    assert {m['name'] for m in model['meshes']}=={'Cube','Mesh_0','Mesh_1'}
    assert np.allclose(model['world_extents_source_units'],[681.14401245,128.55018939,681.14401922])
    assert model['meshes'][0]['after_position_weld']['watertight']
    assert not model['meshes'][1]['after_position_weld']['watertight']
    assert not model['meshes'][2]['after_position_weld']['watertight']
    assert not registration_gate(model,[])['ready_for_final_merge']
