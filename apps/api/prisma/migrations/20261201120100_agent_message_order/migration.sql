-- DropIndex
DROP INDEX "AgentMessage_conversationId_createdAt_idx";

-- AlterTable
ALTER TABLE "AgentMessage" ADD COLUMN     "seq" SERIAL NOT NULL;

-- CreateIndex
CREATE INDEX "AgentMessage_conversationId_seq_idx" ON "AgentMessage"("conversationId", "seq");

