-- sign-in to hosted mcp servers with oauth (#671). UserMcpSignIn holds the encrypted tokens of
-- one user for one server address. McpOAuthClient holds december's registered client at the
-- sign-in page of a server, shared by all users
CREATE TABLE "UserMcpSignIn" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "serverUrl" TEXT NOT NULL,
    "encryptedSignIn" TEXT NOT NULL,
    "account" TEXT,
    "endedAt" TIMESTAMP(3),
    "renewingUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserMcpSignIn_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "McpOAuthClient" (
    "id" TEXT NOT NULL,
    "authorizationServerUrl" TEXT NOT NULL,
    "redirectUrl" TEXT NOT NULL,
    "encryptedClient" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "McpOAuthClient_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "UserMcpSignIn_userId_serverUrl_key" ON "UserMcpSignIn"("userId", "serverUrl");

CREATE UNIQUE INDEX "McpOAuthClient_authorizationServerUrl_redirectUrl_key" ON "McpOAuthClient"("authorizationServerUrl", "redirectUrl");

ALTER TABLE "UserMcpSignIn" ADD CONSTRAINT "UserMcpSignIn_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
