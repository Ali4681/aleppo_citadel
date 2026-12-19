/**
 * Re-draws the heatmap of every stored assessment photo with the current model and overlay rendering (after a new
 * export with a "cam" output, or a change to renderHeatmap). Only the heatmap files and heatmapPath change: the
 * stored AI labels and probabilities stay as they were when the engineer saw them. Signed links stay valid.
 *
 *   npm run ai:rerender-heatmaps
 */
import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { AiService } from '../src/ai/ai.service.js';
import { PhotoStorageService } from '../src/ai/photo-storage.service.js';

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const ai = new AiService();
const storage = new PhotoStorageService();
try {
  await ai.load();
  if (!ai.status().heatmap) throw new Error('The loaded model has no cam output: nothing to draw.');
  const photos = await prisma.assessmentPhoto.findMany({ select: { id: true, assessmentId: true, filePath: true, heatmapPath: true } });
  let drawn = 0,
    failed = 0;
  for (const photo of photos) {
    try {
      const result = await ai.classify(await readFile(storage.absolute(photo.filePath)));
      if (!result?.heatmap) {
        failed += 1;
        continue;
      }
      const path = await storage.save(photo.heatmapPath ?? `assessments/${photo.assessmentId}/${photo.id}.heatmap.png`, result.heatmap);
      if (path !== photo.heatmapPath) await prisma.assessmentPhoto.update({ where: { id: photo.id }, data: { heatmapPath: path } });
      drawn += 1;
    } catch (error) {
      failed += 1;
      console.warn(`${photo.id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  console.log(`Heatmaps drawn: ${drawn} of ${photos.length}${failed ? ` (${failed} failed)` : ''}.`);
} finally {
  await ai.onModuleDestroy();
  await prisma.$disconnect();
}
