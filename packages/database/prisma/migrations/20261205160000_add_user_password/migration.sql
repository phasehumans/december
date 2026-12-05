-- Email and password sign-in is back. Null for accounts that never set a password.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "password" TEXT;
