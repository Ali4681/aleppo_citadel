from pathlib import Path
import geopandas as gpd
from shapely import make_valid
from shapely.geometry import MultiPolygon


def read_source(path):
    path = Path(path)
    if not path.is_file() or path.stat().st_size == 0:
        raise ValueError(f'Missing or empty input: {path}')
    frame = gpd.read_file(path)
    if frame.empty:
        raise ValueError(f'No features in {path}')
    if frame.crs is None or not frame.crs.is_geographic:
        raise ValueError(f'{path}: expected declared CRS84/longitude-latitude CRS')
    if frame.crs.to_epsg() != 4326 and 'CRS84' not in frame.crs.to_string():
        raise ValueError(f'{path}: unsupported source CRS {frame.crs}')
    return frame


def verify_utm(bounds):
    west, south, east, north = bounds
    if not (36 <= west <= east <= 42 and 0 < south <= north <= 84):
        raise ValueError(f'Extent {bounds} is outside northern UTM zone 37; select another CRS')
    return 'EPSG:32637'


def repair_polygon(geometry):
    if geometry is None or geometry.is_empty:
        return None
    geometry = make_valid(geometry) if not geometry.is_valid else geometry
    def polygons(g):
        if g.geom_type == 'Polygon':
            return [g]
        return [p for part in getattr(g, 'geoms', []) for p in polygons(part)]
    parts = polygons(geometry)
    return MultiPolygon(parts) if parts else None
