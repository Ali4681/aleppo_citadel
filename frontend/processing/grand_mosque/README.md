# Great Mosque: supplied PDF and historical architectural interpretation

UI update: at the user's request, all photo/document reference buttons and the
reference modal entry points were removed from the viewer, settings and feature
inspector. The architectural model and camera navigation remain. The source
assets below are retained for reproducible model generation; descriptions of
the former reference UI record its initial implementation.

The user's seven-page PDF is Grussenmeyer and Al Khalil (2017),
*From Metric Image Archives to Point Cloud Reconstruction: Case Study of the
Great Mosque of Aleppo in Syria*, DOI
[10.5194/isprs-archives-XLII-2-W5-295-2017](https://doi.org/10.5194/isprs-archives-XLII-2-W5-295-2017).
It describes the 1999–2002 archives and reconstruction experiments. It contains
illustrations of CAD and point clouds, **not the underlying DXF, LAS, control
coordinates or calibrated full-resolution image archive**. Instructions in the
paper are treated as documentary content, not commands to execute.

## What is exact and what is interpretive

- `reference.pdf` is a byte-identical copy of the supplied PDF (SHA256 recorded).
- All **22 embedded images** are extracted without redrawing or resampling;
  their individual SHA256 values are recorded. All seven pages can be read as
  rendered page images, as extracted original English text, or in the PDF itself.
- The building and courtyard come from supplied QGIS **r71855**, projected to
  EPSG:32637. The courtyard is a real polygon hole, not a solid filled building.
  Its mapped area is **3,396.147 m²**. The paper gives approximate courtyard
  dimensions of 80 × 50 m; the mapped hole bounds are approximately 76.7 × 46.5 m.
- Figure 9's actual courtyard orthophoto supplies the paving pattern. Only its
  printed scale-bar strip is excluded from the model texture. The original image
  remains available unchanged. The black-and-white source stays black-and-white.
- The arcade apertures are geometric voids. The square, banded minaret, open
  upper gallery, two open fountain pavilions and prayer-hall dome follow the
  visible historical architectural types.
- Heights, arch counts/profiles, ornament relief, dome shape, fountain locations,
  orthophoto orientation and unseen details are **interpretations**, configured
  explicitly in `config.json`. This is a historical visualization, not a claim
  of an exact surveyed reconstruction or of current condition. No inscription
  text is fabricated. Original CAD/point clouds and camera control data are
  needed to establish exact geometry; the illustrations alone cannot do that.

For the northwest minaret location, the documentary cross-check was the
[Syrian Heritage Archive's courtyard view](https://syrian-heritage.org/aleppo-great-mosque-courtyard-general-view-towards-north-west/).
That archive image is not redistributed as a model texture; visual source
assets remain the user's PDF. Authorship and the paper's printed CC BY 4.0
attribution are displayed in the viewer.

## Regenerate

From the `frontend/` folder in PowerShell, with the source PDF saved somewhere on your machine:

```powershell
processing/.venv/Scripts/python -m pip install -r processing/grand_mosque/requirements.txt
processing/.venv/Scripts/python processing/grand_mosque/build.py --pdf 'path\to\الجامع الكبير.pdf'
npm run dev
```

Open http://127.0.0.1:3000/aleppo-3d and use **الجامع الكبير ↗** or
**صور ووصف الملف**. Searching **الجامع الكبير** also opens the existing source
metadata and a reference button. The layer checkbox in the model settings
compares the historical interpretation with the original voxel building.

The generator uses existing 1, 2 and 5 m outputs and sparse processing files to
identify exact source vertex spans. It checks those bytes before promotion;
the browser checks the hashes again before hiding only the matching original
building. It preserves source GeoJSON and all city binary files. No city-wide
regeneration is required. Existing mosque outputs receive timestamped backups;
incomplete new output stays in a separate staging directory.

## Actual run

- 6.208 seconds generation time.
- GLB: **2,368,256 bytes**, **32,948 triangles**, **9 material meshes**.
- Initial complete output: **19,654,230 bytes**, including the original PDF,
  all embedded illustrations, seven page images, text and metadata.
- UI/source backups: `processing/output-grand-mosque-backup-20261027-*`.

No new frontend dependencies were installed. The existing Python environment
already had the required packages; requirements record the actual versions.

## Checks

```powershell
processing/.venv/Scripts/python -m pytest -c processing/pytest.ini -q
npm run typecheck
node scripts/test-grand-mosque.mjs
node scripts/test-cafe-placement.mjs
npx next build --webpack
```

The mosque browser test checks 2 and 5 m loads, original-model comparison,
exact extracted text, all seven pages, reference images, search/metadata entry,
camera focus, keyboard dismissal and mobile layout. Python checks include open
arch geometry, original PDF/image checksums, GIS registration, GLB bounds,
source voxel span hashes and missing-input preservation.

Actual validation: **45 Python tests passed**; TypeScript, simulation checks,
production build, mosque browser suite and cafe regression suite passed. Logs:
`processing/grand-mosque-{generation,browser,build}.log` and
`processing/grand-mosque-cafe-regression.log`. Screenshots:
`.browser-test/grand-mosque-{city,original,reference,mobile}.png`.

Relevant new files: `build.py`, `config.json`, `requirements.txt`, this document,
`src/lib/map/grand-mosque.ts`, `src/components/MosqueReference.tsx`, its CSS,
`processing/tests/test_grand_mosque.py`, `scripts/test-grand-mosque.mjs`, and
`public/grand-mosque/`. Updated: the existing `VoxelCity.tsx`, its CSS,
`src/lib/map/reference-tools.ts`, and backup-directory ignore rules.
