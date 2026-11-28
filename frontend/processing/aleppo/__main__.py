import argparse
from collections import Counter
from datetime import datetime, timezone
import logging
import math
from pathlib import Path
import time
import geopandas as gpd
import numpy as np
import pandas as pd
from shapely.ops import triangulate
from .prepare import read_source, verify_utm, repair_polygon
from .heights import assign_height
from .voxel import columns, surface
from .export import write_json, write_sparse

FILES = ['01_OsmQuery_Point.geojson', '02_OsmQuery_LineString.geojson',
         '03_OsmQuery_MultiPolygon.geojson', '04_building_MultiPolygon.geojson']


def inspect_source(source):
    return {'features':len(source),'bounds':source.total_bounds.tolist(),
            'fields':list(source.columns),'geometry_types':source.geom_type.value_counts().to_dict(),
            'invalid':int((~source.geometry.is_valid).sum()),
            'height_nonempty':int(source.get('height',pd.Series(dtype=str)).fillna('').astype(str).ne('').sum()),
            'levels_nonempty':int(source.get('building:levels',pd.Series(dtype=str)).fillna('').astype(str).ne('').sum())}


def run(args):
    start = time.perf_counter()
    for key in ('voxel_size', 'floor_height', 'fallback_height', 'max_height'):
        if not math.isfinite(getattr(args, key)) or getattr(args, key) <= 0:
            raise ValueError(f'--{key.replace("_", "-")} must be finite and positive')
    if args.fallback_height > args.max_height or args.floor_height > args.max_height:
        raise ValueError('Height defaults exceed --max-height')
    if args.batch_size < 1 or args.max_candidates < 1:
        raise ValueError('Batch size and cell budget must be positive')
    root, out, browser = Path(args.input), Path(args.output), Path(args.browser_output)
    # Validate all inputs before creating outputs; never overwrite prior models.
    for name in FILES:
        if not (root/name).is_file() or not (root/name).stat().st_size:
            raise ValueError(f'Missing or empty input: {root/name}')
    if out.resolve() == browser.resolve() or out.resolve() in browser.resolve().parents or browser.resolve() in out.resolve().parents:
        raise ValueError('Processing and browser output directories must be separate')
    for path in (out, browser):
        if path.exists() and any(path.iterdir()) and not args.estimate_only and not getattr(args, 'backup_existing', False):
            raise ValueError(f'Output exists: {path}. Choose a new output path to preserve it.')
    frame = read_source(root/FILES[3])
    building_inspection = inspect_source(frame)
    crs = verify_utm(frame.total_bounds)
    geographic_bounds = frame.total_bounds.tolist()
    source_features = len(frame)
    # The file name is misleading: it also contains parks, cemeteries and other land use.
    building_tags = frame.get('building', pd.Series('', index=frame.index)).fillna('').astype(str).str.lower()
    building_mask = ~building_tags.isin(['', 'no', 'false', '0'])
    excluded_nonbuildings = frame.loc[~building_mask, 'full_id'].astype(str).tolist() if 'full_id' in frame else frame.index[~building_mask].astype(str).tolist()
    frame = frame.loc[building_mask].copy()
    if frame.empty:
        raise ValueError('No building-tagged polygons in building source')
    original = len(frame)
    logging.info('%s source polygons: %s building-tagged, %s excluded non-buildings',source_features,original,len(excluded_nonbuildings))
    invalid = int((~frame.geometry.is_valid).sum())
    empty = int((frame.geometry.is_empty | frame.geometry.isna()).sum())
    frame['source_id'] = [str(row.get('full_id') or row.get('id') or row.get('fid') or index)
                          for index, row in frame.iterrows()]
    frame['building_index'] = np.arange(len(frame), dtype=np.int32)
    frame.geometry = frame.geometry.map(repair_polygon)
    skipped_ids = frame.loc[frame.geometry.isna(), 'source_id'].tolist()
    frame = frame.loc[frame.geometry.notna()].to_crs(crs)
    assigned = [assign_height(row, args.floor_height, args.fallback_height, args.max_height)
                for _, row in frame.iterrows()]
    frame['assigned_height'] = [h for h, _ in assigned]
    frame['height_source'] = [p for _, p in assigned]
    bounds = frame.total_bounds
    origin = [math.floor((bounds[0]+bounds[2])/2/args.voxel_size)*args.voxel_size,
              math.floor((bounds[1]+bounds[3])/2/args.voxel_size)*args.voxel_size]
    # Conservative bounding-box estimate; holes make actual counts lower.
    candidate = sum((math.ceil(g.bounds[2]/args.voxel_size)-math.floor(g.bounds[0]/args.voxel_size)) *
                    (math.ceil(g.bounds[3]/args.voxel_size)-math.floor(g.bounds[1]/args.voxel_size)) for g in frame.geometry)
    estimate = {'candidate_columns_upper_bound': candidate,
                'sparse_uncompressed_bytes_upper_bound': candidate*16,
                'note': 'Bounding boxes overestimate occupied cells. Runtime sampled below before full voxelization.'}
    logging.info('Extent %s verified in UTM 37N. Candidate cells: %s; sparse upper bound %.1f MB',
                 geographic_bounds, candidate, candidate*16/1e6)
    sample_start = time.perf_counter()
    for _, row in frame.head(32).iterrows():
        columns(row.geometry, row.assigned_height, args.voxel_size, args.max_candidates)
    estimate['sample_based_voxel_seconds'] = (time.perf_counter()-sample_start)*len(frame)/min(32,len(frame))
    logging.info('Sample-based raster estimate %.1f seconds (mesh/export additional)', estimate['sample_based_voxel_seconds'])
    if args.estimate_only:
        print(estimate)
        return
    if getattr(args, 'backup_existing', False):
        for path in (out, browser):
            if path.exists() and any(path.iterdir()):
                # Only rename an identifiable generated model, never an arbitrary folder.
                marker = 'summary.json' if path == out else 'manifest.json'
                if not (path/marker).is_file():
                    raise ValueError(f'Refusing to back up unrecognized output directory: {path}')
        stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
        for path in (out, browser):
            if path.exists() and any(path.iterdir()):
                backup = path.with_name(path.name+'-backup-'+stamp)
                path.rename(backup)
                logging.info('Preserved existing output: %s',backup)
    out.mkdir(parents=True, exist_ok=True); browser.mkdir(parents=True, exist_ok=True)
    frame.to_parquet(out/'buildings.parquet', index=False)
    metadata = frame.drop(columns='geometry').replace({np.nan: None}).to_dict('records')
    # Pandas JSON handles nullable values and numeric scalars consistently.
    (out/'buildings.json').write_text(pd.DataFrame(metadata).to_json(orient='records',force_ascii=False), encoding='utf-8')
    chunks, sparse, voxels, total_columns, zero_cells = [], [], 0, 0, []
    records, vertices = [], []
    def flush():
        nonlocal records, vertices
        if not records:
            return
        number = len(chunks)
        sparse_name = f'voxels-{number:04}.npz'
        write_sparse(out/sparse_name, records)
        sparse.append(sparse_name)
        name = f'buildings-{number:04}.bin'
        data = np.concatenate(vertices).astype('<f4', copy=False)
        data.tofile(browser/name)
        chunks.append({'file':name,'vertices':len(data),'bytes':data.nbytes})
        records, vertices = [], []
    for i, (_, row) in enumerate(frame.iterrows()):
        grid = columns(row.geometry, row.assigned_height, args.voxel_size, args.max_candidates)
        if not grid:
            zero_cells.append(row.source_id)
        records.extend((x,y,nz,int(row.building_index)) for (x,y),nz in grid.items())
        voxels += sum(grid.values()); total_columns += len(grid)
        if grid:
            vertices.append(surface(grid, args.voxel_size, origin))
        if (i+1) % args.batch_size == 0:
            flush(); logging.info('%s/%s buildings; %s voxels', i+1,len(frame),voxels)
    flush()
    inspection, road_vertices, green_vertices, landmarks = {FILES[3]:building_inspection}, [], [], []
    road_count, green_count = 0, 0
    def local(x,y,z=.12): return [x-origin[0], z, -(y-origin[1])]
    for name in FILES[:3]:
        source = read_source(root/name)
        verify_utm(source.total_bounds)
        inspection[name] = inspect_source(source)
        source = source.to_crs(crs)
        for _, row in source.iterrows():
            g = row.geometry
            if g is None or g.is_empty:
                continue
            tags = {k:v for k,v in row.items() if k != 'geometry' and pd.notna(v) and v != ''}
            if name == FILES[1] and tags.get('highway') and g.geom_type in ('LineString','MultiLineString'):
                for line in ([g] if g.geom_type == 'LineString' else g.geoms):
                    coords = list(line.coords)
                    for a,b in zip(coords,coords[1:]):
                        road_vertices.extend([local(*a[:2]),local(*b[:2])])
                road_count += 1
            if name == FILES[2] and (tags.get('leisure') in ('park','garden') or tags.get('landuse') in ('grass','forest','recreation_ground') or tags.get('natural') in ('wood','scrub','grassland')):
                poly = repair_polygon(g)
                if poly is not None:
                    for part in poly.geoms:
                        for tri in triangulate(part):
                            if part.covers(tri):
                                green_vertices.extend(local(*p[:2],.08) for p in list(tri.exterior.coords)[:3])
                    green_count += 1
            if tags.get('historic') or tags.get('tourism') in ('attraction','museum'):
                point = g.representative_point()
                landmarks.append({'position':local(point.x,point.y,10),'properties':tags})
    for name, data in [('roads.bin',road_vertices),('green.bin',green_vertices)]:
        np.asarray(data,dtype='<f4').reshape(-1,3).tofile(browser/name)
    write_json(browser/'landmarks.json',landmarks)
    counts = Counter(frame.height_source)
    summary = {'version':1,'crs':crs,'origin':origin,'grid_origin':[0,0,0],
               'geographic_bounds':geographic_bounds,'bounds':bounds.tolist(),'voxel_size':args.voxel_size,
               'floor_height':args.floor_height,'fallback_height':args.fallback_height,
               'source_polygon_features':source_features,'excluded_nonbuildings':excluded_nonbuildings,
               'original_buildings':original,'processed_buildings':len(frame),'invalid_input':invalid,
               'empty_input':empty,'repaired':invalid-empty-len(skipped_ids),'skipped_ids':skipped_ids,
               'subvoxel_buildings':zero_cells,'height_counts':dict(counts),
               'height_statistics':{'min':float(frame.assigned_height.min()),'max':float(frame.assigned_height.max()),'median':float(frame.assigned_height.median())},
               'columns':total_columns,'voxels':voxels,'chunks':chunks,'sparse_chunks':sparse,
               'roads':road_count,'green_areas':green_count,'landmarks':len(landmarks),
               'ground':'Flat z=0; no terrain elevation source', 'estimate':estimate,'source_inspection':inspection,
               'duration_seconds':round(time.perf_counter()-start,3),
               'created_utc':datetime.now(timezone.utc).isoformat(),
               'raster_policy':'Cell-centre coverage, holes preserved; ceil(height/size) vertical voxels; subvoxel footprints reported explicitly. Counts include per-building overlap.',
               'files':{str(p.relative_to(base)):p.stat().st_size for base in (out,browser) for p in base.iterdir() if p.is_file()}}
    write_json(out/'summary.json',summary); write_json(browser/'manifest.json',summary)
    logging.info('Finished: %s buildings, %s voxels, %.2fs',len(frame),voxels,time.perf_counter()-start)


def main():
    parser = argparse.ArgumentParser(description='Aleppo sparse voxel pipeline (1, 2, 5 metre presets; any positive size supported)')
    parser.add_argument('--input', default='qgis')
    parser.add_argument('--output', default='processing/output-2m')
    parser.add_argument('--browser-output', default='public/aleppo-model-2m')
    parser.add_argument('--voxel-size', type=float, default=2)
    parser.add_argument('--floor-height', type=float, default=3)
    parser.add_argument('--fallback-height', type=float, default=6)
    parser.add_argument('--max-height', type=float, default=300)
    parser.add_argument('--batch-size', type=int, default=128)
    parser.add_argument('--max-candidates', type=int, default=5_000_000)
    parser.add_argument('--estimate-only', action='store_true')
    parser.add_argument('--backup-existing', action='store_true',help='Preserve recognized prior model directories with a timestamp before regenerating')
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO,format='%(asctime)s %(levelname)s %(message)s')
    try:
        run(args)
    except (ValueError, OSError) as error:
        parser.exit(1,f'Processing failed: {error}\n')


if __name__ == '__main__':
    main()
