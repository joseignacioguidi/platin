-- CreateEnum
CREATE TYPE "AgentMessageRole" AS ENUM ('USER', 'ASSISTANT', 'TOOL');
-- AlterEnum
ALTER TYPE "Channel" ADD VALUE 'AGENT';
-- AlterTable
ALTER TABLE "User" ADD COLUMN     "agentConsentVersion" TEXT,
ADD COLUMN     "agentEnabledAt" TIMESTAMP(3);
-- CreateTable
CREATE TABLE "AgentConversation" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "knownIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AgentConversation_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "AgentMessage" (
    "id" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "role" "AgentMessageRole" NOT NULL,
    "content" TEXT NOT NULL,
    "toolCalls" JSONB,
    "toolCallId" TEXT,
    "blocks" JSONB,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AgentMessage_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "AgentDailyUsage" (
    "userId" UUID NOT NULL,
    "day" DATE NOT NULL,
    "messages" INTEGER NOT NULL DEFAULT 0,
    "imports" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "AgentDailyUsage_pkey" PRIMARY KEY ("userId","day")
);
-- CreateIndex
CREATE INDEX "AgentConversation_userId_lastMessageAt_idx" ON "AgentConversation"("userId", "lastMessageAt");
-- CreateIndex
CREATE INDEX "AgentMessage_conversationId_createdAt_idx" ON "AgentMessage"("conversationId", "createdAt");
-- AddForeignKey
ALTER TABLE "AgentConversation" ADD CONSTRAINT "AgentConversation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "AgentMessage" ADD CONSTRAINT "AgentMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "AgentConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AGT-08 (ADR 0045): the agent and its limits in the existing plans. Gratis has no agent; the rest
-- start with 50 messages a day and 10 imports a month (the admin changes them).
UPDATE "Plan"
SET "limits" = "limits"::jsonb || CASE WHEN "key" = 'free'
  THEN jsonb_build_object('agent', false, 'maxAgentMessagesPerDay', 0, 'maxAgentImportsPerMonth', 0)
  ELSE jsonb_build_object('agent', true, 'maxAgentMessagesPerDay', 50, 'maxAgentImportsPerMonth', 10)
END;
