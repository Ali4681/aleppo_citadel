# Aleppo metric voxel pipeline

Run commands from the `frontend/` folder. Paths below use the Windows virtual environment layout
(`processing/.venv/Scripts/python`); on macOS and Linux use `processing/.venv/bin/python`. Processing is offline and never runs inside the Next.js server.

```powershell
python -m venv processing/.venv
processing/.venv/Scripts/python -m pip install -r processing/requirements.txt
processing/.venv/Scripts/python processing/run.py --backup-existing
npm run dev
```

Sign in to the console, then open http://localhost:3000/aleppo-3d (the API must be running; see [../README.md](../README.md)).
`--backup-existing` renames recognized previous output directories with UTC timestamps before regeneration. Without it, existing outputs are refused. Source data and existing `public/old` models are never changed by this pipeline.

## Configuration

```powershell
# Preview candidate cells, raw sparse size bound and sampled raster runtime:
processing/.venv/Scripts/python processing/run.py --estimate-only

# Lightweight model (the viewer has a matching 5 m selector):
processing/.venv/Scripts/python processing/run.py --voxel-size 5 --output processing/output-5m --browser-output public/aleppo-model-5m --backup-existing

# Fine model:
processing/.venv/Scripts/python processing/run.py --voxel-size 1 --output processing/output-1m --browser-output public/aleppo-model-1m --backup-existing

# Height defaults and independent source paths:
processing/.venv/Scripts/python processing/run.py --input qgis --floor-height 3 --fallback-height 6 --max-height 300 --batch-size 128 --max-candidates 5000000 --backup-existing
```

Presets are 1, 2 and 5 metres; any positive voxel size is supported by the CLI. Change both output paths when changing resolution. Runtime estimates sample the first 32 buildings; those may not be representative. Bounding-box estimates bound sparse-column storage, not browser mesh storage. A per-component candidate-cell budget rejects expensive footprints with an actionable error.

## Source inspection and geographic policy

The four required CRS84 exports contain 210 points, 860 lines, and two 16,105-feature multipolygon sets. The fourth export includes 89 polygons without building tags (parks, cemeteries, other land use). Only its 16,016 polygons with affirmative `building` tags become buildings. Their source IDs and all exported attributes are retained. The excluded IDs are listed in the summary. The third file is used for vegetation and historic sites, rather than merged into buildings a second time.

Both polygon exports have six non-empty height fields and nine non-empty levels fields. Among actual tagged buildings, five use source height values, six use levels, and 16,005 use fallback estimates. Three levels values are superseded by height values; one height belongs to an excluded non-building polygon. `measured` is the priority-policy label for a valid source `height` tag; it is not independent survey verification. Heights reject ambiguous lists, malformed strings, nonpositive numbers and values above the configured maximum. Metres and decimal feet are supported. `ele` and `elevation` are preserved but never used for height. Defaults are 3 m/floor and 6 m fallback. Assigned heights range from 3 to 42 m, median 6 m.

All source extents are checked against northern UTM zone 37 (36–42° E, 0–84° N) before EPSG:32637 is used. Source axes are longitude, latitude. Invalid polygons use Shapely `make_valid`; polygonal parts, including holes and disconnected components, are retained. Empty or unrepairable features are reported by ID. One building geometry was repaired in the real run.

## Voxel semantics and rendering

The global grid origin is projected `[0,0,0]`; indices use mathematical floor, including negative values. A footprint occupies a cell when it covers the cell centre. Each occupied column represents integer z indices `0 .. ceil(assigned_height / voxel_size)-1`. Thus visible roofs can be up to one voxel above assigned height. Footprint precision is limited by resolution; small components may contain no cell centres. Such building IDs are explicitly listed as `subvoxel_buildings` and displayed as a count in the viewer. No forced centroid boxes fill courtyards. Use 1 m for better footprint retention.

Occupancy is deduplicated within each building across components. Building-to-building overlaps are preserved with separate source identities, so voxel totals count per-building occupancy rather than a globally deduplicated union. No terrain or unavailable elevation is invented.

