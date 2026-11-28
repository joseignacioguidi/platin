-- CreateTable
CREATE TABLE "ImportMapping" (
    "id" UUID NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "userId" UUID,
    "mapping" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImportMapping_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ImportMapping_fingerprint_idx" ON "ImportMapping"("fingerprint");

-- CreateIndex
CREATE UNIQUE INDEX "ImportMapping_fingerprint_userId_key" ON "ImportMapping"("fingerprint", "userId");

