-- when the user saved a setup, or answered the commands the agent suggested (#692)
ALTER TABLE "RepositorySetup" ADD COLUMN "suggestionAnsweredAt" TIMESTAMP(3);

-- a user with saved commands is not asked. a row with none was made for a kept image
UPDATE "RepositorySetup" SET "suggestionAnsweredAt" = "createdAt"
WHERE cardinality("commands") > 0
   OR COALESCE("testCommand", "lintCommand", "typecheckCommand", "devCommand") IS NOT NULL;
