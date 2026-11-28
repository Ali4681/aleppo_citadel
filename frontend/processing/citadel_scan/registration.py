"""Register the inspected metric scan against mapped crest/gate outlines.

Rigid, north-preserving 2D registration: the model is never stretched per axis.
The independently fitted scale is reported as a units check, not applied.
"""
import numpy as np
import geopandas as gpd
from scipy.optimize import least_squares
from shapely import points, distance, intersects_xy
from shapely.affinity import translate
from shapely.geometry import MultiPoint, Point, LineString, mapping

APPROACH_ID = 'w172282701'
# Extraction margins, not measured stair widths. Keep the original scan geometry.
APPROACH_CROP_MARGIN = 12.
APPROACH_PRESERVE_MARGIN = 8.
GROUND_BLEND_METRES = 16.


def mapped_controls(qgis):
    polygons = gpd.read_file(qgis/'03_OsmQuery_MultiPolygon.geojson')
    if polygons.crs is None or polygons.empty:
        raise ValueError('Mapped controls need non-empty polygons with a declared CRS')
    west, south, east, north = polygons.to_crs(4326).total_bounds
    if not (36 <= west <= east <= 42 and 0 < south <= north < 84):
        raise ValueError('Mapped extent is outside northern UTM zone 37; do not apply EPSG:32637')
    polygons = polygons.to_crs(32637)
    def feature(source_id):
        rows = polygons[polygons.full_id == source_id]
        if len(rows) != 1:
            raise ValueError(f'Missing mapped control: {source_id}')
        return rows.geometry.iloc[0]
    base = feature('w311591335')
    anchor = np.array(base.centroid.coords[0])
    local = {key: translate(feature(key), -anchor[0], -anchor[1]) for key in
             ['w311591335', 'w172282698', 'w219387102', 'w315851701', 'w1141755722']}
    lines = gpd.read_file(qgis/'02_OsmQuery_LineString.geojson', columns=['full_id', 'highway', 'geometry'])
    steps = lines[(lines.full_id == APPROACH_ID) & (lines.highway == 'steps')].to_crs(32637)
    if len(steps) != 1 or steps.geometry.iloc[0].geom_type != 'LineString':
        raise ValueError(f'Missing mapped entrance steps: {APPROACH_ID}')
    local[APPROACH_ID] = translate(steps.geometry.iloc[0], -anchor[0], -anchor[1])
    return polygons, anchor, local


def fit_registration(vertices, controls):
    # Source-space selection of the inspected upper curtain wall / entrance roofs.
    # 432 is a source Y selector, not an assigned terrain or building elevation.
    hull = MultiPoint(vertices[vertices[:, 1] > 432][:, [0, 2]] * [1, -1]).convex_hull
    target = controls['w172282698'].union(controls['w219387102']).convex_hull
    def samples(polygon):
        return np.array([polygon.boundary.interpolate(t).coords[0] for t in
                         np.linspace(0, polygon.length, 160, endpoint=False)])
    source, mapped = samples(hull), samples(target)
    initial = np.array(target.centroid.coords[0]) - np.array(hull.centroid.coords[0])
    def transformed(parameters):
        angle, x, y = parameters[:3]
        scale = parameters[3] if len(parameters) == 4 else 1.
        rotation = np.array([[np.cos(angle), -np.sin(angle)], [np.sin(angle), np.cos(angle)]]) * scale
        return source @ rotation.T + [x, y]
    def residual(parameters):
        selected = transformed(parameters)
        boundary = MultiPoint(selected).convex_hull.boundary
        return np.r_[distance(points(selected), target.boundary), distance(points(mapped), boundary)]
    free = least_squares(residual, [0, *initial, 1],
                         bounds=([-.2, -500, -500, .9], [.2, 500, 500, 1.1]), loss='soft_l1', f_scale=2)
    fit = least_squares(residual, [0, *initial], loss='soft_l1', f_scale=2)
    rms = float(np.sqrt(np.mean(residual(fit.x)**2)))
    if rms > 4 or abs(free.x[3] - 1) > .025:
        raise ValueError(f'Metric registration check failed: RMS={rms:.3f}, scale={free.x[3]:.5f}')
    angle, dx, dn = fit.x
    rotation = np.array([[np.cos(angle), -np.sin(angle)], [np.sin(angle), np.cos(angle)]])
    xy = vertices[:, [0, 2]] * [1, -1]
    xy = xy @ rotation.T + [dx, dn]
    high = xy[vertices[:, 1].argmax()]
    if not controls['w1141755722'].buffer(2).covers(Point(high)):
        raise ValueError('Independent minaret validation failed')
    # Lower bridge-tower roof: distinct source geometry, excluded from the fitting outlines.
    north = -vertices[:, 2]
    roof = (vertices[:, 0] > -60) & (vertices[:, 0] < -35) & (north > 18) & (north < 42) & (vertices[:, 1] > 411.5)
    roof_hull = MultiPoint(xy[roof]).convex_hull
    tower_error = float(roof_hull.centroid.distance(controls['w315851701'].centroid))
    if tower_error > 8:
        raise ValueError(f'Independent lower-tower validation failed: {tower_error:.3f} m')
    return {'angle_radians': float(angle), 'angle_degrees': float(np.rad2deg(angle)),
            'offset_east_north': [float(dx), float(dn)], 'scale': 1,
            'independent_fitted_scale': float(free.x[3]), 'boundary_rms_metres': rms,
            'lower_tower_check_metres': tower_error, 'minaret_within_mapped_mosque': True,
            'source_crest_selector_y': 432,
            'accuracy': 'Rigid fit to supplied OSM outlines; residuals are map agreement, not an independent survey accuracy.'}, xy


