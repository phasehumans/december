-- connections: rules and memories are one thing (M1, M10). every memory gets an on/off
-- switch, each rule becomes a memory from the user (its body is the text, its name is
-- dropped, its switch and dates are kept), then the rule table goes. no row is lost, even
-- when an account ends over the 100 memories cap.
-- safe to run twice: every statement checks if its object is there already

-- AlterTable
ALTER TABLE "UserMemory" ADD COLUMN IF NOT EXISTS "enabled" BOOLEAN NOT NULL DEFAULT true;

-- move the rules (the id is kept, so a second run inserts nothing)
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = current_schema() AND table_name = 'UserRule'
    ) THEN
        INSERT INTO "UserMemory" ("id", "userId", "content", "source", "enabled", "createdAt", "updatedAt")
        SELECT "id", "userId", "body", 'user', "enabled", "createdAt", "updatedAt"
        FROM "UserRule"
        ON CONFLICT ("id") DO NOTHING;
    END IF;
END $$;

-- DropTable
DROP TABLE IF EXISTS "UserRule";
