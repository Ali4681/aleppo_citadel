-- The building gate: photos refused on upload because they do not show a building. Only who, when, the score and
-- the reason are kept; the image is never stored.
-- CreateTable
CREATE TABLE "photo_gate_rejections" (
    "id" UUID NOT NULL,
    "userId" UUID,
    "userEmail" TEXT,
    "userName" TEXT,
    "assessmentId" UUID,
    "reason" TEXT NOT NULL,
    "score" DOUBLE PRECISION,
    "threshold" DOUBLE PRECISION NOT NULL,
    "topPrompt" TEXT,
    "modelVersion" TEXT,
    "width" INTEGER,
    "height" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "photo_gate_rejections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "photo_gate_rejections_createdAt_idx" ON "photo_gate_rejections"("createdAt");
