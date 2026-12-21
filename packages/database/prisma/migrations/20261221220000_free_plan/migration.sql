-- CreateEnum
CREATE TYPE "FreePlanState" AS ENUM ('CLAIMED', 'RUNNING', 'DONE', 'FAILED');

-- CreateTable
CREATE TABLE "FreePlan" (
    "id" TEXT NOT NULL,
    "normalizedEmail" TEXT NOT NULL,
    "userId" TEXT,
    "githubId" TEXT,
    "ipAddress" TEXT,
    "sessionId" TEXT,
    "state" "FreePlanState" NOT NULL DEFAULT 'CLAIMED',
    "capInCents" INTEGER NOT NULL,
    "spentInCents" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "retried" BOOLEAN NOT NULL DEFAULT false,
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FreePlan_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FreePlan_normalizedEmail_key" ON "FreePlan"("normalizedEmail");
CREATE UNIQUE INDEX "FreePlan_githubId_key" ON "FreePlan"("githubId");
CREATE UNIQUE INDEX "FreePlan_sessionId_key" ON "FreePlan"("sessionId");
CREATE INDEX "FreePlan_userId_idx" ON "FreePlan"("userId");
CREATE INDEX "FreePlan_ipAddress_createdAt_idx" ON "FreePlan"("ipAddress", "createdAt");
CREATE INDEX "FreePlan_createdAt_idx" ON "FreePlan"("createdAt");

-- AddForeignKey
ALTER TABLE "FreePlan" ADD CONSTRAINT "FreePlan_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
