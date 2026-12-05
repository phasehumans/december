-- the real conversation of a cloud session, saved by the worker (see AgentContext)
CREATE TABLE "AgentContext" (
    "sessionId" TEXT NOT NULL,
    "messages" JSONB NOT NULL,
    "contextStartSequence" INTEGER NOT NULL,
    "throughSequence" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentContext_pkey" PRIMARY KEY ("sessionId")
);

ALTER TABLE "AgentContext" ADD CONSTRAINT "AgentContext_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;
