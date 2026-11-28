"""GIS-registered historical interpretation from the user's PDF, with exact source pages.

Run from repository root. No source city/GeoJSON or existing asset is overwritten.
"""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import math
from pathlib import Path
import shutil
import sys
import time
import geopandas as gpd
import numpy as np
from PIL import Image
import pymupdf
from pyproj import Transformer
from shapely.geometry import Polygon, Point
import trimesh
from trimesh.visual.material import PBRMaterial
from trimesh.visual.texture import TextureVisuals

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from citadel.build import Builder, texture
from aleppo.voxel import surface


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def extract_document(source, output):
    """Retain every original page, full text, and embedded image, without AI redrawing."""
    doc = pymupdf.open(source)
    if len(doc) != 7 or 'GREAT MOSQUE OF ALEPPO' not in doc[0].get_text():
        raise ValueError('Expected the supplied seven-page Grussenmeyer / Al Khalil paper')
    shutil.copy2(source, output/'reference.pdf')
    pages = []; images = []
    for i, page in enumerate(doc):
        name = f'page-{i+1:02}.webp'
        pix = page.get_pixmap(matrix=pymupdf.Matrix(1.8, 1.8), alpha=False)
        Image.frombytes('RGB', [pix.width, pix.height], pix.samples).save(output/name, quality=92)
        pages.append({'page': i+1, 'image': name, 'text': page.get_text(), 'width': pix.width, 'height': pix.height})
        for j, record in enumerate(page.get_images(full=True)):
            info = doc.extract_image(record[0]); name = f'figure-p{i+1}-{j+1}.{info["ext"]}'
            (output/name).write_bytes(info['image'])
            images.append({'page': i+1, 'index': j+1, 'image': name, 'width': info['width'], 'height': info['height'],
                           'sha256': hashlib.sha256(info['image']).hexdigest()})
    result = {'title': 'From Metric Image Archives to Point Cloud Reconstruction: Case Study of the Great Mosque of Aleppo in Syria',
              'authors': 'P. Grussenmeyer, O. Al Khalil', 'year': 2017,
              'doi': '10.5194/isprs-archives-XLII-2-W5-295-2017',
              'license': 'CC BY 4.0, as printed on the supplied paper. Source image credits remain with their authors.',
              'source_sha256': digest(source), 'pages': pages, 'images': images}
    (output/'document.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    return result


def pointed_opening(left, right, spring, apex, base=0):
    mid=(left+right)/2; half=(right-left)/2
    curve=[]
    for x in np.linspace(right, left, 25):
        # Curved ogival arch, with a real open volume below it.
        u=abs((x-mid)/half)
        curve.append((float(x), spring+(apex-spring)*math.sqrt(max(0,1-u))))
    return Polygon([(left,base),(right,base),*curve])


def wall_mesh(a, b, height, depth, bays, spring, apex):
    a=np.asarray(a,dtype=float);b=np.asarray(b,dtype=float);direction=b-a;length=np.linalg.norm(direction);direction/=length
    normal=np.array([-direction[1],direction[0]])
    polygon=Polygon([(0,0),(length,0),(length,height),(0,height)])
    pitch=length/bays; openings=[]
    for i in range(bays):
        left=i*pitch+.4;right=(i+1)*pitch-.4
        opening=pointed_opening(left,right,spring,apex,-.05)
        openings.append(opening);polygon=polygon.difference(opening)
    mesh=trimesh.creation.extrude_polygon(polygon, depth, engine='earcut')
    local=mesh.vertices.copy()
    horizontal=a+local[:,0,None]*direction+(local[:,2,None]-depth/2)*normal
    mesh.vertices=np.column_stack([horizontal,local[:,1]])
    return mesh,openings


def cylinder(builder, center, radius, height, material='stone', sections=16):
    mesh=trimesh.creation.cylinder(radius=radius,height=height,sections=sections)
    mesh.apply_translation(center);builder.add(mesh,material)


def fountain(builder, position, radius, small=False):
    x,y=position;segments=8;roof=4.5 if small else 5.7
    cylinder(builder,[x,y,.16],radius+.4,.3,'stone',segments)
    cylinder(builder,[x,y,.4],radius,.18,'dark',segments)
    # Open pool: rim and water, not a filled solid pavilion.
    rim=Point(x,y).buffer(radius*.62,quad_segs=2).difference(Point(x,y).buffer(radius*.5,quad_segs=2))
    builder.extrude(rim,.55,.45)
    cylinder(builder,[x,y,.48],radius*.49,.04,'water',32)
    for angle in np.arange(segments)*2*math.pi/segments+math.pi/8:
        px=x+math.cos(angle)*radius*.82;py=y+math.sin(angle)*radius*.82
        cylinder(builder,[px,py,.6],.32,.45,'stone',12)
        cylinder(builder,[px,py,(roof+.7)/2],.18 if small else .24,roof-.7,'stone',12)
        cylinder(builder,[px,py,roof-.1],.36,.35,'stone',8)
    cylinder(builder,[x,y,roof+.15],radius+.15,.5,'stone',segments)
    before=len(builder.parts['stone']);builder.dome(x,y,roof+.4,radius*.88,1.6 if small else 2.6)
    builder.parts['lead'].extend(builder.parts['stone'][before:]);del builder.parts['stone'][before:]
    cylinder(builder,[x,y,roof+(2.1 if small else 3.15)],.075,.65,'metal',8)


def minaret(builder, position, height, width):
    x,y=position
    builder.block([x,y,1],[width+1,width+1,2])
    builder.block([x,y,height*.43],[width,width,height*.86])
    for z in [2,10,19,28,height*.85]:
        builder.block([x,y,z],[width+.5,width+.5,.45])
        builder.block([x,y,z+.5],[width+.24,width+.24,.16])
    # Blind arches and inset window panels on all four faces; no invented text.
    for side in range(4):
        angle=side*math.pi/2
        direction=np.array([math.cos(angle),math.sin(angle)]);normal=np.array([-direction[1],direction[0]])
        for base in [4,12,21,30]:
            for offset in [-1.25,1.25]:
                a=np.array([x,y])+normal*(width/2+.025)+direction*(offset-.8)
                b=a+direction*1.6
                mesh,_=wall_mesh(a,b,4.5,.12,1,2.7,3.9)
                mesh.apply_translation([0,0,base]);builder.add(mesh,'trim')
        for offset in [-2,-1,0,1,2]:
            p=np.array([x,y])+normal*(width/2+.25)+direction*offset
            builder.block([*p,height*.85-.55],[.38,.38,.8],angle=angle)
    # Open upper gallery with wooden canopy as in the archive photograph.
    builder.block([x,y,height*.86],[width+1.6,width+1.6,.5],'wood')
    for side in [-1,1]:
        for t in np.linspace(-width/2,width/2,7):
            for px,py in [(x+t,y+side*width/2),(x+side*width/2,y+t)]:
                builder.block([px,py,height*.9],[.16,.16,height*.07],'wood')
    builder.block([x,y,height*.94],[width+2,width+2,.4],'wood')
    builder.block([x,y,height*.975],[2,2,height*.05],'stone')
    builder.block([x,y,height],[3,3,.25],'lead')


def add_courtyard(scene, courtyard, anchor, output):
    image=Image.open(output/'figure-p4-1.png').convert('RGB')
    # Exclude the printed scale bar; original image itself is preserved above.
    image=image.crop((0,0,image.width,535))
    mesh=trimesh.creation.extrude_polygon(courtyard,.08,engine='earcut')
    points=mesh.vertices.copy();west,south,east,north=courtyard.bounds
    uv=np.column_stack([1-(points[:,0]-west)/(east-west),1-(points[:,1]-south)/(north-south)])
    mesh.vertices=np.column_stack([points[:,0]-anchor[0],points[:,2]+.05,-(points[:,1]-anchor[1])])
    mesh.visual=TextureVisuals(uv=uv,material=PBRMaterial(name='PDF Figure 9 courtyard orthophoto',baseColorTexture=image,roughnessFactor=.95,metallicFactor=0,doubleSided=True))
    scene.add_geometry(mesh,node_name='source-orthophoto-courtyard')


def replacements(source_id):
    result={}
    for size in (1,2,5):
        processed=Path(f'processing/output-{size}m');city=Path(f'public/aleppo-model-{size}m')
        metadata=json.loads((processed/'buildings.json').read_text(encoding='utf-8'))
        index=next(r['building_index'] for r in metadata if r['source_id']==source_id)
        manifest=json.loads((city/'manifest.json').read_text());spans=[]
        for chunk,sparse in zip(manifest['chunks'],manifest['sparse_chunks'],strict=True):
            with np.load(processed/sparse,allow_pickle=False) as archive:
                rows=archive['columns'];rows=rows[rows[:,3]==index]
            if not len(rows):continue
            expected=surface({(int(x),int(y)):int(z) for x,y,z,_ in rows},size,manifest['origin']).astype('<f4').tobytes()
            data=(city/chunk['file']).read_bytes();offset=data.find(expected)
            if not expected or offset<0 or offset%12 or data.find(expected,offset+1)>=0:raise ValueError('Cannot uniquely identify original mosque voxel span')
            spans.append({'file':chunk['file'],'start':offset//12,'count':len(expected)//12,'sha256':hashlib.sha256(expected).hexdigest()})
        if len(spans)!=1:raise ValueError(f'Expected one mosque source span for {size}m, got {len(spans)}')
        result[str(size)]=spans
    return result


def run(source, output):
    started=time.perf_counter();source=Path(source);output=Path(output)
    if not source.is_file():raise FileNotFoundError(f'Missing PDF: {source}')
    cfg=json.loads(Path(__file__).with_name('config.json').read_text(encoding='utf-8'))
    frame=gpd.read_file('qgis/04_building_MultiPolygon.geojson',engine='pyogrio').to_crs(32637)
    geometry=frame.loc[frame.full_id==cfg['source_id'],'geometry'].iloc[0]
    if not geometry.is_valid or geometry.is_empty:raise ValueError('Mosque footprint is invalid')
    polygon=max(geometry.geoms,key=lambda g:g.area)
    if len(polygon.interiors)!=1:raise ValueError('Expected one mapped courtyard')
    courtyard=Polygon(polygon.interiors[0]);anchor=np.array(polygon.centroid.coords[0])
    stamp=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    staged=output.with_name(output.name+'-staging-'+stamp);staged.mkdir(parents=True)
    document=extract_document(source,staged)
    material=texture(512,'stone',staged)
    materials={'stone':material}
    for name,color in {'dark':[88,83,71,255],'lead':[109,116,112,255],'wood':[78,58,39,255],'metal':[105,91,51,255],'water':[67,111,113,210],'trim':[193,180,151,255],'roof':[177,163,135,255]}.items():
        materials[name]=PBRMaterial(name=name,baseColorFactor=color,roughnessFactor=.85,metallicFactor=0)
    builder=Builder(anchor,materials);h=cfg['estimated_parameters_metres']['roof_height'];params=cfg['estimated_parameters_metres']
    builder.extrude(geometry,.55,h,'roof')
    shell=Polygon(polygon.exterior).difference(Polygon(polygon.exterior).buffer(-.6)).intersection(geometry)
    builder.extrude(shell,h+.4,0)
    ring=list(courtyard.exterior.coords)
    bay_counts={};opening_checks=[]
    for a,b in zip(ring[:-1],ring[1:]):
        a=np.array(a);b=np.array(b);center=(a+b)/2
        if abs(b[0]-a[0])>abs(b[1]-a[1]):side='north' if center[1]>courtyard.centroid.y else 'south'
        else:side='east' if center[0]>courtyard.centroid.x else 'west'
        count=cfg['arcade_bays'][side];bay_counts[side]=count
        wall,openings=wall_mesh(a,b,h,.55,count,params['arcade_spring'],params['arcade_apex']);builder.add(wall)
        opening_checks.append({'side':side,'openings':len(openings),'cross_section_area':sum(p.area for p in openings)})
        direction=(b-a)/np.linalg.norm(b-a);normal=np.array([-direction[1],direction[0]])
        # Continuous cornice and individual arch voussoirs, not painted dark holes.
        length=np.linalg.norm(b-a);pitch=length/count
        for z in [h-.25,h+.2]:builder.block([*center,z],[length,.8,.22],angle=math.atan2(direction[1],direction[0]))
        for i,opening in enumerate(openings):
            arch_ring=opening.buffer(.22).difference(opening).intersection(Polygon([(0,params['arcade_spring']-.1),(length,params['arcade_spring']-.1),(length,h),(0,h)]))
            for piece in getattr(arch_ring,'geoms',[arch_ring]):
                if piece.geom_type!='Polygon':continue
                mesh=trimesh.creation.extrude_polygon(piece,.67,engine='earcut');v=mesh.vertices.copy();xy=a+v[:,0,None]*direction+(v[:,2,None]-.335)*normal;mesh.vertices=np.column_stack([xy,v[:,1]]);builder.add(mesh,'trim')
        # South prayer-hall entrance panels observed in figure 11; other sides open.
        if side=='south':
            for i in range(count):
                x=i*pitch+pitch/2;p=a+direction*x
                builder.block([*p,2.2],[pitch-.9,.16,4.4],'wood',angle=math.atan2(direction[1],direction[0]))
                for dz in [1.1,2.2,3.3]:builder.block([*p,dz],[pitch-.85,.2,.07],'trim',angle=math.atan2(direction[1],direction[0]))
    west,south,east,north=polygon.bounds
    minaret_position=[west+4.3,north-10.7]
    minaret(builder,minaret_position,params['minaret_height'],params['minaret_width'])
    cw,cs,ce,cn=courtyard.bounds
    # Figure 9 is rotated 180 degrees: keep pavilion positions on its white voids.
    large=[cw+(ce-cw)*.29,cs+(cn-cs)*.58];small=[cw+(ce-cw)*.29,cs+(cn-cs)*.40]
    fountain(builder,large,params['large_fountain_radius']);fountain(builder,small,params['small_fountain_radius'],True)
    builder.dome((cw+ce)/2,south+7.5,h+.55,4.4,4.4)
    scene=builder.finish();add_courtyard(scene,courtyard,anchor,staged)
    glb=scene.export(file_type='glb');(staged/'mosque.glb').write_bytes(glb)
    roundtrip=trimesh.load(staged/'mosque.glb',force='scene')
    if not np.allclose(roundtrip.bounds,scene.bounds,atol=.002):raise ValueError('GLB roundtrip bounds mismatch')
    longitude,latitude=Transformer.from_crs(32637,'OGC:CRS84',always_xy=True).transform(*anchor)
    metadata={'version':1,'source_id':cfg['source_id'],'name':'الجامع الكبير — الجامع الأموي بحلب','asset':'mosque.glb','crs':'EPSG:32637','anchor_projected':anchor.tolist(),'anchor_lonlat':[longitude,latitude],
              'bounds_local':scene.bounds.tolist(),'glb_bytes':len(glb),'sha256':digest(staged/'mosque.glb'),'triangles':sum(len(g.faces) for g in scene.geometry.values()),'meshes':len(scene.geometry),
              'footprint_area':polygon.area,'courtyard_area':courtyard.area,'courtyard_bounds_projected':list(courtyard.bounds),'footprint_projected':json.loads(gpd.GeoSeries([geometry],crs=32637).to_json())['features'][0]['geometry'],
              'configuration':cfg,'openings':opening_checks,'fountains_projected':[large,small],'minaret_projected':minaret_position,
              'voxel_replacements':replacements(cfg['source_id']),'reference':{'document':'reference.pdf','pages':7,'embedded_images':len(document['images']),'source_sha256':document['source_sha256'],'doi':document['doi']},
              'provenance':{'mapped':'OSM r71855 exterior, courtyard hole, metre scale and geographic registration.', 'original_document':'All seven pages, extracted text and embedded source images; original floor orthophoto used as paving texture.', 'estimated':cfg['interpretation'],'state':cfg['documented_state']}}
    metadata['duration_seconds']=round(time.perf_counter()-started,3)
    (staged/'manifest.json').write_text(json.dumps(metadata,ensure_ascii=False,indent=2),encoding='utf-8')
    if output.exists():
        if not (output/'manifest.json').is_file():raise ValueError('Refusing to replace an unrelated output directory')
        output.rename(output.with_name(output.name+'-backup-'+stamp))
    staged.rename(output)
    print(json.dumps({'triangles':metadata['triangles'],'meshes':metadata['meshes'],'glb_bytes':len(glb),'total_bytes':sum(p.stat().st_size for p in output.rglob('*') if p.is_file()),'duration_seconds':metadata['duration_seconds'],'courtyard_area':courtyard.area,'pages':7,'images':len(document['images'])}))


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--pdf',required=True);parser.add_argument('--output',default='public/grand-mosque')
    args=parser.parse_args();run(args.pdf,args.output)
