-- Telecom operators become a managed table (was the TowerOperator enum). The two operators that existed keep fixed
-- ids so the startup seed (prisma/seed-operators.ts) recognises them; every tower keeps its data and now points at
-- its operator's row.

-- CreateEnum
CREATE TYPE "OperatorStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateTable
CREATE TABLE "telecom_operators" (
    "id" UUID NOT NULL,
    "nameEn" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "color" TEXT NOT NULL,
    "logo" BYTEA,
    "logoType" TEXT,
    "status" "OperatorStatus" NOT NULL DEFAULT 'ACTIVE',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdById" UUID,
    "createdBy" TEXT,
    "updatedById" UUID,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "telecom_operators_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "telecom_operators_deletedAt_idx" ON "telecom_operators"("deletedAt");

-- The operators the existing towers use (only those: a database without towers gets them from the startup seed).
INSERT INTO "telecom_operators" ("id", "nameEn", "nameAr", "code", "color", "sortOrder", "createdBy", "updatedBy", "updatedAt")
SELECT v.id::uuid, v."nameEn", v."nameAr", v.code, v.color, v."sortOrder", 'migration', 'migration', CURRENT_TIMESTAMP
FROM (VALUES
    ('5e1c0a00-7d2b-4f6e-9a10-000000000001', 'MTN', 'إم تي إن', 'MTN', 'blue', 1, 'MTN'),
    ('5e1c0a00-7d2b-4f6e-9a10-000000000002', 'Syriatel', 'سيريتل', 'SYR', 'orange', 2, 'SYRIATEL')
) AS v(id, "nameEn", "nameAr", code, color, "sortOrder", enum_value)
WHERE EXISTS (SELECT 1 FROM "telecom_towers" t WHERE t."operator"::text = v.enum_value);

-- Point every tower at its operator's row.
ALTER TABLE "telecom_towers" ADD COLUMN "operatorId" UUID;
UPDATE "telecom_towers" SET "operatorId" = CASE "operator"::text
    WHEN 'MTN' THEN '5e1c0a00-7d2b-4f6e-9a10-000000000001'::uuid
    WHEN 'SYRIATEL' THEN '5e1c0a00-7d2b-4f6e-9a10-000000000002'::uuid
END;
ALTER TABLE "telecom_towers" ALTER COLUMN "operatorId" SET NOT NULL;

-- DropIndex
DROP INDEX "telecom_towers_operator_status_idx";

-- AlterTable
ALTER TABLE "telecom_towers" DROP COLUMN "operator";

-- DropEnum
DROP TYPE "TowerOperator";

-- CreateIndex
CREATE INDEX "telecom_towers_operatorId_status_idx" ON "telecom_towers"("operatorId", "status");

-- AddForeignKey
ALTER TABLE "telecom_towers" ADD CONSTRAINT "telecom_towers_operatorId_fkey" FOREIGN KEY ("operatorId") REFERENCES "telecom_operators"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The coverage cache is keyed by tower: its rows stay valid (the propagation does not depend on the operator).
