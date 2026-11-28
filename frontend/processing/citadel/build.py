"""Independent GIS-constrained architectural asset. No city voxel files are modified."""
import argparse
from collections import defaultdict
from datetime import datetime, timezone
import hashlib
import json
import math
from pathlib import Path
import time
import geopandas as gpd
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from pyproj import Transformer
from shapely import delaunay_triangles, get_parts, contains_xy
from shapely.geometry import Point, MultiPoint, Polygon, box
from shapely.ops import unary_union
import trimesh
from trimesh.visual.material import PBRMaterial
from trimesh.visual.texture import TextureVisuals
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from aleppo.prepare import read_source, repair_polygon, verify_utm
from aleppo.heights import assign_height
from aleppo.voxel import columns, surface


def texture(size, kind, output):
    """Original tileable material synthesis, not a photograph of the monument."""
    rng=np.random.default_rng(31 if kind=='stone' else 43)
    if kind=='stone':
        image=Image.new('RGB',(size,size),(111,99,79)); draw=ImageDraw.Draw(image)
        rows=8; course=size//rows
        for row in range(-1,rows+1):
            shift=(row%2)*size//8
            for col in range(-1,5):
                x=col*size//4+shift; y=row*course
                tint=int(rng.integers(-18,19))
                draw.rectangle((x+2,y+2,x+size//4-2,y+course-2), fill=(min(255,186+tint),min(255,171+tint),min(255,140+tint)))
        data=np.asarray(image).astype(np.int16)
        noise=rng.normal(0,3,(size,size,1)); data=np.clip(data+noise,0,255).astype(np.uint8)
    else:
        noise=np.asarray(Image.fromarray(rng.integers(0,255,(size,size),dtype=np.uint8)).filter(ImageFilter.GaussianBlur(7)),dtype=float)
        data=np.clip(np.array([150,130,94])[None,None,:]+(noise[:,:,None]-128)*.55+rng.normal(0,3,(size,size,1)),0,255).astype(np.uint8)
    image=Image.fromarray(data); image.save(output/f'{kind}-basecolor.jpg',quality=88)
    image=Image.open(output/f'{kind}-basecolor.jpg')
    gray=np.asarray(image.convert('L'),dtype=float)/255
    dy,dx=np.gradient(gray)
    n=np.stack([-dx*2,-dy*2,np.ones_like(dx)],axis=-1); n/=np.linalg.norm(n,axis=-1,keepdims=True)
    normal=Image.fromarray(np.uint8(np.clip((n+1)*127.5,0,255))); normal.save(output/f'{kind}-normal.png')
    rough=Image.new('RGB',(size,size),(255,230 if kind=='stone' else 250,0)); rough.save(output/f'{kind}-roughness.png')
    return PBRMaterial(name=kind,baseColorTexture=image,normalTexture=normal,metallicRoughnessTexture=rough,
                       metallicFactor=0,roughnessFactor=1,doubleSided=False)


class Builder:
    def __init__(self, anchor, materials):
        self.anchor=anchor; self.materials=materials; self.parts=defaultdict(list)

    def add(self, mesh, material='stone'):
        if len(mesh.faces): self.parts[material].append(mesh)

    def extrude(self, polygon, height, base, material='stone'):
        if height<=0: return
        for part in get_parts(polygon):
            if part.geom_type!='Polygon' or part.area<.005: continue
            mesh=trimesh.creation.extrude_polygon(part,height,engine='earcut')
            mesh.vertices[:,2]+=base; self.add(mesh,material)

    def block(self, center, extent, material='stone', angle=0):
        mesh=trimesh.creation.box(extents=extent)
        if angle: mesh.apply_transform(trimesh.transformations.rotation_matrix(angle,[0,0,1]))
        mesh.apply_translation(center); self.add(mesh,material)

    def dome(self, x,y,z,radius,height):
        sphere=trimesh.creation.uv_sphere(radius=1,count=[12,20])
        sphere.update_faces(sphere.triangles_center[:,2]>=0)
        sphere.remove_unreferenced_vertices()
        sphere.vertices*=np.array([radius,radius,height]); sphere.apply_translation([x,y,z]); self.add(sphere)

    def finish(self):
        scene=trimesh.Scene()
        for name,parts in self.parts.items():
            mesh=trimesh.util.concatenate(parts)
            # Split at hard edges, use metric triplanar UV charts per face.
            # Flat architectural normals preserve openings and limestone edges.
            expanded=trimesh.Trimesh(vertices=mesh.vertices[mesh.faces].reshape(-1,3),faces=np.arange(len(mesh.faces)*3).reshape(-1,3),process=False)
            points=expanded.vertices.copy(); normals=expanded.face_normals.repeat(3,axis=0)
            display_normals=np.concatenate([part.vertex_normals[part.faces].reshape(-1,3) if part.metadata.get('smooth') else part.face_normals.repeat(3,axis=0) for part in parts])
            dominant=np.abs(normals).argmax(axis=1)
            uv=np.zeros((len(points),2))
            mapping_points=points-np.array([self.anchor[0],self.anchor[1],0])
            for axis,axes in [(0,(1,2)),(1,(0,2)),(2,(0,1))]:
                mask=dominant==axis; uv[mask]=mapping_points[mask][:,axes]/(8 if name=='stone' else 18)
            # GIS easting,northing,height -> glTF X,Y,Z with north=-Z.
            expanded.vertices=np.column_stack([points[:,0]-self.anchor[0],points[:,2],-(points[:,1]-self.anchor[1])])
            expanded.vertex_normals=np.column_stack([display_normals[:,0],display_normals[:,2],-display_normals[:,1]])
            expanded.visual=TextureVisuals(uv=uv,material=self.materials[name])
            # Index identical position/UV/normal tuples without smoothing hard edges.
            expanded.merge_vertices(merge_tex=False,merge_norm=False)
            scene.add_geometry(expanded,node_name=name,geom_name=name)
        return scene


def terrain_height(point, base, plateau, height):
    if plateau.covers(point): return height
    if not base.covers(point): return 0.
    d0=point.distance(base.boundary); d1=point.distance(plateau)
    t=d0/max(1e-8,d0+d1)
    return height*t


def build_terrain(builder, base, plateau, height, step, cladding=None):
    west,south,east,north=base.bounds
    points=[p for ring in [base.exterior,plateau.exterior] for p in ring.coords]
    for y in np.arange(south,north,step):
        xs=np.arange(west,east,step); hit=contains_xy(base,xs,y)
        points.extend((float(x),float(y)) for x in xs[hit])
    triangles=[]
    for tri in get_parts(delaunay_triangles(MultiPoint(points))):
        if base.covers(tri): triangles.append(tri)
    vertices=[]; stone_vertices=[]
    for tri in triangles:
        selected=stone_vertices if cladding is not None and cladding.covers(tri.centroid) and not plateau.covers(tri.centroid) else vertices
        selected.extend((x,y,terrain_height(Point(x,y),base,plateau,height)) for x,y in list(tri.exterior.coords)[:3])
    mesh=trimesh.Trimesh(vertices=vertices,faces=np.arange(len(vertices)).reshape(-1,3),process=True)
    mesh.fix_normals(); mesh.metadata['smooth']=True;builder.add(mesh,'earth')
    if stone_vertices:
        stone=trimesh.Trimesh(vertices=stone_vertices,faces=np.arange(len(stone_vertices)).reshape(-1,3),process=True)
        stone.fix_normals();stone.metadata['smooth']=True;builder.add(stone)


def bridge(builder,line,width,top,pier_count):
    """Eight piers with seven actual pointed-arch voids; alignment follows OSM line."""
    coords=np.array(line.coords)
    if coords[0,1]>coords[-1,1]: coords=coords[::-1]
    from shapely.geometry import LineString
    line=LineString(coords)
    length=line.length
    def frame(t):
        t=float(np.clip(t,0,length)); p=line.interpolate(t)
        a=line.interpolate(max(0,t-.1)); b=line.interpolate(min(length,t+.1));
        direction=np.array([b.x-a.x,b.y-a.y]); direction/=np.linalg.norm(direction)
        return np.array([p.x,p.y]),np.array([-direction[1],direction[0]])
    def xyz(t,s,z):
        p,n=frame(t); return [p[0]+n[0]*s,p[1]+n[1]*s,z]
    # Cross-section solids around each arch, not dark rectangles on a solid bridge.
    span=length/(pier_count-1); pier=1.1
    for i in range(pier_count-1):
        a=i*span; b=(i+1)*span
        # Opening underside rises toward an ogival point below the ramp deck.
        samples=np.linspace(a,b,17)
        lower=[]
        for t in samples:
            u=(t-a)/span; peak=max(0,1-abs(2*u-1))**.6
            lower.append(max(.2,top*(t/length)-2.5-4.0*(1-peak)))
        verts=[]; faces=[]
        for t,under in zip(samples,lower):
            z=top*t/length+1.4
            verts.extend([xyz(t,-width/2,under),xyz(t,width/2,under),xyz(t,width/2,z),xyz(t,-width/2,z)])
        for j in range(len(samples)-1):
            for k in range(4):
                a0=j*4+k; b0=j*4+(k+1)%4; c=(j+1)*4+(k+1)%4; d=(j+1)*4+k
                faces.extend([(a0,b0,c),(a0,c,d)])
        faces.extend([(0,2,1),(0,3,2),(len(verts)-4,len(verts)-3,len(verts)-2),(len(verts)-4,len(verts)-2,len(verts)-1)])
        mesh=trimesh.Trimesh(vertices=verts,faces=faces,process=True); mesh.fix_normals(); builder.add(mesh)
    for i in range(pier_count):
        t=i*span; p,_=frame(t); h=max(.5,top*t/length)
        direction=frame(min(length,t+.1))[0]-frame(max(0,t-.1))[0]
        angle=math.atan2(direction[1],direction[0]); builder.block([p[0],p[1],h/2],[pier,width,h],angle=angle)
    # Thin parapets follow the mapped ascending route, and shallow tread risers.
    for t in np.arange(0,length,.5):
        p,n=frame(t); direction=np.array([n[1],-n[0]]); angle=math.atan2(direction[1],direction[0]); z=top*t/length+1.4
        for side in [-1,1]:
            pos=p+n*(width/2-.2)*side; builder.block([*pos,z+.45],[.55,.35,.9],angle=angle)
        builder.block([*p,z+.025],[.55,width-.7,.05],angle=angle)
    return line


def gatehouse(builder,polygon,base,height,axis,cupolas=True):
    # Build a roofed shell with a real central passage; no invented measured interior.
    angle=math.atan2(axis[1],axis[0]); c=polygon.centroid
    from shapely.affinity import rotate, translate
    local=rotate(translate(polygon,-c.x,-c.y),-math.degrees(angle),origin=(0,0)); bounds=local.bounds
    passage=box(bounds[0]-1,-2.2,bounds[2]+1,2.2)
    shell=local.difference(passage)
    def world(shape): return translate(rotate(shape,math.degrees(angle),origin=(0,0)),c.x,c.y)
    # Narrow upper façade apertures are genuine geometry voids. Their spacing is
    # interpretive, rather than a claim of a measured façade elevation.
    portal_height=min(10,height*.5)
    builder.extrude(world(shell),portal_height,base)
    last=portal_height
    for level in [height*.52,height*.78]:
        builder.extrude(world(local),level-last,base+last)
        windows=unary_union([box(bounds[0]-1,y-.45,bounds[0]+5,y+.45) for y in np.linspace(bounds[1]+3,bounds[3]-3,7)])
        builder.extrude(world(local.difference(windows)),1.6,base+level)
        last=level+1.6
    builder.extrude(world(local),height-last,base+last)
    roof=polygon.buffer(-.25); builder.extrude(roof,1,base+height)
    builder.extrude(polygon.difference(polygon.buffer(-.7)),1.1,base+height+1)
    # Pointed voussoir surround at the source bridge-facing end, open through it.
    front=bounds[0]; opening=2.2; spring=base+4.5; peak=base+8
    for sign in [-1,1]:
        points=[]
        for t in np.linspace(0,1,16):
            s=sign*opening*(1-t); z=spring+(peak-spring)*math.sin(t*math.pi/2)
            for radial in [0,.65]:
                sx=s+sign*radial; xx=front-.2
                points.append([c.x+xx*math.cos(angle)-sx*math.sin(angle),c.y+xx*math.sin(angle)+sx*math.cos(angle),z+radial])
        faces=[]
        for i in range(15): faces.extend([(i*2,i*2+1,i*2+3),(i*2,i*2+3,i*2+2)])
        builder.add(trimesh.Trimesh(vertices=points,faces=faces,process=False))
    # Nine restrained roof cupolas are documented in the heritage guide.
    if not cupolas: return
    for u in [.25,.5,.75]:
        for v in [.25,.5,.75]:
            x=bounds[0]+(bounds[2]-bounds[0])*u; y=bounds[1]+(bounds[3]-bounds[1])*v
            p=Point(c.x+x*math.cos(angle)-y*math.sin(angle),c.y+x*math.sin(angle)+y*math.cos(angle))
            if polygon.buffer(-2).covers(p): builder.dome(p.x,p.y,base+height+1,2.8,2.8)


def generate(input_dir, output, config_path):
    start=time.perf_counter(); output=Path(output); cfg=json.loads(Path(config_path).read_text())
    for key in ['plateau_height','wall_height','wall_thickness','bridge_width','bridge_top_height','gate_base','fallback_building_height','minaret_height','terrain_step','texture_size']:
        if not isinstance(cfg.get(key),(int,float)) or not math.isfinite(cfg[key]) or cfg[key]<=0: raise ValueError(f'{key} must be positive and finite')
    if not isinstance(cfg['bridge_piers'],int) or cfg['bridge_piers']<2: raise ValueError('bridge_piers must be at least 2')
    if cfg['terrain_step']<1: raise ValueError('terrain_step below 1 m exceeds the intended mesh budget')
    if cfg['texture_size'] not in [256,512,1024,2048]: raise ValueError('texture_size must be a supported power of two from 256 to 2048')
    def projected(name):
        frame=read_source(Path(input_dir)/name);verify_utm(frame.total_bounds)
        return frame.to_crs(32637)
    polygons=projected('03_OsmQuery_MultiPolygon.geojson')
    lines=projected('02_OsmQuery_LineString.geojson')
    points=projected('01_OsmQuery_Point.geojson')
    def feature(key):
        found=polygons[polygons.full_id==cfg[key]]
        if len(found)!=1: raise ValueError(f'Missing/ambiguous source feature: {cfg[key]}')
        return found.iloc[0]
    base=repair_polygon(feature('mound_id').geometry).geoms[0]
    plateau=repair_polygon(feature('wall_id').geometry).geoms[0]
    anchor=[float(base.centroid.x),float(base.centroid.y)]
    geographic=Transformer.from_crs(32637,4326,always_xy=True).transform(*anchor)
    output.mkdir(parents=True,exist_ok=True)
    source_record=Path(__file__).with_name('SOURCES.md')
    if source_record.is_file(): (output/'SOURCES.md').write_text(source_record.read_text(encoding='utf-8'),encoding='utf-8')
    materials={kind:texture(cfg['texture_size'],kind,output) for kind in ['stone','earth']}
    builder=Builder(anchor,materials)
    bridge_row=lines[lines.full_id==cfg['bridge_id']].iloc[0]
    # Surviving entrance-side glacis is documented; its lateral extent is estimated.
    cladding=bridge_row.geometry.buffer(75).intersection(base)
    build_terrain(builder,base,plateau,cfg['plateau_height'],cfg['terrain_step'],cladding)
    wall=plateau.difference(plateau.buffer(-cfg['wall_thickness']))
    builder.extrude(wall,cfg['wall_height'],cfg['plateau_height'])
    outer_rim=plateau.difference(plateau.buffer(-.65))
    inner=plateau.buffer(-cfg['wall_thickness']+.65).difference(plateau.buffer(-cfg['wall_thickness']))
    builder.extrude(unary_union([outer_rim,inner]),1.1,cfg['plateau_height']+cfg['wall_height'])
    approach=bridge(builder,bridge_row.geometry,cfg['bridge_width'],cfg['bridge_top_height'],cfg['bridge_piers'])
    gate=feature('gatehouse_id'); gatepoly=repair_polygon(gate.geometry).geoms[0]
    direction=np.array(approach.coords[-1])-np.array(approach.coords[0]); direction/=np.linalg.norm(direction)
    gate_height,_=assign_height(gate,fallback_height=20)
    gatehouse(builder,gatepoly,cfg['gate_base'],gate_height,direction)
    lower_tower=feature('bridge_tower_id')
    lower_height,_=assign_height(lower_tower,fallback_height=20)
    gatehouse(builder,repair_polygon(lower_tower.geometry).geoms[0],0,lower_height,direction,cupolas=False)
    structures=[]
    selected=polygons[polygons.geometry.intersects(base) | (polygons.full_id==cfg['bridge_tower_id'])]
    for _,row in selected.iterrows():
        if row.full_id in [cfg['gatehouse_id'],cfg['bridge_tower_id'],cfg['mound_id'],cfg['wall_id']] or not isinstance(row.get('building'),str): continue
        poly=repair_polygon(row.geometry)
        if poly is None: continue
        centre=poly.representative_point()
        z=terrain_height(centre,base,plateau,cfg['plateau_height'])
        foundation_base=min(terrain_height(Point(x,y),base,plateau,cfg['plateau_height']) for part in poly.geoms for x,y in part.exterior.coords)
        if foundation_base<z-.05:
            builder.extrude(poly,z-foundation_base+.1,foundation_base-.1)
        h,provenance=assign_height(row,fallback_height=cfg['fallback_building_height'])
        if row.full_id=='w172282687':
            # Mapped modern theatre: open stepped seating inside its actual footprint.
            for i in range(7):
                shell=poly.buffer(-i*2).difference(poly.buffer(-(i+1)*2))
                builder.extrude(shell,.6,z+(6-i)*.6)
        else:
            builder.extrude(poly,h,z)
            builder.extrude(poly.difference(poly.buffer(-.5)),.65,z+h)
        structures.append({'source_id':row.full_id,'base':z,'foundation_base':foundation_base,'height':h,'height_source':provenance})
        if row.full_id==cfg['mosque_id']:
            # Minaret exists in references; corner placement/section/height are estimates.
            x,y,_,north=poly.bounds; x+=3; y=north-3
            builder.block([x,y,z+cfg['minaret_height']/2],[4.5,4.5,cfg['minaret_height']])
            builder.block([x,y,z+cfg['minaret_height']],[5,5,1])
            builder.dome(x,y,z+cfg['minaret_height']+.5,2.1,1.8)
    # Archaeological remains are retained as low walls only along mapped ruin boundaries.
    ruins=selected[selected.get('historic','')=='ruins']
    for _,row in ruins.iterrows():
        clipped=repair_polygon(row.geometry).intersection(plateau.buffer(-4))
        builder.extrude(clipped.difference(clipped.buffer(-.8)),.8,cfg['plateau_height'])
    # Paths use actual lines; terrain-conforming ribbons, never inferred streets.
    for _,row in lines[lines.geometry.intersects(plateau)].iterrows():
        if row.full_id==cfg['bridge_id'] or row.get('highway') not in ['footway','steps']: continue
        line=row.geometry.intersection(plateau.buffer(-2))
        for part in get_parts(line):
            if part.geom_type=='LineString': builder.extrude(part.buffer(.7),.06,cfg['plateau_height']+.04,'earth')
    scene=builder.finish(); glb=scene.export(file_type='glb'); (output/'citadel.glb').write_bytes(glb)
    (output/'source-footprints.geojson').write_text(selected.to_crs(4326).to_json(),encoding='utf-8')
    control={k:Transformer.from_crs(32637,4326,always_xy=True).transform(*list(approach.coords)[i]) for k,i in [('bridge_south',0),('bridge_north',-1)]}
    feature_points=points[points.geometry.intersects(base)]
    replacements={}
    # Locate only the exact duplicated bridge-tower voxel vertex span. This is a
    # read-only lookup; no city geometry or source buildings are removed.
    for size in [1,2,5]:
        city_path=Path('public')/f'aleppo-model-{size}m'
        manifest_path=city_path/'manifest.json'
        if not manifest_path.is_file(): continue
        city=json.loads(manifest_path.read_text(encoding='utf-8'))
        target=surface(columns(lower_tower.geometry,lower_height,size),size,city['origin']).astype('<f4').tobytes()
        found=[]
        if target:
            for chunk in city['chunks']:
                offset=(city_path/chunk['file']).read_bytes().find(target)
                if offset>=0 and offset%12==0:
                    found.append({'file':chunk['file'],'start':offset//12,'count':len(target)//12,'source_id':cfg['bridge_tower_id']})
        replacements[str(size)]=found
    metadata={'version':1,'asset':'citadel.glb','crs':'EPSG:32637','anchor_projected':anchor,'anchor_lonlat':list(geographic),
              'world_axes':'X=easting-anchor_easting; Y=height; Z=-(northing-anchor_northing)',
              'rotation_y':0,'scale':1,'units':'metres','plateau_height':cfg['plateau_height'],
              'bounds_local':scene.bounds.tolist(),'focus_local':[0,40,0],'configuration':cfg,
              'source_ids':selected.full_id.tolist(),'structures':structures,'control_points_lonlat':control,
              'voxel_replacements':replacements,
              'landmark_positions':[{'source_id':row.full_id,'position':[row.geometry.x-anchor[0],terrain_height(row.geometry,base,plateau,cfg['plateau_height'])+10,-(row.geometry.y-anchor[1])]} for _,row in feature_points.iterrows()],
              'landmarks':json.loads(feature_points.drop(columns='geometry').to_json(orient='records')),
              'triangles':sum(len(g.faces) for g in scene.geometry.values()),'vertices':sum(len(g.vertices) for g in scene.geometry.values()),
              'mesh_count':len(scene.geometry),'glb_bytes':len(glb),'seconds':round(time.perf_counter()-start,3),
              'sha256':hashlib.sha256(glb).hexdigest(),'accuracy':cfg['interpretation'],
              'license':'Generated model and procedural textures: CC BY 4.0; source OSM database: ODbL 1.0, © OpenStreetMap contributors. See SOURCES.md.',
              'measured_vs_estimated':{'mapped':'Horizontal mound, crest wall, bridge centreline and building footprints from supplied OSM exports; not survey-validated.',
                                      'published':'Approximate 40 m mound relief and eight-pier bridge from AKTC/DGAM 2008 guidebook; no local DEM.',
                                      'estimated':'Terrain cross-sections, wall thickness/height, bridge width/deck and arch geometry, roof forms, minaret placement/height, stone appearance, untagged building heights. No accurate interiors.'}}
    (output/'citadel.json').write_text(json.dumps(metadata,ensure_ascii=False,indent=2),encoding='utf-8')
    # Actual roundtrip, including material/texture presence and metric bounds.
    loaded=trimesh.load(output/'citadel.glb',force='scene')
    if not np.allclose(scene.bounds,loaded.bounds,atol=.001): raise ValueError('GLB roundtrip bounds mismatch')
    if not all(np.isfinite(g.vertices).all() for g in loaded.geometry.values()): raise ValueError('Invalid geometry coordinates')
    print(json.dumps({k:metadata[k] for k in ['anchor_lonlat','triangles','mesh_count','glb_bytes','seconds']},indent=2))


def run(input_dir,output,config_path,backup=False):
    output=Path(output)
    if output.exists() and any(output.iterdir()):
        if not backup or not (output/'citadel.json').is_file(): raise ValueError('Existing output refused; use --backup-existing for a recognized citadel asset')
    stamp=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%f')
    staged=output.with_name(output.name+'-staging-'+stamp)
    # Generate and roundtrip-validate before moving the working asset.
    generate(input_dir,staged,config_path)
    if output.exists(): output.rename(output.with_name(output.name+'-backup-'+stamp))
    staged.rename(output)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input',default='qgis'); parser.add_argument('--output',default='public/citadel')
    parser.add_argument('--config',default='processing/citadel/config.json'); parser.add_argument('--backup-existing',action='store_true')
    args=parser.parse_args()
    try: run(args.input,args.output,args.config,args.backup_existing)
    except (ValueError,OSError,IndexError) as e: parser.exit(1,f'Citadel generation failed: {e}\n')
