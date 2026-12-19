-- Data edits: the data editor proposes changes to buildings' and roads' data and shapes through the assessment
-- workflow (same table, queue, statuses, baseline, change log). Existing rows are damage assessments.

-- CreateEnum
CREATE TYPE "AssessmentKind" AS ENUM ('DAMAGE', 'DATA_EDIT');

-- AlterTable
ALTER TABLE "assessments" ADD COLUMN "kind" "AssessmentKind" NOT NULL DEFAULT 'DAMAGE';

-- AlterTable
ALTER TABLE "Road" ADD COLUMN "editorNote" TEXT;

-- CreateIndex
CREATE INDEX "assessments_kind_status_idx" ON "assessments"("kind", "status");
