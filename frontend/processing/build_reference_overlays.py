"""Read-only city sidecars: reference-map colours and a checked local frame."""
import argparse
from datetime import datetime,timezone
import hashlib
import json
from pathlib import Path
import re
import time
import numpy as np
from pyproj import Transformer
from aleppo.voxel import surface


def shade(tags):
    identifier=int(re.sub(r'\D','',str(tags.get('osm_id') or tags.get('source_id') or '0')) or '0') & 0xffffffff
    for _ in range(2):identifier=((identifier^(identifier>>16))*0x45d9f3b)&0xffffffff
    r=(identifier^(identifier>>16))/4294967296
    color='#d9cdb3' if r<.45 else '#cdbb98' if r<.8 else '#bda781' if r<.95 else '#a68c73'
    if tags.get('historic') in ['castle','citadel','citywalls'] or tags.get('barrier') in ['city_wall','wall','fence']:color='#b9b2a2'
    elif tags.get('amenity')=='place_of_worship' or tags.get('building') in ['mosque','church','religious','cathedral','chapel'] or tags.get('tower:type')=='minaret':color='#ece7d9'
    elif tags.get('shop') or tags.get('amenity')=='marketplace' or tags.get('building') in ['retail','commercial']:color='#c5b28d'
    damaged=tags.get('damage') not in [None,'','no'] or tags.get('ruins')=='yes' or any(tags.get(k) for k in ['ruins:building','razed:building','destroyed:building']) or tags.get('destroyed') not in [None,'','no'] or tags.get('building')=='ruins'
    supplied=tags.get('building:colour') or tags.get('colour') or ''
    if damaged:color='#ff0000'
    elif re.fullmatch(r'#[0-9a-fA-F]{6}',supplied):color=supplied
    rgb=np.array([int(color[i:i+2],16)/255 for i in [1,3,5]])
    return np.round(np.where(rgb<=.04045,rgb/12.92,((rgb+.055)/1.055)**2.4)*255).astype(np.uint8)


def registration(meta):
    project=Transformer.from_crs(4326,32637,always_xy=True)
    width,height=meta['W']*meta['S'],meta['H']*meta['S']
    xs,ys=np.meshgrid(np.linspace(0,width,5),np.linspace(0,height,5))
    grid=np.column_stack([xs.ravel(),ys.ravel(),np.ones(xs.size)])
    east,north=project.transform(meta['lon0']+grid[:,0]/meta['kx'],meta['lat0']+grid[:,1]/meta['ky'])
    fit=np.linalg.lstsq(grid,np.column_stack([east,north]),rcond=None)[0]
    # Validate at independent points, not merely the fit locations.
    tx,ty=np.meshgrid(np.linspace(0,width,13),np.linspace(0,height,13))
    check=np.column_stack([tx.ravel(),ty.ravel(),np.ones(tx.size)])
    expected=np.column_stack(project.transform(meta['lon0']+check[:,0]/meta['kx'],meta['lat0']+check[:,1]/meta['ky']))
    error=np.linalg.norm(check@fit-expected,axis=1)
    if error.max()>.25:raise ValueError(f'Local reference frame error {error.max()} m exceeds 0.25 m budget')
    return {'matrix':fit.tolist(),'max_error_metres':float(error.max()),'rms_error_metres':float(np.sqrt(np.mean(error**2))),'check_points':len(check),'crs':'EPSG:32637'}


def run(output,backup):
    start=time.perf_counter();output=Path(output)
    if output.exists() and any(output.iterdir()) and not backup:raise ValueError('Output exists: pass --backup-existing')
    if output.exists() and any(output.iterdir()) and backup:
        marker=output/'manifest.json'
        if not marker.is_file() or not {'registration','presets','reference_meta'}.issubset(json.loads(marker.read_text(encoding='utf-8'))):
            raise ValueError('Refusing to replace an unrecognized output directory')
    meta=json.loads(Path('public/old/meta.json').read_text())
    result={'version':1,'reference_meta':meta,'registration':registration(meta),'presets':{},'geometry_unchanged':True}
    stamp=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    staged=output.with_name(output.name+'-staging-'+stamp);staged.mkdir(parents=True)
    for size in [1,2,5]:
        city=Path(f'public/aleppo-model-{size}m');processed=Path(f'processing/output-{size}m')
        manifest=json.loads((city/'manifest.json').read_text(encoding='utf-8'))
        metadata=json.loads((processed/'buildings.json').read_text(encoding='utf-8'))
        colors={int(row['building_index']):shade(row) for row in metadata}
        target=staged/f'{size}m';target.mkdir();chunks=[]
        for chunk,sparse in zip(manifest['chunks'],manifest['sparse_chunks'],strict=True):
            with np.load(processed/sparse,allow_pickle=False) as archive:rows=archive['columns']
            parts=[];rebuilt=[]
            # Preserve original record order, including chunk/building boundaries.
            boundaries=np.r_[0,np.flatnonzero(rows[1:,3]!=rows[:-1,3])+1,len(rows)]
            for a,b in zip(boundaries[:-1],boundaries[1:]):
                entries=rows[a:b];index=int(entries[0,3])
                grid={(int(x),int(y)):int(z) for x,y,z,_ in entries}
                mesh=surface(grid,size,manifest['origin'])
                rebuilt.append(mesh);parts.append(np.tile(colors[index],(len(mesh),1)))
            vertices=np.concatenate(rebuilt).astype('<f4',copy=False)
            original=(city/chunk['file']).read_bytes()
            if vertices.tobytes()!=original:raise ValueError(f'City geometry lookup mismatch: {size}m/{chunk["file"]}; no outputs promoted')
            binary=np.concatenate(parts).tobytes();name=chunk['file'].replace('buildings-','colors-')
            (target/name).write_bytes(binary)
            chunks.append({'geometry':chunk['file'],'colors':f'{size}m/{name}','vertices':chunk['vertices'],'bytes':len(binary),'geometry_sha256':hashlib.sha256(original).hexdigest()})
        result['presets'][str(size)]={'chunks':chunks,'buildings':manifest['processed_buildings']}
        print(f'{size}m: {len(chunks)} colour sidecars; every input geometry byte verified',flush=True)
    result['seconds']=round(time.perf_counter()-start,3)
    (staged/'manifest.json').write_text(json.dumps(result,indent=2),encoding='utf-8')
    if output.exists():output.rename(output.with_name(output.name+'-backup-'+stamp))
    staged.rename(output)
    print(json.dumps({'seconds':result['seconds'],'registration':result['registration'],'bytes':sum(p.stat().st_size for p in output.rglob('*') if p.is_file())}))


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--output',default='public/map-overlays');parser.add_argument('--backup-existing',action='store_true')
    args=parser.parse_args();run(args.output,args.backup_existing)
