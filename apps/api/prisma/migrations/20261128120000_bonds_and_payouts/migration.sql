-- Iteration 16 (ADR 0042): bonds and ONs, and coupons or amortizations without units.

-- AlterEnum
ALTER TYPE "InstrumentType" ADD VALUE 'BOND' BEFORE 'OTHER';
ALTER TYPE "InstrumentType" ADD VALUE 'CORPORATE_BOND' BEFORE 'OTHER';

-- AlterTable
ALTER TABLE "Transfer" ADD COLUMN "payout" BOOLEAN NOT NULL DEFAULT false;

-- A payout never moves units (INV-14); "Transfer_units_positive" already allows null units.
ALTER TABLE "Transfer" ADD CONSTRAINT "Transfer_payout_without_units" CHECK (NOT "payout" OR "units" IS NULL);
