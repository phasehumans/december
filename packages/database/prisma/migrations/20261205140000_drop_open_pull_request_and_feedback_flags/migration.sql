-- columns nothing reads or writes any more (settings polish round, 2026-12-05):
-- the "open pull request" switch was removed (a pull request opens only when the user asks),
-- and the credit request form no longer asks the user to agree to give feedback.

-- User
ALTER TABLE "User" DROP COLUMN "defaultOpenPullRequest";

-- CreditRequest
ALTER TABLE "CreditRequest" DROP COLUMN "agreedToFeedback";
