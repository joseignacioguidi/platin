-- CreateEnum
CREATE TYPE "ProposalStatus" AS ENUM ('OPEN', 'CONFIRMED', 'CANCELLED', 'EXPIRED', 'UNDONE');

-- AlterTable
ALTER TABLE "AgentMessage" ADD COLUMN     "proposalId" UUID;

-- CreateTable
CREATE TABLE "AgentProposal" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "items" JSONB NOT NULL,
    "status" "ProposalStatus" NOT NULL DEFAULT 'OPEN',
    "results" JSONB,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "confirmedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentProposal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AgentProposal_userId_status_idx" ON "AgentProposal"("userId", "status");

-- CreateIndex
CREATE INDEX "AgentProposal_conversationId_idx" ON "AgentProposal"("conversationId");

-- AddForeignKey
ALTER TABLE "AgentMessage" ADD CONSTRAINT "AgentMessage_proposalId_fkey" FOREIGN KEY ("proposalId") REFERENCES "AgentProposal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentProposal" ADD CONSTRAINT "AgentProposal_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "AgentConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

