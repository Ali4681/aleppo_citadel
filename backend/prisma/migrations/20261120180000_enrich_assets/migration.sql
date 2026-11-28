-- AlterEnum
ALTER TYPE "AssetStatus" ADD VALUE 'UNKNOWN';

-- AlterTable
ALTER TABLE "Building" ALTER COLUMN "status" SET DEFAULT 'UNKNOWN';

-- AlterTable
ALTER TABLE "NetworkNode" ALTER COLUMN "status" SET DEFAULT 'UNKNOWN';

-- AlterTable
ALTER TABLE "NetworkSegment" ALTER COLUMN "status" SET DEFAULT 'UNKNOWN';

-- AlterTable
ALTER TABLE "Road" ADD COLUMN     "lengthMeters" DECIMAL(12,2),
ALTER COLUMN "status" SET DEFAULT 'UNKNOWN';

-- AlterTable
ALTER TABLE "UtilityNetwork" ALTER COLUMN "status" SET DEFAULT 'UNKNOWN';

