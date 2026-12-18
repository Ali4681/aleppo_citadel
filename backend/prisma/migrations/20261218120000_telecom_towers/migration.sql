-- CreateEnum
CREATE TYPE "TowerOperator" AS ENUM ('MTN', 'SYRIATEL');

-- CreateEnum
CREATE TYPE "TowerStatus" AS ENUM ('ACTIVE', 'DOWN', 'MAINTENANCE', 'PLANNED');

-- CreateTable
CREATE TABLE "telecom_towers" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "nameAr" TEXT,
    "operator" "TowerOperator" NOT NULL,
    "longitude" DECIMAL(11,8) NOT NULL,
    "latitude" DECIMAL(10,8) NOT NULL,
    "groundElevationM" DECIMAL(8,2),
    "antennaHeightM" DECIMAL(6,2) NOT NULL,
    "technologies" JSONB NOT NULL,
    "sectors" JSONB NOT NULL,
    "status" "TowerStatus" NOT NULL DEFAULT 'ACTIVE',
    "district" TEXT,
    "notes" TEXT,
    "source" TEXT NOT NULL DEFAULT 'manual',
    "createdById" UUID,
    "createdBy" TEXT,
    "updatedById" UUID,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "telecom_towers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coverage_cache" (
    "key" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "coverage_cache_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "seed_markers" (
    "seed" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "seed_markers_pkey" PRIMARY KEY ("seed","recordId")
);

-- CreateIndex
CREATE INDEX "telecom_towers_operator_status_idx" ON "telecom_towers"("operator", "status");

-- CreateIndex
CREATE INDEX "telecom_towers_district_idx" ON "telecom_towers"("district");

-- CreateIndex
CREATE INDEX "telecom_towers_deletedAt_idx" ON "telecom_towers"("deletedAt");