def integration_region(polygons, anchor, controls):
    base = controls['w311591335']
    # A narrow scan-ground collar supplies the actual moat/approach surface.
    region = base.buffer(28).union(controls['w315851701'].buffer(5)).union(controls['w219387102'])
    region = region.union(controls[APPROACH_ID].buffer(APPROACH_CROP_MARGIN))
    protected = []
    for _, row in polygons.iterrows():
        if not isinstance(row.get('building'), str) or row.full_id in ['w219387102', 'w315851701']:
            continue
        geometry = translate(row.geometry, -anchor[0], -anchor[1])
        if not base.covers(geometry.centroid) and geometry.intersects(region):
            region = region.difference(geometry.buffer(4))
            protected.append(str(row.full_id))
    return region, protected


def ground_reference(vertices, xy, base, approach):
    band = base.buffer(45).difference(base.buffer(15))
    selected = intersects_xy(band, xy[:, 0], xy[:, 1])
    # Lowest samples in 5 m cells suppress roof/wall points in the street collar.
    q = xy[selected]
    heights = vertices[selected, 1]
    cells = np.floor(q / 5).astype(np.int64)
    ids = cells[:, 0] * 100000 + cells[:, 1]
    order = np.lexsort((heights, ids))
    _, first = np.unique(ids[order], return_index=True)
    floors = heights[order[first]]
    collar_reference = float(np.median(floors))
    # The source street varies in elevation around the hill. Anchor the flat-city
    # datum to the actual entrance street instead of a distant collar median.
    coordinates = np.array(approach.coords)
    end, before = coordinates[-1], coordinates[-2]
    direction = end-before; direction /= np.linalg.norm(direction)
    road = LineString([end+direction*8, end+direction*18]).buffer(5, cap_style='flat')
    sample = intersects_xy(road, xy[:, 0], xy[:, 1])
    cells = np.floor(xy[sample]/2).astype(np.int64)
    heights = vertices[sample, 1]
    if not len(heights):
        raise ValueError('No source street samples beyond the entrance steps')
    order = np.lexsort((heights, cells[:, 1], cells[:, 0]))
    _, first = np.unique(cells[order], axis=0, return_index=True)
    street = heights[order[first]]
    if len(street) < 4 or np.ptp(np.quantile(street, [.1, .9])) > 1.5:
        raise ValueError('Entrance street datum is insufficient or inconsistent; inspect the local scan')
    reference = float(np.median(street))
    return reference, {'method': 'Median of source minimum heights in 2 m cells on the street beyond mapped entrance steps',
                       'cells': len(street), 'source_y': reference,
                       'source_y_p10_p90': np.quantile(street, [.1, .9]).tolist(),
                       'sample_geometry': mapping(road), 'approach_source_id': APPROACH_ID,
                       'collar_check_source_y': collar_reference,
                       'difference_from_collar_metres': reference-collar_reference,
                       'datum': 'Relative to the existing flat city ground (0); source absolute vertical datum is unspecified.'}


def blend_ground(vertices, region, approach):
    """Adapt the ground boundary while retaining the scanned staircase heights."""
    result = np.array(vertices, copy=True)
    protected = intersects_xy(approach.buffer(APPROACH_PRESERVE_MARGIN), result[:, 0], -result[:, 2])
    low = (result[:, 1] < 6) & ~protected
    separation = distance(points(result[low, 0], -result[low, 2]), region.boundary)
    t = np.clip(separation/GROUND_BLEND_METRES, 0, 1)
    weight = t*t*(3-2*t)
    original = result[low, 1].copy(); result[low, 1] *= weight
    return result, float(np.max(np.abs(result[low, 1]-original), initial=0))
