"""Import the user's architectural geometry; fit its crest to mapped control.

The original input is never modified. Distant background and degenerate triangles
are excluded from the city asset. Terrain remains tied to the supplied GIS mound.
"""
import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import sys
import time
import numpy as np
from shapely.geometry import MultiPoint,Point,LineString
from shapely import intersects_xy
import trimesh
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from citadel.build import Builder,build_terrain,texture
from aleppo.prepare import read_source,repair_polygon


def rectangle_axes(poly):
    ring=np.asarray(poly.minimum_rotated_rectangle.exterior.coords)[:4]
    vectors=np.roll(ring,-1,axis=0)-ring
    lengths=np.linalg.norm(vectors,axis=1)
    index=int(lengths.argmax()); major=vectors[index]/lengths[index]
    if major[1]<0: major=-major
    minor=np.array([-major[1],major[0]])
    return np.column_stack([major,minor]),float(lengths.max()),float(lengths.min())


def run(source,output):
    start=time.perf_counter();source=Path(source);output=Path(output)
    current=json.loads((output/'citadel.json').read_text(encoding='utf-8'))
    scene=trimesh.load(source,force='scene')
    source_geometries=[]
    for node in scene.graph.nodes_geometry:
        matrix,key=scene.graph[node]
        mesh=scene.geometry[key].copy().apply_transform(matrix)
        source_geometries.append((key,mesh))
    wall=next(mesh for key,mesh in source_geometries if key=='GLTF_2')
    crest_points=wall.vertices[wall.vertices[:,1]>=0][:,[0,2]]
    source_crest=MultiPoint(crest_points).convex_hull
    frame=read_source('qgis/03_OsmQuery_MultiPolygon.geojson').to_crs(32637)
    base=repair_polygon(frame[frame.full_id=='w311591335'].geometry.iloc[0]).geoms[0]
    crest=repair_polygon(frame[frame.full_id=='w172282698'].geometry.iloc[0]).geoms[0]
    anchor=np.array(current['anchor_projected'])
    # Horizontal coordinates in the eventual Three.js X,Z plane.
    from shapely.affinity import affine_transform
    target=affine_transform(crest,[1,0,0,-1,-anchor[0],anchor[1]])
    src_axes,src_major,src_minor=rectangle_axes(source_crest)
    dst_axes,dst_major,dst_minor=rectangle_axes(target)
    # Choose the 180-degree ambiguity using the mapped south entrance side.
    source_bridge=np.array([53.,33.])-np.array(source_crest.centroid.coords[0])
    test=dst_axes@np.diag([dst_major/src_major,dst_minor/src_minor])@src_axes.T
    if (test@source_bridge)[1]<0: dst_axes=-dst_axes
    horizontal=dst_axes@np.diag([dst_major/src_major,dst_minor/src_minor])@src_axes.T
    source_center=np.array(source_crest.centroid.coords[0]);target_center=np.array(target.centroid.coords[0])
    # Register the source's broad horizontal city-ground and courtyard planes,
    # rather than using the bottom of bridge foundations as the ground datum.
    source_ground=-15.207755088806175
    source_courtyard=-4.04
    vertical=40/(source_courtyard-source_ground)
    vertical_offset=-source_ground*vertical
    stamp=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%f')
    staged=output.with_name(output.name+'-staging-'+stamp);staged.mkdir()
    mats={kind:texture(1024,kind,staged) for kind in ['stone','earth']}
    mats['stone'].doubleSided=True
    builder=Builder(anchor,mats)
    build_terrain(builder,base,crest,40,3)
    records=[]
    for key,mesh in source_geometries:
        original=len(mesh.faces)
        mesh.update_faces(mesh.nondegenerate_faces());mesh.remove_unreferenced_vertices()
        xyz=mesh.vertices.copy()
        xz=(xyz[:,[0,2]]-source_center)@horizontal.T+target_center
        metric=np.column_stack([xz[:,0]+anchor[0],-xz[:,1]+anchor[1],vertical_offset+xyz[:,1]*vertical])
        centers=metric[mesh.faces].mean(axis=1)
        # Keep the actual wall/gate primitive in full. The other source material
        # includes an enormous background sheet and erroneous long fan triangles.
        if key in ['GLTF','GLTF_1']:
            lengths=np.linalg.norm(xyz[mesh.faces]-np.roll(xyz[mesh.faces],1,axis=1),axis=2).max(axis=1)
            mapped=intersects_xy(crest.buffer(4),centers[:,0],centers[:,1])
            source_centers=xyz[mesh.faces].mean(axis=1)
            bridge_mask=intersects_xy(LineString([(20,17),(85,46)]).buffer(8),source_centers[:,0],source_centers[:,2])
            keep=(mapped|bridge_mask) & (lengths<45) & (centers[:,2]>-5)
        else:
            keep=np.ones(len(mesh.faces),dtype=bool)
        mesh.vertices=metric
        mesh.update_faces(keep);mesh.remove_unreferenced_vertices();mesh.fix_normals()
        builder.add(mesh,'stone')
        records.append({'source_geometry':key,'original_triangles':original,'imported_triangles':len(mesh.faces)})
    result=builder.finish();data=result.export(file_type='glb');(staged/'citadel.glb').write_bytes(data)
    loaded=trimesh.load(staged/'citadel.glb',force='scene')
    if not np.allclose(loaded.bounds,result.bounds,atol=.001):raise ValueError('GLB bounds roundtrip failed')
    current.update({'source_kind':'user_import','source_model':str(source),'source_author':'haniissa',
        'accuracy':'User-supplied Aleppo Castle architectural model, fitted to mapped crest; placement and vertical registration are approximate, not a survey.',
        'license':'User-supplied third-party model; original author rights retained; no license bundled. Procedural material images are separate from source geometry.',
        'triangles':sum(len(m.faces) for m in result.geometry.values()),'vertices':sum(len(m.vertices) for m in result.geometry.values()),
        'mesh_count':len(result.geometry),'glb_bytes':len(data),'sha256':hashlib.sha256(data).hexdigest(),
        'bounds_local':result.bounds.tolist(),'seconds':round(time.perf_counter()-start,3),
        'import':{'source_sha256':hashlib.sha256(source.read_bytes()).hexdigest(),'geometry':records,
                  'source_crest_center':source_center.tolist(),'target_crest_center':target_center.tolist(),
                  'horizontal_matrix':horizontal.tolist(),'horizontal_axis_scales':[dst_major/src_major,dst_minor/src_minor],
                  'vertical_scale':vertical,'vertical_offset':vertical_offset,'source_ground_plane':source_ground,'source_courtyard_plane':source_courtyard,'terrain':'GIS mound; oversized source background excluded; original source file preserved.'}})
    current['configuration']={'source_model':source.as_posix(),'source_ground_plane':source_ground,'source_courtyard_plane':source_courtyard,'target_courtyard_height':40}
    current['structures']=[]
    current['measured_vs_estimated']={'source':'Architectural geometry supplied by the user; no per-building measured height provenance is provided in the source model.','registration':'Axis scales fitted to mapped crest dimensions and observed source ground/courtyard planes; not independently surveyed.','terrain':'Mapped horizontal mound footprint with approximate 40 m relief.'}
    (staged/'citadel.json').write_text(json.dumps(current,ensure_ascii=False,indent=2),encoding='utf-8')
    (staged/'SOURCES.md').write_text('# Imported Aleppo Castle\n\nSource: user-provided `Aleppo_Castle-6f129c1d/Aleppo_Castle.gltf`. Author: haniissa. Source model UID: 6f129c1d9eee4c4b98dc4c167c202e90. No photographic texture files or license were bundled; original author rights are retained. This local integration does not assign the earlier procedural model license to the imported geometry.\n\nThe model is fitted to OSM crest coordinates. Horizontal axis scales and vertical registration are approximate and recorded in `citadel.json`. Architectural triangles come from the supplied model; its oversized background sheet is excluded and the GIS mound supports the castle. The original files are unchanged. Geographic accuracy is not asserted as 100%.\n\nRegenerate: `processing/.venv/Scripts/python processing/citadel/import_user_model.py`\n',encoding='utf-8')
    # Preserve source extract for provenance and existing field consumers.
    if (output/'source-footprints.geojson').exists():
        (staged/'source-footprints.geojson').write_bytes((output/'source-footprints.geojson').read_bytes())
    output.rename(output.with_name(output.name+'-backup-'+stamp));staged.rename(output)
    print(json.dumps({k:current[k] for k in ['source_model','triangles','vertices','mesh_count','glb_bytes','seconds','import']},indent=2))


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source',default='Aleppo_Castle-6f129c1d/Aleppo_Castle.gltf')
    parser.add_argument('--output',default='public/citadel')
    args=parser.parse_args();run(args.source,args.output)
