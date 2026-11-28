import hashlib
import json
from pathlib import Path
import sys
import numpy as np
import pytest
from shapely.geometry import Point, Polygon, shape
import trimesh

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from grand_mosque.build import pointed_opening, wall_mesh, run


def test_real_open_arch_not_solid_wall():
    mesh,_=wall_mesh([0,0],[10,0],9,.6,2,4,7)
    # No front/back triangle may obstruct the middle of the open passage.
    for triangle in mesh.triangles:
        projected=Polygon(triangle[:,[0,2]])
        if projected.area>1e-9:
            assert not projected.contains(Point(2.5,2))
    assert np.allclose(mesh.bounds[:,2],[0,9])
    assert mesh.is_watertight


def test_pointed_arch_shape():
    opening=pointed_opening(0,4,4,7)
    assert opening.is_valid
    assert opening.contains(Point(2,6.8))
    assert not opening.contains(Point(.1,6.8))


def test_missing_pdf_preserves_existing_output(tmp_path):
    marker=tmp_path/'keep.txt';marker.write_text('keep')
    with pytest.raises(FileNotFoundError):run(tmp_path/'missing.pdf',tmp_path)
    assert marker.read_text()=='keep'


def test_actual_source_pages_and_images():
    root=Path('public/grand-mosque')
    if not root.exists():pytest.skip('Generate the reference asset first')
    document=json.loads((root/'document.json').read_text(encoding='utf-8'))
    assert len(document['pages'])==7
    assert len(document['images'])==22
    assert hashlib.sha256((root/'reference.pdf').read_bytes()).hexdigest()==document['source_sha256']
    for record in document['images']:
        assert hashlib.sha256((root/record['image']).read_bytes()).hexdigest()==record['sha256']
    assert '80 m x 50 m' in ''.join(page['text'] for page in document['pages'])


def test_actual_model_geography_and_roundtrip():
    root=Path('public/grand-mosque')
    if not root.exists():pytest.skip('Generate the reference asset first')
    metadata=json.loads((root/'manifest.json').read_text(encoding='utf-8'))
    scene=trimesh.load(root/'mosque.glb',force='scene')
    assert metadata['source_id']=='r71855'
    assert metadata['triangles']>10000
    assert np.allclose(scene.bounds,metadata['bounds_local'],atol=.002)
    assert any('orthophoto' in key for key in scene.graph.nodes_geometry)
    assert len(metadata['fountains_projected'])==2
    footprint=shape(metadata['footprint_projected'])
    anchor=metadata['anchor_projected']
    assert 334200<anchor[0]<334400 and 4007500<anchor[1]<4007800
    assert 3300<metadata['courtyard_area']<3500
    assert footprint.covers(Point(metadata['minaret_projected']))
    assert sum(item['openings'] for item in metadata['openings'])==48


def test_actual_original_voxel_spans_untouched():
    path=Path('public/grand-mosque/manifest.json')
    if not path.exists():pytest.skip('Generate the reference asset first')
    metadata=json.loads(path.read_text(encoding='utf-8'))
    for size in [1,2,5]:
        assert len(metadata['voxel_replacements'][str(size)])==1
        for span in metadata['voxel_replacements'][str(size)]:
            data=Path(f'public/aleppo-model-{size}m',span['file']).read_bytes()
            original=data[span['start']*12:(span['start']+span['count'])*12]
            assert hashlib.sha256(original).hexdigest()==span['sha256']
