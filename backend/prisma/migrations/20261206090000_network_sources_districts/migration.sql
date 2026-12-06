-- Telephone exchange: the source node kind of telecommunications networks (network outage analysis).
ALTER TYPE "NetworkNodeKind" ADD VALUE IF NOT EXISTS 'EXCHANGE' BEFORE 'OTHER';

-- Neighbourhood boundaries, for assigning network nodes and segments to their neighbourhood (db:assign-districts).
ALTER TABLE "neighborhoods" ADD COLUMN "boundary" JSONB;
