"""Global grid indices; sparse vertical runs represent every occupied 3D voxel."""
import math
import numpy as np
from shapely import intersects_xy


def footprint_cells(geometry, size, max_candidates=5_000_000):
    cells = set()
    parts = list(geometry.geoms) if geometry.geom_type == 'MultiPolygon' else [geometry]
    for part in parts:
        west, south, east, north = part.bounds
        x0, y0 = math.floor(west / size), math.floor(south / size)
        x1, y1 = math.ceil(east / size), math.ceil(north / size)
        if (x1-x0) * (y1-y0) > max_candidates:
            raise ValueError('Footprint exceeds candidate-cell budget; increase --voxel-size or --max-candidates')
        # Row-wise scan bounds memory even for large footprints; centres respect holes.
        xs = np.arange(x0, x1, dtype=np.int32)
        for y in range(y0, y1):
            hit = intersects_xy(part, (xs + .5) * size, (y + .5) * size)
            cells.update((int(x), y) for x in xs[hit])
    return cells


def columns(geometry, height, size, max_candidates=5_000_000):
    nz = math.ceil(height / size)
    return {(x, y): nz for x, y in footprint_cells(geometry, size, max_candidates)}


def surface(grid, size, origin):
    """Exterior of the voxel union. Merge coplanar roofs and vertical faces.

    No stretched footprint extrusion: every boundary lies on an occupied cell.
    Bottom faces are omitted because z=0 is on the opaque ground.
    """
    vertices = []
    def quad(points):
        vertices.extend(points[i] for i in (0, 1, 2, 0, 2, 3))
    def p(x, y, z):
        return (x * size - origin[0], z * size, -(y * size - origin[1]))
    remaining = dict(grid)
    while remaining:
        x, y = next(iter(remaining)); h = remaining[(x, y)]
        width = 1
        while remaining.get((x+width, y)) == h:
            width += 1
        depth = 1
        while all(remaining.get((xx, y+depth)) == h for xx in range(x, x+width)):
            depth += 1
        for yy in range(y, y+depth):
            for xx in range(x, x+width):
                del remaining[(xx, yy)]
        quad([p(x,y,h), p(x+width,y,h), p(x+width,y+depth,h), p(x,y+depth,h)])
    for (x,y), h in grid.items():
        for dx,dy in ((1,0),(-1,0),(0,1),(0,-1)):
            low = grid.get((x+dx,y+dy), 0)
            if low >= h:
                continue
            if dx == 1: a,b = (x+1,y), (x+1,y+1)
            elif dx == -1: a,b = (x,y+1), (x,y)
            elif dy == 1: a,b = (x+1,y+1), (x,y+1)
            else: a,b = (x,y), (x+1,y)
            quad([p(*a,low),p(*b,low),p(*b,h),p(*a,h)])
    return np.asarray(vertices, dtype='<f4').reshape(-1,3)
