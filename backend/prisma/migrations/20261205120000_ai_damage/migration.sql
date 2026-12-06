-- Field app and damage classifier: assessment photos on disk with per-photo AI results, the combined AI suggestion on
-- assessments, the engineer's GPS fix, and client ids that make offline sync idempotent.
-- AlterTable
ALTER TABLE "assessments" ADD COLUMN     "aiConfidence" DOUBLE PRECISION,
ADD COLUMN     "aiLabel" TEXT,
ADD COLUMN     "aiModelVersion" TEXT,
ADD COLUMN     "aiOverridden" BOOLEAN,
ADD COLUMN     "aiProbabilities" JSONB,
ADD COLUMN     "capturedAccuracy" DOUBLE PRECISION,
ADD COLUMN     "capturedAt" TIMESTAMP(3),
ADD COLUMN     "capturedLat" DOUBLE PRECISION,
ADD COLUMN     "capturedLng" DOUBLE PRECISION,
ADD COLUMN     "clientId" UUID;

-- CreateTable
CREATE TABLE "assessment_photos" (
    "id" UUID NOT NULL,
    "assessmentId" UUID NOT NULL,
    "clientId" UUID,
    "filePath" TEXT NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "aiLabel" TEXT,
    "aiConfidence" DOUBLE PRECISION,
    "aiProbabilities" JSONB,
    "aiModelVersion" TEXT,
    "heatmapPath" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assessment_photos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "assessment_photos_clientId_key" ON "assessment_photos"("clientId");

-- CreateIndex
CREATE INDEX "assessment_photos_assessmentId_sortOrder_idx" ON "assessment_photos"("assessmentId", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "assessments_clientId_key" ON "assessments"("clientId");

-- AddForeignKey
ALTER TABLE "assessment_photos" ADD CONSTRAINT "assessment_photos_assessmentId_fkey" FOREIGN KEY ("assessmentId") REFERENCES "assessments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

