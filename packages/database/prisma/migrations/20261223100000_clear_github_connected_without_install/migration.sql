-- December reads GitHub only through the GitHub App now (#656): the token of the old GitHub
-- sign-in gives no access any more. A user with no install row must read as not connected, so
-- the pages ask them to connect GitHub. The tokens themselves are not touched here.
UPDATE "User" u
SET "githubConnected" = false, "githubAppInstall" = false
WHERE (u."githubConnected" = true OR u."githubAppInstall" = true)
  AND NOT EXISTS (
      SELECT 1 FROM "GithubAppInstallation" i WHERE i."userId" = u."id"
  );
