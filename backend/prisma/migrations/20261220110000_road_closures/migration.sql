-- Road closures: a whole road or a part of it closed (rubble, barrier, maintenance, building collapse, other).
-- Proposed by data editors through the review workflow (a data edit with changes.closure); written here on approval.
-- Reopening keeps the row (status REOPENED) as the road's closure history.

-- CreateEnum
CREATE TYPE "ClosureReason" AS ENUM ('RUBBLE', 'BARRIER', 'MAINTENANCE', 'BUILDING_COLLAPSE', 'OTHER');

-- CreateEnum
CREATE TYPE "ClosureStatus" AS ENUM ('ACTIVE', 'REOPENED');

-- CreateTable
CREATE TABLE "road_closures" (
    "id" UUID NOT NULL,
    "roadId" UUID NOT NULL,
    "whole" BOOLEAN NOT NULL DEFAULT false,
    "fromMeters" DECIMAL(12,2) NOT NULL,
    "toMeters" DECIMAL(12,2) NOT NULL,
    "geometry" JSONB NOT NULL,
    "reason" "ClosureReason" NOT NULL,
    "note" TEXT,
    "closedSince" DATE NOT NULL,
    "reopenExpected" DATE,
    "status" "ClosureStatus" NOT NULL DEFAULT 'ACTIVE',
    "reopenedAt" TIMESTAMP(3),
    "reopenNote" TEXT,
    "createdById" UUID,
    "approvedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "road_closures_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "road_closures_roadId_status_idx" ON "road_closures"("roadId", "status");

-- CreateIndex
CREATE INDEX "road_closures_status_idx" ON "road_closures"("status");

-- AddForeignKey
ALTER TABLE "road_closures" ADD CONSTRAINT "road_closures_roadId_fkey" FOREIGN KEY ("roadId") REFERENCES "Road"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "road_closures" ADD CONSTRAINT "road_closures_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "road_closures" ADD CONSTRAINT "road_closures_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
