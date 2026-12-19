/**
 * Indexed triangle meshes for the exports, in the 3D map's frame: x east, y up, z = −north (metres from the model
 * origin), counter-clockwise front faces (glTF). Every face has its own vertices so normals stay flat.
 */
export class MeshData {
  positions: number[] = [];
  normals: number[] = [];
  indices: number[] = [];
  get vertexCount() {
    return this.positions.length / 3;
  }
  get empty() {
    return this.indices.length === 0;
  }

  /** A planar quad a-b-c-d (any order around its edge); the winding is fixed so it faces along `normal`. */
  quad(a: number[], b: number[], c: number[], d: number[], normal: [number, number, number]) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
      v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const flip = cross[0] * normal[0] + cross[1] * normal[1] + cross[2] * normal[2] < 0;
    const order = flip ? [a, d, c, b] : [a, b, c, d];
    const base = this.vertexCount;
    for (const p of order) {
      this.positions.push(p[0], p[1], p[2]);
      this.normals.push(normal[0], normal[1], normal[2]);
    }
    this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** A triangle with its own flat normal (counter-clockwise as given). */
  triangle(a: number[], b: number[], c: number[]) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
      v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const length = Math.hypot(n[0], n[1], n[2]);
    if (!length) return;
    const base = this.vertexCount;
    for (const p of [a, b, c]) {
      this.positions.push(p[0], p[1], p[2]);
      this.normals.push(n[0] / length, n[1] / length, n[2] / length);
    }
    this.indices.push(base, base + 1, base + 2);
  }

  /** An axis-aligned box from (x0, y0, z0) to (x1, y1, z1), all six faces. */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
    this.quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, 1, 0]);
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0]);
    this.quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], [1, 0, 0]);
    this.quad([x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [-1, 0, 0]);
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]);
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [0, 0, -1]);
  }

  /** A tube (n-sided prism) of `radius` from a to b, open at the ends (pipes join end to end). */
  tube(a: number[], b: number[], radius: number, sides = 6) {
    const axis = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const length = Math.hypot(axis[0], axis[1], axis[2]);
    if (length < 1e-6) return;
    const w = axis.map((value) => value / length);
    // Any vector not parallel to the axis gives the ring's plane.
    const helper = Math.abs(w[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    let u = [w[1] * helper[2] - w[2] * helper[1], w[2] * helper[0] - w[0] * helper[2], w[0] * helper[1] - w[1] * helper[0]];
    const ul = Math.hypot(u[0], u[1], u[2]);
    u = u.map((value) => value / ul);
    const v = [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]];
    const ring = (angle: number) => [
      Math.cos(angle) * u[0] + Math.sin(angle) * v[0],
      Math.cos(angle) * u[1] + Math.sin(angle) * v[1],
      Math.cos(angle) * u[2] + Math.sin(angle) * v[2],
    ];
    for (let i = 0; i < sides; i++) {
      const d0 = ring((i / sides) * Math.PI * 2),
        d1 = ring(((i + 1) / sides) * Math.PI * 2),
        mid = ring(((i + 0.5) / sides) * Math.PI * 2);
      const p = (base: number[], d: number[]) => [base[0] + d[0] * radius, base[1] + d[1] * radius, base[2] + d[2] * radius];
      this.quad(p(a, d0), p(a, d1), p(b, d1), p(b, d0), mid as [number, number, number]);
    }
  }

  /** A flat ribbon of `width` along a polyline at height y (roads), facing up. */
  ribbon(points: [number, number][], width: number, y: number) {
    const half = width / 2;
    for (let i = 1; i < points.length; i++) {
      const [x0, z0] = points[i - 1],
        [x1, z1] = points[i];
      const length = Math.hypot(x1 - x0, z1 - z0);
      if (length < 1e-6) continue;
      const nx = (-(z1 - z0) / length) * half,
        nz = ((x1 - x0) / length) * half;
      this.quad([x0 + nx, y, z0 + nz], [x1 + nx, y, z1 + nz], [x1 - nx, y, z1 - nz], [x0 - nx, y, z0 - nz], [0, 1, 0]);
    }
  }

  append(other: MeshData) {
    const base = this.vertexCount;
    for (const value of other.positions) this.positions.push(value);
    for (const value of other.normals) this.normals.push(value);
    for (const index of other.indices) this.indices.push(index + base);
  }
}
