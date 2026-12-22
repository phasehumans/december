-- Removing the GitHub App cleared "githubAppInstall" but left "githubConnected" true, so
-- December still said GitHub was connected and showed an empty repository list.
-- Clear both flags for a user with no install row and no token of the old GitHub sign-in.
UPDATE "User" u
SET "githubConnected" = false, "githubAppInstall" = false
WHERE (u."githubConnected" = true OR u."githubAppInstall" = true)
  AND u."githubToken" IS NULL
  AND NOT EXISTS (
      SELECT 1 FROM "GithubAppInstallation" i WHERE i."userId" = u."id"
  );