Browser meshes are the exposed boundary of these voxel unions, with coplanar roof faces and vertical voxel faces merged. They represent actual grid occupancy; they are not smooth source-polygon extrusions. A shader shows grid seams. Bottom faces rest on the flat ground and are omitted. Chunks contain at most 128 buildings by default, not one object per voxel. Loading is sequential, supports cancellation and reports progress. Each chunk has computed bounds for Three.js frustum culling. Device pixel ratio is capped at 1.5. The 5 m preset reduces memory and triangle counts at a clearly reported loss of small footprints. No buildings are silently selected out for performance.

Roads are only source lines with `highway` attributes (810 features). They render as centre lines, without invented widths or road elevation. Green polygons are selected from park/garden/grass/forest/scrub tags and triangulated with coverage checks to retain holes. Historic/tourism landmarks retain original names and tags, with a navigation selector. Flat ground is a visual fallback, with 100 m grid spacing.

## Output contract

Each processing output folder contains:

- `buildings.parquet`: GeoParquet in EPSG:32637, original attributes plus `source_id`, `building_index`, `assigned_height`, and `height_source`.
- `buildings.json`: non-geometric metadata, one record per processed building. UTF-8 names are retained.
- `voxels-NNNN.npz`: compressed NumPy sparse vertical runs, array `columns`, shape `(n,4)`, signed little-endian int32 `[global_grid_x, global_grid_y, voxel_count_z, building_index]`. Expand runs only when needed. Use `np.load(path, allow_pickle=False)['columns']`; no pickle is used.
- `summary.json`: original/processed counts, geometry repairs, exclusions, height statistics, source schemas, candidate/runtime estimates, timing and per-file byte sizes.

Each `public/aleppo-model-{size}m` folder contains:

- `manifest.json`: summary plus ordered browser chunks and exact vertex/byte counts.
- `buildings-NNNN.bin`: little-endian float32 XYZ positions, 3 vertices per triangle, no header. XYZ is `[easting-origin_easting, height, -(northing-origin_northing)]`. Vertex normals are computed per face in the browser. All chunks share the manifest origin.
- `roads.bin`: same XYZ encoding, two vertices per segment.
- `green.bin`: same XYZ encoding, three vertices per triangle.
- `landmarks.json`: local positions and original source properties.

Reported `files` sizes cover payloads before the summary/manifest themselves are written. `duration_seconds` includes inspection, preparation, rasterization and export, excluding final summary writes. The browser models (`public/aleppo-model-{1,2,5}m`) are committed; processing outputs, the venv and preserved backups are gitignored.

The voxel models are static files served by Next.js. Everything that changes (building records, approved damage,
priority scores, utility networks, outage state) comes from the API in [`../../backend`](../../backend) and is drawn
on top of the voxels. Each processed building keeps its source id (`source_id`, e.g. the OSM way `w1095630265`), which
matches the `externalId` of its record in the database, so a click on the map opens the right record.

## Validation

```powershell
processing/.venv/Scripts/python -m pytest -c processing/pytest.ini -q
npm run typecheck
npm run build
# Browser check, against a running production server on port 3001:
npm run start -- --port 3001
npx playwright install chromium
node scripts/test-voxel-viewer.mjs
```

No lint script is configured in the existing application. The existing `npm run build` also runs the legacy `data:build`, which rewrites `old.geojson` and `public/old`; preserve those separately if running it. During implementation they were backed up to `processing/output-legacy-backup` and restored after the successful build. `npx next build --webpack` builds the application alone.

Unit/integration tests cover projection roundtrips, UTM extent rejection, height policy, repair, holes, disconnected components, duplicates, negative grid alignment, voxel counts, exterior surface area, binary/NPZ roundtrips, missing/empty inputs, and refusing or backing up existing output. Browser checks cover desktop/mobile loading, toggles, landmark navigation, model switching and missing-model recovery. Screenshots are written under `.browser-test/`.

The data is not a survey-validated reconstruction. Most heights are estimates, source features can overlap, and terrain elevations and road widths are unavailable.
