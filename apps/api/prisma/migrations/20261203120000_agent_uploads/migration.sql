-- CreateEnum
CREATE TYPE "AgentUploadKind" AS ENUM ('STATEMENT', 'HOLDINGS');

-- AlterTable
ALTER TABLE "AgentProposal" ADD COLUMN     "review" JSONB;

-- CreateTable
CREATE TABLE "AgentUpload" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "kind" "AgentUploadKind" NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "data" BYTEA,
    "proposalId" UUID,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentUpload_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AgentUpload_userId_sha256_idx" ON "AgentUpload"("userId", "sha256");

-- CreateIndex
CREATE INDEX "AgentUpload_expiresAt_idx" ON "AgentUpload"("expiresAt");

-- AddForeignKey
ALTER TABLE "AgentUpload" ADD CONSTRAINT "AgentUpload_proposalId_fkey" FOREIGN KEY ("proposalId") REFERENCES "AgentProposal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

