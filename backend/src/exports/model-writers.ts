/**
 * Files of the 3D model export:
 * - GLB: one binary glTF (the placement is in the root node's extras and in a separate sidecar file);
 * - glTF: a zip with <name>.gltf, its .bin and textures, and <name>.placement.json;
 * - OBJ: a zip with <name>.obj, <name>.mtl (base colours; textures are not carried over) and <name>.placement.json.
 * Every zip has a README with the notice that networks and towers are sample data.
 */
import { NodeIO, type Document, type Node } from '@gltf-transform/core';
import { strToU8, zipSync } from 'fflate';
import { SAMPLE_NOTICE } from './osm-writer.js';
import type { Placement } from './model-builder.js';

export type ModelFormat = 'glb' | 'gltf' | 'obj';

const readme = (name: string, placement: Placement) =>
  [
    `${name}: 3D model of Aleppo exported from the city assets system on ${placement.generated_at}.`,
    '',
    `NOTICE: ${SAMPLE_NOTICE}`,
    '',
    `Units: metres. Up: y. ${placement.axes}.`,
    `Origin: EPSG:32637 ${placement.origin_epsg32637.join(', ')} (WGS84 ${placement.origin_wgs84.join(', ')}).`,
    `Ground: ${placement.ground}`,
    `Attribution: ${placement.attribution.join(' ')}`,
    '',
    `See ${name}.placement.json to place the model back on the map.`,
    '',
  ].join('\r\n');

export async function writeGlb(doc: Document): Promise<Uint8Array> {
  return new NodeIO().writeBinary(doc);
}

export async function writeGltfZip(doc: Document, name: string, placement: Placement): Promise<Uint8Array> {
  const { json, resources } = await new NodeIO().writeJSON(doc, { basename: name });
  const files: Record<string, Uint8Array> = {
    [`${name}.gltf`]: strToU8(JSON.stringify(json)),
    [`${name}.placement.json`]: strToU8(JSON.stringify(placement, null, 2)),
    'README.txt': strToU8(readme(name, placement)),
  };
  for (const [uri, bytes] of Object.entries(resources)) files[uri] = bytes;
  return zipSync(files, { level: 6 });
}

const objName = (text: string) => text.replace(/\s+/g, '_').replace(/[^\p{L}\p{N}_.#·-]/gu, '') || 'object';

/** OBJ + MTL from the document: every mesh node in world space, one group per node, materials by base colour. */
export function writeObj(doc: Document, name: string): { obj: string; mtl: string } {
  const lines: string[] = [`# ${name}: Aleppo 3D model (metres, y up)`, `# ${SAMPLE_NOTICE}`, `mtllib ${name}.mtl`];
  const materials = new Map<string, string>();
  let vertexBase = 1;
  const visit = (node: Node) => {
    const mesh = node.getMesh();
    if (mesh) {
      const m = node.getWorldMatrix();
      lines.push(`o ${objName(node.getName())}`);
      for (const primitive of mesh.listPrimitives()) {
        const position = primitive.getAttribute('POSITION');
        if (!position || primitive.getMode() !== 4) continue;
        const normal = primitive.getAttribute('NORMAL');
        const material = primitive.getMaterial();
        const materialName = objName(material?.getName() || 'default');
        if (!materials.has(materialName)) {
          const [r, g, b] = material?.getBaseColorFactor() ?? [0.8, 0.8, 0.8, 1];
          materials.set(materialName, `newmtl ${materialName}\nKd ${r.toFixed(4)} ${g.toFixed(4)} ${b.toFixed(4)}\nd 1\nillum 2\n`);
        }
        const p = position.getArray()!,
          n = normal?.getArray();
        const count = position.getCount();
        for (let i = 0; i < count; i++) {
          const x = p[i * 3],
            y = p[i * 3 + 1],
            z = p[i * 3 + 2];
          lines.push(
            `v ${(m[0] * x + m[4] * y + m[8] * z + m[12]).toFixed(4)} ${(m[1] * x + m[5] * y + m[9] * z + m[13]).toFixed(4)} ${(m[2] * x + m[6] * y + m[10] * z + m[14]).toFixed(4)}`,
          );
        }
        if (n)
          for (let i = 0; i < count; i++) {
            const x = n[i * 3],
              y = n[i * 3 + 1],
              z = n[i * 3 + 2];
            const tx = m[0] * x + m[4] * y + m[8] * z,
              ty = m[1] * x + m[5] * y + m[9] * z,
              tz = m[2] * x + m[6] * y + m[10] * z;
            const length = Math.hypot(tx, ty, tz) || 1;
            lines.push(`vn ${(tx / length).toFixed(4)} ${(ty / length).toFixed(4)} ${(tz / length).toFixed(4)}`);
          }
        lines.push(`usemtl ${materialName}`);
        const indices = primitive.getIndices()?.getArray();
        const triangles = indices ? indices.length / 3 : count / 3;
        for (let t = 0; t < triangles; t++) {
          const a = (indices ? indices[t * 3] : t * 3) + vertexBase,
            b = (indices ? indices[t * 3 + 1] : t * 3 + 1) + vertexBase,
            c = (indices ? indices[t * 3 + 2] : t * 3 + 2) + vertexBase;
          lines.push(n ? `f ${a}//${a} ${b}//${b} ${c}//${c}` : `f ${a} ${b} ${c}`);
        }
        vertexBase += count;
      }
    }
    for (const child of node.listChildren()) visit(child);
  };
  for (const scene of doc.getRoot().listScenes()) for (const node of scene.listChildren()) visit(node);
  return { obj: lines.join('\n') + '\n', mtl: [...materials.values()].join('\n') };
}

export function writeObjZip(doc: Document, name: string, placement: Placement): Uint8Array {
  const { obj, mtl } = writeObj(doc, name);
  return zipSync(
    {
      [`${name}.obj`]: strToU8(obj),
      [`${name}.mtl`]: strToU8(mtl),
      [`${name}.placement.json`]: strToU8(JSON.stringify(placement, null, 2)),
      'README.txt': strToU8(readme(name, placement)),
    },
    { level: 6 },
  );
}
