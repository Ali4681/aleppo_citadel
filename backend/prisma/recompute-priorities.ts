/**
 * Recomputes every intervention priority score from scratch (the API also does this by itself at first start, after
 * a change of weights or usage values, and when a main road changes).
 *
 *   npm run db:recompute-priorities
 */
import 'dotenv/config';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PriorityService } from '../src/priority/priority.service.js';

const prisma = new PrismaService();
try {
  const started = Date.now();
  const scored = await new PriorityService(prisma).recomputeAll();
  console.log(`Scored ${scored} buildings in ${Date.now() - started} ms.`);
} finally {
  await prisma.$disconnect();
}
