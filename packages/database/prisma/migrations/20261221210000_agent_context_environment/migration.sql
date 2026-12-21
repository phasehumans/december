-- the environment block of the first run of a cloud context, used again by later runs
ALTER TABLE "AgentContext" ADD COLUMN "environment" JSONB;
