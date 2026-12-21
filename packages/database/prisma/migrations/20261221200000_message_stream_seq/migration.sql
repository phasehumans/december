-- the number of the last run event a saved assistant message holds (chat catch-up mid-run)
ALTER TABLE "Message" ADD COLUMN "streamSeq" DOUBLE PRECISION;
