import argparse
import json
import numpy as np
import geopandas as gpd
import pytest
from shapely.geometry import Polygon, MultiPolygon, box, Point
from aleppo.heights import assign_height
from aleppo.prepare import read_source, repair_polygon, verify_utm
from aleppo.voxel import columns, footprint_cells, surface
from aleppo.export import write_sparse
from aleppo.__main__ import run, FILES


@pytest.mark.parametrize('tags,expected', [
    ({'height':'12 m','building:levels':'9'},(12,'measured')),
    ({'height':'10 ft'},(3.048,'measured')),
    ({'height':'-4','building:levels':'2'},(6,'levels')),
    ({'height':'9999','building:levels':'3'},(9,'levels')),
    ({'height':'0','building:levels':'0','ele':500},(6,'fallback')),
    ({'height':'NaN','building:levels':'two'},(6,'fallback')),
    ({'height':'12;15'},(6,'fallback')),
    ({'building:levels':'2 m'},(6,'fallback')),
    ({},(6,'fallback')),
])
def test_height(tags, expected):
    height, source = assign_height(tags)
    assert height == pytest.approx(expected[0])
    assert source == expected[1]


def test_height_configuration():
    assert assign_height({'building:levels':'2'},floor_height=3.5) == (7,'levels')
    assert assign_height({},fallback_height=8) == (8,'fallback')


def test_reprojection():
    frame=gpd.GeoSeries([Point(37.156351,36.198946)],crs='OGC:CRS84')
    assert verify_utm(frame.total_bounds)=='EPSG:32637'
    point=frame.to_crs(32637).iloc[0]
    assert 330000 < point.x < 340000 and 4000000 < point.y < 4010000
    recovered=gpd.GeoSeries([point],crs=32637).to_crs(4326).iloc[0]
    assert recovered.x == pytest.approx(37.156351,abs=1e-8)
    with pytest.raises(ValueError): verify_utm([35,36,38,37])


def test_repair_invalid():
    bow=Polygon([(0,0),(4,4),(0,4),(4,0),(0,0)])
    assert not bow.is_valid
    fixed=repair_polygon(bow)
    assert fixed.is_valid and fixed.area == pytest.approx(8)
    assert len(fixed.geoms)==2
    assert repair_polygon(Polygon()) is None
    assert repair_polygon(Point(0,0)) is None


def test_hole_multipolygon_duplicates():
    courtyard=Polygon([(0,0),(6,0),(6,6),(0,6)],holes=[[(2,2),(4,2),(4,4),(2,4)]])
    multi=MultiPolygon([courtyard,box(10,0,12,2)])
    cells=footprint_cells(multi,2)
    assert len(cells)==9
    assert (1,1) not in cells and (5,0) in cells
    overlapping=MultiPolygon([box(0,0,4,4),box(0,0,4,4)])
    assert len(footprint_cells(overlapping,2))==4


def test_grid_and_voxel_count():
    grid=columns(box(-4,-2,0,2),5,2)
    assert grid=={(-2,-1):3,(-1,-1):3,(-2,0):3,(-1,0):3}
    assert sum(grid.values())==12
    neighbouring=columns(box(0,-2,2,2),5,2)
    assert not grid.keys() & neighbouring.keys()
    assert footprint_cells(box(.1,.1,.2,.2),2)==set()
    with pytest.raises(ValueError): footprint_cells(box(0,0,100,100),1,10)


def test_sparse_export_surface(tmp_path):
    grid=columns(box(0,0,4,4),4,2)
    records=[(x,y,h,7) for (x,y),h in grid.items()]
    write_sparse(tmp_path/'grid.npz',records)
    data=np.load(tmp_path/'grid.npz',allow_pickle=False)['columns']
    assert data.tolist()==[list(r) for r in records]
    assert int(data[:,2].sum())==8
    mesh=surface(grid,2,[2,2])
    assert np.allclose(mesh.min(axis=0),[-2,0,-2])
    assert np.allclose(mesh.max(axis=0),[2,4,2])
    # Union is a 4x4x4 cube without a bottom: area 80 square metres.
    triangles=mesh.reshape(-1,3,3)
    area=np.linalg.norm(np.cross(triangles[:,1]-triangles[:,0],triangles[:,2]-triangles[:,0]),axis=1).sum()/2
    assert area==pytest.approx(80)
    mesh.tofile(tmp_path/'mesh.bin')
    assert np.array_equal(np.fromfile(tmp_path/'mesh.bin',dtype='<f4').reshape(-1,3),mesh)


def test_missing_empty_input(tmp_path):
    with pytest.raises(ValueError,match='Missing or empty'): read_source(tmp_path/'missing.geojson')
    path=tmp_path/'empty.geojson'; path.write_text('')
    with pytest.raises(ValueError,match='Missing or empty'): read_source(path)
    path.write_text('{"type":"FeatureCollection","features":[]}')
    with pytest.raises(ValueError,match='No features'): read_source(path)


def test_end_to_end_and_preserve_existing(tmp_path):
    source=tmp_path/'input'; source.mkdir()
    polygon=box(37.15,36.19,37.1501,36.1901)
    for name in FILES:
        geometry=Point(37.15,36.19) if 'Point.' in name else polygon
        gpd.GeoDataFrame({'full_id':['w1'],'building':['yes'],'height':['6']},geometry=[geometry],crs=4326).to_file(source/name,driver='GeoJSON')
    args=argparse.Namespace(input=str(source),output=str(tmp_path/'processed'),browser_output=str(tmp_path/'browser'),
                            voxel_size=2,floor_height=3,fallback_height=6,max_height=300,batch_size=2,max_candidates=10000,estimate_only=False)
    run(args)
    manifest=json.loads((tmp_path/'browser/manifest.json').read_text(encoding='utf-8'))
    assert manifest['processed_buildings']==1 and manifest['voxels']>0
    frame=gpd.read_parquet(tmp_path/'processed/buildings.parquet')
    assert frame.crs.to_epsg()==32637 and frame.source_id.iloc[0]=='w1'
    assert manifest['height_counts']=={'measured':1}
    for chunk in manifest['chunks']:
        assert (tmp_path/'browser'/chunk['file']).stat().st_size==chunk['vertices']*12
    with pytest.raises(ValueError,match='Output exists'): run(args)
    args.backup_existing=True
    run(args)
    assert len(list(tmp_path.glob('processed-backup-*')))==1
    assert len(list(tmp_path.glob('browser-backup-*')))==1
    assert (tmp_path/'browser/manifest.json').is_file()
