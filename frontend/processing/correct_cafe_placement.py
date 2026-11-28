"""Display-only user correction. Run from repository root; source geometry stays intact."""
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
import numpy as np
from aleppo.voxel import surface


def run():
    source_id = 'w1095630265'
    citadel = json.loads(Path('public/citadel/citadel.json').read_text(encoding='utf-8'))
    imported = citadel['import']
    # Entrance corridor controls used by import_user_model.py; transform using
    # the existing registration, rather than changing the citadel geography.
    controls = (np.array([[20., 17.], [85., 46.]]) - imported['source_crest_center']) @ np.array(imported['horizontal_matrix']).T + imported['target_crest_center']
    outward = controls[1] - controls[0]
    outward /= np.linalg.norm(outward)
    right = np.array([outward[1], -outward[0]])  # facing uphill toward the castle
    target_local = controls[1] + 25 * outward + 35 * right
    projected = np.array(citadel['anchor_projected']) + target_local * [1, -1]
    details = json.loads(Path('public/old/details.geojson').read_text(encoding='utf-8'))
    feature = next(f for f in details['features'] if f['properties'].get('full_id') == source_id)
    from shapely.geometry import shape
    from shapely import get_coordinates
    coordinates = get_coordinates(shape(feature['geometry']))
    meta = json.loads(Path('public/old/meta.json').read_text())
    fit = np.array(json.loads(Path('public/map-overlays/manifest.json').read_text())['registration']['matrix'])
    legacy_source = (coordinates.mean(axis=0) - [meta['lon0'], meta['lat0']]) * [meta['kx'], meta['ky']]
    legacy_target = np.linalg.solve(fit[:2].T, projected - fit[2])
    original_projected = legacy_source @ fit[:2] + fit[2]
    result = {'source_id': source_id, 'basis': 'User correction: in front of the stair foot and to its right when facing the castle. Display adjustment, not surveyed coordinates.',
              'offsets_metres': {'in_front': 25, 'right': 35}, 'ground': 0,
              'target_projected': projected.tolist(), 'target_legacy': legacy_target.tolist(),
              'delta_scene': [(projected-original_projected)[0], 0, -(projected-original_projected)[1]], 'presets': {}}
    for size in (1, 2, 5):
        city = Path(f'public/aleppo-model-{size}m')
        processed = Path(f'processing/output-{size}m')
        manifest = json.loads((city/'manifest.json').read_text())
        records = json.loads((processed/'buildings.json').read_text(encoding='utf-8'))
        record = next(r for r in records if r.get('source_id') == source_id)
        matches = []
        for chunk, sparse in zip(manifest['chunks'], manifest['sparse_chunks'], strict=True):
            with np.load(processed/sparse, allow_pickle=False) as archive:
                rows = archive['columns']; rows = rows[rows[:, 3] == record['building_index']]
            if not len(rows): continue
            grid = {(int(x), int(y)): int(z) for x,y,z,_ in rows}
            expected = surface(grid, size, manifest['origin']).astype('<f4').tobytes()
            data = (city/chunk['file']).read_bytes(); offset = data.find(expected)
            if not expected or offset < 0 or offset % 12 or data.find(expected, offset+1) >= 0:
                raise ValueError(f'Cannot uniquely identify cafe geometry: {size}m')
            matches.append({'file': chunk['file'], 'start': offset//12, 'count': len(expected)//12,
                            'sha256': hashlib.sha256(expected).hexdigest()})
        if len(matches) != 1: raise ValueError(f'Expected one complete cafe geometry in {size}m, got {len(matches)}')
        result['presets'][str(size)] = matches
    output = Path('public/citadel/cafe-placement.json')
    if output.exists():
        stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
        output.rename(output.with_name('cafe-placement-backup-'+stamp+'.json'))
    output.write_text(json.dumps(result, indent=2), encoding='utf-8')
    print(json.dumps(result))


if __name__ == '__main__': run()
