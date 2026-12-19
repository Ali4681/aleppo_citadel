import { Prisma, type PrismaClient } from '../generated/prisma/client.js';
import { districtLocator } from '../networks/districts.js';

/** The neighbourhood of a point: inside an imported boundary, else that of the nearest building within 300 m, else null. */
export async function locateDistrict(prisma: Pick<PrismaClient, 'neighborhood' | '$queryRaw'>, longitude: number, latitude: number) {
  const boundaries = await prisma.neighborhood.findMany({ where: { boundary: { not: Prisma.DbNull } }, select: { name: true, boundary: true } });
  const inside = districtLocator(boundaries.map((row) => ({ name: row.name, geometry: row.boundary as never })))([longitude, latitude]);
  if (inside) return inside;
  const kx = 111_320 * Math.cos((latitude * Math.PI) / 180),
    ky = 110_540;
  const [nearest] = await prisma.$queryRaw<{ district: string; metres: number }[]>`
    SELECT btrim(district) AS district, sqrt(power(((("minLongitude" + "maxLongitude") / 2)::float8 - ${longitude}) * ${kx}, 2) + power(((("minLatitude" + "maxLatitude") / 2)::float8 - ${latitude}) * ${ky}, 2)) AS metres
    FROM "Building" WHERE "deletedAt" IS NULL AND nullif(btrim(district), '') IS NOT NULL ORDER BY metres LIMIT 1`;
  return nearest && nearest.metres <= 300 ? nearest.district : null;
}
