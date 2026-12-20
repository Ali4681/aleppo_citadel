-- Dead ends (no exit) on roads: which end of the road has no exit, with an optional note shown on the map.
-- Proposed by data editors through the review workflow (data edits) or set by an administrator.

-- CreateEnum
CREATE TYPE "RoadDeadEnd" AS ENUM ('NONE', 'START', 'END', 'BOTH');

-- AlterTable
ALTER TABLE "Road" ADD COLUMN "deadEnd" "RoadDeadEnd" NOT NULL DEFAULT 'NONE',
ADD COLUMN "deadEndNote" VARCHAR(500);

-- CreateIndex
CREATE INDEX "Road_deadEnd_idx" ON "Road"("deadEnd");
