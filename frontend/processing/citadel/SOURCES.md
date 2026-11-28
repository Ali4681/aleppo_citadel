# Aleppo Citadel — source and accuracy record

This is an approximate, GIS-constrained architectural reconstruction, **not a photogrammetric scan, measured restoration proposal, or current-condition survey**. Research and implementation date: 26 October 2026.

## Delivered model and license

The generated architectural mesh and original procedural stone/earth textures are licensed under [Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/). Attribution: “Aleppo Citadel approximate reconstruction, Aleppo Voxel Atlas; geographic source © OpenStreetMap contributors.” Source scripts and parameters are in `processing/citadel/` in the accompanying project.

The supplied OpenStreetMap database exports, including the extracted `source-footprints.geojson`, remain under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). See [OpenStreetMap attribution](https://www.openstreetmap.org/copyright). Horizontal mapping has not been independently surveyed. The reference publications' images and plans are not embedded in the asset. No third-party model or photographic texture was copied into it.

## Compared candidates

| Source | What was verified | Decision |
| --- | --- | --- |
| [Iconem / DGAM](https://iconem.com/research/) | Official account describes drone photogrammetry of the citadel and other monuments. | Strong survey candidate, but no explicit reusable geometry download or redistribution license was verified. No mesh downloaded. |
| [ALIPH / Iconem 2023–24 documentation](https://www.aliph-foundation.org/en/projects/3d-documentation-of-12-monuments-in-aleppo) | Official project includes citadel and walls. | No open, licensed geometry delivery found. No mesh downloaded. |
| [Sketchfab, haniissa: Aleppo Castle](https://sketchfab.com/3d-models/6f129c1d9eee4c4b98dc4c167c202e90) | Public API metadata was actually downloaded: 42,188 faces, 41,010 vertices, `isDownloadable:false`, empty license object. Creator describes a first model, not a documented survey. | Geometry and scale not inspected; rejected as an asset source. Public metadata is not permission to extract viewer geometry. |
| [Sketchfab, LibanCiel: Halab Fortress](https://sketchfab.com/3d-models/halab-fortress-citadel-aleppo-syria-low-poly-83141ff241bb4410b38786edda8e92d2) / [Fab listing](https://www.fab.com/listings/f64f2063-467e-435d-9fff-f4f388999713) | Sketchfab page returned 403. Fab lists model formats with license selection. | No model acquired; geometry, survey accuracy, and reusable license not verified. |
| [TurboSquid LowPoly 2303160](https://www.turbosquid.com/3d-models/aleppo-citadel-lowpoly-2303160) | Commercial listing, 33,869 polygons, Blender format, editorial restriction displayed. | Not purchased or downloaded; no accuracy claim. |
| [Rekrei reconstruction page](https://www.rekrei.org/locations/aleppo-citadel/reconstructions/aleppo-citadel) | Page includes a reference photograph but no listed 3D delivery. | No licensed model or sufficient calibrated photo set obtained. |
| Smithsonian Open Access | Search did not identify a verifiable Aleppo Citadel geometry asset. | No asset acquired. This does not prove none exists. |

These findings justify an original approximate model, rather than claiming unavailable survey data. A reliable, licensed scan would be the preferred replacement. Photogrammetry was not attempted from a few unrelated reference images: no suitable overlapping, calibrated, legally reusable capture set was obtained.

## Architectural references

- [Julia Gonnella, *The Citadel of Aleppo*, AKTC / DGAM, 2008](https://static.the.akdn/53832/1641875825-2008_aktc_aleppo.pdf). Downloaded and inspected the site-plan spread and entrance drawings/photos. This supports a roughly 40 m mound, an eight-pier ascending bridge, a fortified entrance, roof cupolas and the principal site elements. The publication is all rights reserved; its artwork and photos are not redistributed here. Geometry is authored from supplied mapped outlines and explicit approximation parameters, not an extracted model.
- [Memorino, *Citadel of Aleppo*, Wikimedia Commons, 26 May 2010](https://commons.wikimedia.org/wiki/File:Citadel_of_Aleppo.jpg). File page verifies the subject and CC BY-SA 3.0 photographic license. Reference only; the photograph is not used as a texture or redistributed.
- [Museum für Islamische Kunst, Aleppo Heritage Catalogue](https://www.smb.museum/en/museums-institutions/museum-fuer-islamische-kunst/collection-research/research-cooperation/syrian-heritage-initiative/aleppo-heritage-catalogue/) identifies further heritage documentation, including changing preservation conditions. This model does not assert a specific present-day state.

## Horizontal control and vertical assumptions

Read `citadel.json` for exact coordinates, configuration, individual building heights and provenance. Principal controls are OSM `w311591335` (mound), `w172282698` (crest outline), `w172282701` (bridge), `w219387102` (entrance block), and `w1141755722` (mosque footprint). The irregular crest outline retains mapped tower projections; identical invented towers are not scattered around an ellipse.

Coordinates use EPSG:32637, metres. The asset is north-aligned: X east, Y up, Z south, scale 1, rotation Y 0. Its anchor is the projected mound centroid. The viewer translates by the difference between this anchor and each city manifest's origin. No manual visual offset or rotation is used. Bridge endpoints provide independent mapped control points.

The 40 m plateau is an approximate published relief above the viewer's flat city datum, **not an elevation above sea level**. There is no DEM. The slope interpolates between the mapped base and crest; local terrain sections and the surviving entrance-side stone cladding extent are estimates. No excavation of a fictitious measured moat is made.

Wall height 8 m and thickness 3 m are interpretive parameters. The source enclosure carries a `height=20` tag; it is preserved in the source extract, but is not treated as a surveyed 20 m solid building. The entrance block uses its source `height=20` above an estimated 20 m entrance datum. Other mapped buildings use their source heights or a labelled 6 m fallback. The minaret's 22 m height and corner placement, bridge width 5 m, arch profiles, façade opening layout, roof cupola sizes, masonry patterns and material ageing are estimated. Known features are represented, but no detailed interior circulation, carved inscriptions, archaeological rooms or damage pattern is invented as measured fact.

Existing voxel records and binary files are untouched. On-site flat-ground voxels remain underneath the new mound. The mapped lower bridge tower (`w315851701`) is also modeled with its tagged 20 m height and an open passage. The viewer substitutes its detailed geometry for the exact matching voxel vertex span while the citadel layer is enabled, so a duplicate solid voxel tower does not fill the passage. Matching uses a byte-for-byte source mesh lookup, not a bounding-box mask; surrounding buildings remain unchanged. Turning off “Realistic Citadel” restores the original voxel span. Above the mound, source-based architectural representations are part of the independent asset.

## Regenerate or replace

```powershell
processing/.venv/Scripts/python -m pip install -r processing/citadel/requirements.txt
processing/.venv/Scripts/python processing/citadel/build.py --backup-existing
npm run dev
```

Edit `processing/citadel/config.json` to change assumptions; regenerating creates a timestamped backup of an existing recognized citadel output. No Blender installation is required: Shapely, GeoPandas and Trimesh generate the source geometry and GLB. Textures are embedded in the GLB and also delivered separately.

For a replacement survey asset, first obtain its license, source date, metric scale, horizontal control points, vertical datum and orientation. Align it to the same anchor and axes, export `citadel.glb`, then update `citadel.json` with the actual byte length, bounds and provenance. Back up the folder before replacement. Do not use geographic degrees as mesh units.
