-- Road marks that need checking after a road's line changes: the line edit re-projects active closures and dead ends
-- onto the new line, and flags the ones that no longer fit instead of keeping stale geometry.

-- AlterTable
ALTER TABLE "Road" ADD COLUMN     "deadEndReview" VARCHAR(20);

-- AlterTable
ALTER TABLE "road_closures" ADD COLUMN     "needsReview" VARCHAR(20);
